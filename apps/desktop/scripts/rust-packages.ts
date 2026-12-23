import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const CRATE = join(import.meta.dirname, '../src-tauri');
/** The only system the app is built for. The lockfile also names packages for others. */
const TARGET = 'x86_64-pc-windows-msvc';

export interface RustPackage {
  readonly name: string;
  readonly version: string;
  readonly license: string;
  readonly repository: string;
  readonly directory: string;
  /** Code that Cargo runs during the build, and that it cannot block. */
  readonly buildCode: readonly ('build script' | 'macro')[];
}

interface Metadata {
  readonly resolve: { readonly nodes: readonly { readonly id: string }[]; readonly root: string };
  readonly packages: readonly {
    readonly id: string;
    readonly name: string;
    readonly version: string;
    readonly license: string | null;
    readonly repository: string | null;
    readonly manifest_path: string;
    readonly targets: readonly { readonly kind: readonly string[] }[];
  }[];
}

const cargo = (...args: readonly string[]): string =>
  execFileSync('cargo', [...args, '--locked'], {
    cwd: CRATE,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });

const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Lists name@version of everything that is compiled into the program. */
const shippedKeys = (): Set<string> => {
  const lines = cargo(
    'tree',
    '-e',
    'normal,no-proc-macro',
    '--target',
    TARGET,
    '--prefix',
    'none',
    '-f',
    '{p}',
  );
  const names = lines.split('\n').flatMap((line) => {
    const [, name, version] = /^(\S+) v(\S+)/.exec(line) ?? [];
    return name && version ? [`${name}@${version}`] : [];
  });
  return new Set(names.filter((name) => !name.startsWith('ai-hub-demo@')));
};

/** Splits the packages into those inside the program and those that only build it. */
export const listRustPackages = (): {
  readonly shipped: readonly RustPackage[];
  readonly buildOnly: readonly RustPackage[];
} => {
  // Fetches the packages, whose folders hold the license texts.
  const metadata = JSON.parse(
    cargo('metadata', '--format-version', '1', '--filter-platform', TARGET),
  ) as Metadata;
  const known = new Map(
    metadata.packages.map((item): [string, RustPackage] => {
      const kinds = item.targets.flatMap(({ kind }) => kind);
      return [
        `${item.name}@${item.version}`,
        {
          name: item.name,
          version: item.version,
          license: item.license ?? 'none stated',
          repository: item.repository ?? '',
          directory: join(item.manifest_path, '..'),
          buildCode: [
            ...(kinds.includes('custom-build') ? (['build script'] as const) : []),
            ...(kinds.includes('proc-macro') ? (['macro'] as const) : []),
          ],
        },
      ];
    }),
  );
  const pick = (keys: Iterable<string>): RustPackage[] =>
    [...keys].sort(order).map((key) => {
      const found = known.get(key);
      if (!found) throw new Error(`${key} is not in the metadata`);
      return found;
    });
  const shipped = shippedKeys();
  // Everything Cargo resolves for this system. `cargo tree` would also depend on the computer
  // that runs it, because build packages are compiled for that one.
  const { nodes, root } = metadata.resolve;
  const resolved = new Set(nodes.map(({ id }) => id).filter((id) => id !== root));
  const all = metadata.packages
    .filter(({ id }) => resolved.has(id))
    .map(({ name, version }) => `${name}@${version}`);
  return { shipped: pick(shipped), buildOnly: pick(all.filter((key) => !shipped.has(key))) };
};
