/**
 * Compares src-tauri/Cargo.lock with the public OSV copy of the RustSec database. Fails on a
 * known vulnerability. Notices such as "unmaintained" are only listed. Sends nothing about
 * this project: it downloads the whole database and compares here.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';

const DATABASE = 'https://storage.googleapis.com/osv-vulnerabilities/crates.io/all.zip';

interface Advisory {
  readonly id: string;
  readonly summary?: string;
  readonly withdrawn?: string;
  readonly affected?: readonly {
    readonly package: { readonly name: string };
    readonly versions?: readonly string[];
    readonly ranges?: readonly {
      readonly type: string;
      readonly events: readonly Readonly<Record<string, string>>[];
    }[];
    readonly database_specific?: { readonly informational?: string | null };
  }[];
}

/** Semantic version order, without build metadata. */
export const compareVersions = (a: string, b: string): number => {
  const parse = (version: string) => {
    const [plain = ''] = version.split('+');
    const dash = plain.indexOf('-');
    return {
      core: (dash < 0 ? plain : plain.slice(0, dash)).split('.').map(Number),
      pre: dash < 0 ? [] : plain.slice(dash + 1).split('.'),
    };
  };
  const [left, right] = [parse(a), parse(b)];
  for (let index = 0; index < 3; index += 1) {
    const difference = (left.core[index] ?? 0) - (right.core[index] ?? 0);
    if (difference !== 0) return difference;
  }
  // A version with a pre-release part comes before the same version without one.
  if (left.pre.length === 0 || right.pre.length === 0) return right.pre.length - left.pre.length;
  for (let index = 0; index < Math.max(left.pre.length, right.pre.length); index += 1) {
    const [x, y] = [left.pre[index], right.pre[index]];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const [isX, isY] = [/^\d+$/.test(x), /^\d+$/.test(y)];
    if (isX && isY && Number(x) !== Number(y)) return Number(x) - Number(y);
    if (isX !== isY) return isX ? -1 : 1;
    if (x !== y && !isX) return x < y ? -1 : 1;
  }
  return 0;
};

type Affected = NonNullable<Advisory['affected']>[number];

/** Follows the OSV rules: the last event at or before the version decides. */
export const isAffected = (version: string, { versions, ranges }: Affected): boolean =>
  (versions?.includes(version) ?? false) ||
  (ranges ?? [])
    .filter(({ type }) => type === 'SEMVER')
    .some(({ events }) => {
      let affected = false;
      const sorted = events
        .flatMap((event) => Object.entries(event))
        .sort(([, a], [, b]) => compareVersions(a, b));
      for (const [kind, limit] of sorted) {
        const order = compareVersions(version, limit);
        if (kind === 'introduced' && (limit === '0' || order >= 0)) affected = true;
        else if (kind === 'fixed' && order >= 0) affected = false;
        else if (kind === 'last_affected' && order > 0) affected = false;
      }
      return affected;
    });

const readZip = (file: Buffer): string[] => {
  const end = file.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  if (end < 0) throw new Error('The database is not a ZIP file');
  const entries: string[] = [];
  let at = file.readUInt32LE(end + 16);
  for (let count = file.readUInt16LE(end + 10); count > 0; count -= 1) {
    const local = file.readUInt32LE(at + 42);
    const start = local + 30 + file.readUInt16LE(local + 26) + file.readUInt16LE(local + 28);
    const stored = file.subarray(start, start + file.readUInt32LE(at + 20));
    const method = file.readUInt16LE(at + 10);
    entries.push((method === 0 ? stored : inflateRawSync(stored)).toString('utf8'));
    at += 46 + file.readUInt16LE(at + 28) + file.readUInt16LE(at + 30) + file.readUInt16LE(at + 32);
  }
  return entries;
};

/** The database had 3,363 entries on 2026-12-23, and it only grows. */
const SMALLEST_DATABASE = 3_000;

/** Throws on anything but a complete database, so that a failed download never looks clean. */
export const loadAdvisories = async (
  download: (address: string) => Promise<Response> = fetch,
): Promise<Advisory[]> => {
  const response = await download(DATABASE);
  if (!response.ok) throw new Error(`The database answered ${response.status}`);
  const entries = readZip(Buffer.from(await response.arrayBuffer()));
  if (entries.length < SMALLEST_DATABASE) {
    throw new Error(`The database is incomplete: ${entries.length} entries`);
  }
  return entries.map((text) => JSON.parse(text) as Advisory);
};

if (import.meta.main) {
  const lock = readFileSync(join(import.meta.dirname, '../src-tauri/Cargo.lock'), 'utf8');
  const locked = [
    ...lock.matchAll(/^name = "([^"]+)"\r?\nversion = "([^"]+)"\r?\nsource = /gm),
  ].map(([, name = '', version = '']) => ({ name, version }));
  if (locked.length === 0) throw new Error('No packages found in Cargo.lock');

  const advisories = await loadAdvisories();
  const vulnerable: string[] = [];
  const notices: string[] = [];
  for (const { id, summary = '', withdrawn, affected = [] } of advisories) {
    if (withdrawn) continue;
    for (const entry of affected) {
      for (const { name, version } of locked) {
        if (name !== entry.package.name || !isAffected(version, entry)) continue;
        const kind = entry.database_specific?.informational;
        const line = `${name} ${version}: ${id} ${kind ? `[${kind}] ` : ''}${summary}`;
        (kind ? notices : vulnerable).push(line);
      }
    }
  }
  for (const line of new Set(notices)) console.log(`Notice: ${line}`);
  for (const line of new Set(vulnerable)) console.error(`VULNERABLE: ${line}`);
  console.log(
    `${locked.length} locked packages compared with ${advisories.length} advisories: ` +
      `${new Set(vulnerable).size} vulnerable, ${new Set(notices).size} notice(s).`,
  );
  process.exitCode = vulnerable.length === 0 ? 0 : 1;
}
