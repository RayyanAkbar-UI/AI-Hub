/**
 * Lists every installed npm package with its license, and fails on a license that is
 * not on the reviewed list. `--write` updates the committed files, `--check` compares.
 */
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const INVENTORY = 'docs/decisions/DEPENDENCY-INVENTORY.md';
const NOTICES = 'apps/web-demo/public/third-party-notices.txt';
const SERVER_NOTICES = 'apps/api/THIRD-PARTY-NOTICES.txt';

/** Reviewed in ADR-001. Adding one needs a new review. */
const SHIPPED_LICENSES = new Set([
  'MIT',
  'ISC',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'Apache-2.0',
  '0BSD',
  'OFL-1.1',
]);
const DEVELOPMENT_LICENSES = new Set([
  ...SHIPPED_LICENSES,
  'MPL-2.0',
  'BlueOak-1.0.0',
  'CC-BY-4.0',
  'CC0-1.0',
  'Python-2.0',
]);

interface Package {
  readonly name: string;
  readonly version: string;
  readonly license: string;
  readonly path: string;
}

/** Platform binaries differ per computer, so the list keeps one line per family. */
const platformFamily = (name: string): string =>
  name.replace(/-(?:linux|darwin|win32|android|freebsd|openharmony|wasm32)-.*$/, '-<platform>');

/** What a person gets who opens the demo, installs the Windows app or loads the extension. */
const SHIPPED_APPS = ['@ai-hub/web-demo...', '@ai-hub/desktop...', '@ai-hub/extension...'];

const listPackages = (options: readonly string[]): Package[] => {
  const output = execFileSync('pnpm', ['-r', ...options, 'licenses', 'list', '--json'], {
    encoding: 'utf8',
    shell: process.platform === 'win32',
    maxBuffer: 64 * 1024 * 1024,
  });
  const byLicense = JSON.parse(output) as Record<
    string,
    { name: string; versions: string[]; paths: string[] }[]
  >;
  const packages = Object.entries(byLicense).flatMap(([license, entries]) =>
    entries.flatMap(({ name, versions, paths }) =>
      versions.map((version, index) => ({
        name: platformFamily(name),
        version,
        license,
        path: paths[index] ?? '',
      })),
    ),
  );
  const unique = new Map(packages.map((item) => [`${item.name}@${item.version}`, item]));
  return [...unique.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, item]) => item);
};

const isAllowed = (license: string, allowed: ReadonlySet<string>): boolean =>
  license
    .replace(/[()]/g, '')
    .split(' OR ')
    .some((option) => option.split(' AND ').every((part) => allowed.has(part)));

const licenseText = ({ path, name }: Package): string => {
  const file = readdirSync(path).find((entry) => /^(?:licen[cs]e|copying)/i.test(entry));
  if (!file) throw new Error(`${name} has no license file. Review it by hand.`);
  return readFileSync(join(path, file), 'utf8').replaceAll('\r\n', '\n').trim();
};

/**
 * Controls the separate browser of the local server. It holds the code of others in its own files,
 * so its notices belong to it. Nothing of it may get into the page, the Windows app or the extension.
 */
const BROWSER_CONTROL = 'playwright-core';

/** Every license and notice file of a package, also those next to its bundled files. */
const allNotices = ({ path }: Package): string =>
  readdirSync(path, { recursive: true, encoding: 'utf8' })
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => !file.startsWith('node_modules/'))
    .filter((file) => /(?:^|\/)(?:licen[cs]e|notice|thirdpartynotices)|\.licen[cs]e$/i.test(file))
    .sort()
    .map((file) => {
      const text = readFileSync(join(path, file), 'utf8').replaceAll('\r\n', '\n').trim();
      return `${'-'.repeat(72)}\n${file}\n\n${text}\n`;
    })
    .join('\n');

const table = (packages: readonly Package[]): string =>
  [
    '| Package | Version | License |',
    '| --- | --- | --- |',
    ...packages.map(({ name, version, license }) => `| \`${name}\` | ${version} | ${license} |`),
  ].join('\n');

const without = (packages: readonly Package[], known: readonly Package[]): Package[] => {
  const keys = new Set(known.map(({ name, version }) => `${name}@${version}`));
  return packages.filter(({ name, version }) => !keys.has(`${name}@${version}`));
};

const shipped = listPackages(['--prod', ...SHIPPED_APPS.map((name) => `--filter=${name}`)]);
/** Every other package that runs outside of development, so a new app cannot be forgotten. */
const server = without(listPackages(['--prod']), shipped);
const development = without(listPackages([]), [...shipped, ...server]);

const rejected = [
  ...[...shipped, ...server].filter(({ license }) => !isAllowed(license, SHIPPED_LICENSES)),
  ...development.filter(({ license }) => !isAllowed(license, DEVELOPMENT_LICENSES)),
];
if (rejected.length > 0) {
  for (const { name, version, license } of rejected) {
    console.error(`${name}@${version}: license "${license}" is not reviewed`);
  }
  process.exit(1);
}

if (shipped.some(({ name }) => name === BROWSER_CONTROL)) {
  console.error(`${BROWSER_CONTROL} belongs to the local server only (ADR-024).`);
  process.exit(1);
}
const browserControl = server.find(({ name }) => name === BROWSER_CONTROL);
if (!browserControl) throw new Error(`${BROWSER_CONTROL} is not a package of the server`);

const files = new Map([
  [
    INVENTORY,
    `# Dependency and license inventory

Generated by \`pnpm licenses:write\` from the lockfile. Do not edit by hand. CI fails when it is out of date or when a license is not on the reviewed list in \`scripts/licenses.ts\`.

## Shipped with the web demo (${shipped.length})

${table(shipped)}

License texts are published with the app in \`third-party-notices.txt\`.

## Local server, not shipped with the demo (${server.length})

${table(server)}

Held to the same license list as the shipped packages. \`${BROWSER_CONTROL}\` holds code of other projects, so its license and notice texts are in \`${SERVER_NOTICES}\`. AI Hub uses a browser that is installed already and brings none.

## Development and test only (${development.length})

${table(development)}
`,
  ],
  [
    SERVER_NOTICES,
    `Third-party software that the local server of AI Hub uses to control its separate browser\n\n${browserControl.name} ${browserControl.version} (${browserControl.license})\n\n${allNotices(browserControl)}`,
  ],
  [
    NOTICES,
    `Third-party software and fonts included in AI Hub\n\n${shipped
      .map(
        (item) =>
          `${'='.repeat(72)}\n${item.name} ${item.version} (${item.license})\n\n${licenseText(item)}\n`,
      )
      .join('\n')}`,
  ],
]);

let outdated = 0;
for (const [path, content] of files) {
  if (process.argv.includes('--write')) {
    writeFileSync(path, content);
    continue;
  }
  let current = '';
  try {
    current = readFileSync(path, 'utf8');
  } catch {
    // A missing file is reported as out of date below.
  }
  if (current !== content) {
    outdated += 1;
    console.error(`${path} is out of date. Run pnpm licenses:write.`);
  }
}
console.log(
  `${shipped.length} shipped, ${server.length} server and ${development.length} development packages reviewed.`,
);
process.exitCode = outdated === 0 ? 0 : 1;
