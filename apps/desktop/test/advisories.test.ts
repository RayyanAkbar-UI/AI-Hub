import { describe, expect, it } from 'vitest';
import { compareVersions, isAffected, loadAdvisories } from '../scripts/advisories.ts';

const semver = (...events: Readonly<Record<string, string>>[]) => ({
  package: { name: 'example' },
  ranges: [{ type: 'SEMVER', events }],
});

describe('Rust advisory check', () => {
  it('orders versions, with pre-releases before their release', () => {
    const versions = ['0.9.10', '1.0.0-alpha.2', '1.0.0-alpha.10', '1.0.0-beta', '1.0.0', '1.0.1'];
    expect(versions.toReversed().sort(compareVersions)).toEqual(versions);
    expect(compareVersions('1.0.0+spec-1.1.0', '1.0.0')).toBe(0);
  });

  it('finds a version between the first affected and the fixed one', () => {
    const advisory = semver({ introduced: '0.15.0' }, { fixed: '0.20.0' });
    expect(isAffected('0.14.9', advisory)).toBe(false);
    expect(isAffected('0.15.0', advisory)).toBe(true);
    expect(isAffected('0.19.7', advisory)).toBe(true);
    expect(isAffected('0.20.0', advisory)).toBe(false);
  });

  it('handles open ranges, several ranges and exact versions', () => {
    expect(isAffected('9.0.0', semver({ introduced: '0.0.0-0' }))).toBe(true);
    const twice = semver(
      { introduced: '0' },
      { fixed: '1.2.0' },
      { introduced: '2.0.0' },
      { last_affected: '2.3.0' },
    );
    expect(['1.1.9', '1.2.0', '2.3.0', '2.3.1'].map((v) => isAffected(v, twice))).toEqual([
      true,
      false,
      true,
      false,
    ]);
    expect(isAffected('1.0.0', { package: { name: 'example' }, versions: ['1.0.0'] })).toBe(true);
  });

  it('fails when the database is missing, refused, cut off or incomplete', async () => {
    const answer =
      (body: BodyInit, status = 200) =>
      async () =>
        new Response(body, { status });
    // A valid ZIP file without entries.
    const empty = Buffer.alloc(22);
    empty.write('PK\x05\x06', 'latin1');
    await expect(
      loadAdvisories(async () => {
        throw new TypeError('fetch failed');
      }),
    ).rejects.toThrow('fetch failed');
    await expect(loadAdvisories(answer('', 503))).rejects.toThrow('503');
    await expect(loadAdvisories(answer('PK\x03\x04 cut off'))).rejects.toThrow('not a ZIP');
    await expect(loadAdvisories(answer(empty))).rejects.toThrow('incomplete: 0');
  });
});
