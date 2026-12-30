import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SOURCE = join(import.meta.dirname, '../src');

/** Every file that an entry file reaches, and every package that these files import. */
const reachedFrom = (entry: string) => {
  const files = new Set<string>();
  const packages = new Set<string>();
  const visit = (path: string): void => {
    if (files.has(path)) return;
    files.add(path);
    if (!/\.tsx?$/.test(path)) return;
    const content = readFileSync(path, 'utf8');
    for (const [, name = ''] of content.matchAll(
      /(?:\bfrom\s*|\bimport\s*\(?\s*)['"]([^'"]+)['"]/g,
    )) {
      if (!name.startsWith('.')) packages.add(name);
      else {
        const next = join(dirname(path), name);
        if (!existsSync(next)) throw new Error(`${path} imports ${name}, which does not exist`);
        visit(next);
      }
    }
  };
  visit(join(SOURCE, entry));
  return { files: [...files].map((path) => relative(SOURCE, path)), packages: [...packages] };
};

const isServerClient = (name: string): boolean => /^@ai-hub\/server-client(?:\/|$)/.test(name);

describe('the two builds', () => {
  it('keep the client of the local server out of the demo', () => {
    const demo = reachedFrom('main.tsx');
    expect(demo.files).toContain('App.tsx');
    expect(demo.packages).toContain('@ai-hub/mock-client');
    expect(demo.packages.filter(isServerClient)).toEqual([]);
    expect(demo.files.filter((file) => file.startsWith('server'))).toEqual([]);
  });

  it('keep every way to a real question out of the demo and the Windows app', () => {
    // The Windows app shows the demo. A page gets these parts only from its own entry file.
    const isReal = (file: string): boolean => /^Real(?:Composer|Page|Held)\.tsx$/.test(file);
    expect(reachedFrom('main.tsx').files.filter(isReal)).toEqual([]);
    expect(reachedFrom('server-main.tsx').files.filter(isReal).toSorted()).toEqual([
      'RealComposer.tsx',
      'RealHeld.tsx',
      'RealPage.tsx',
    ]);
  });

  it('share the interface', () => {
    const server = reachedFrom('server-main.tsx');
    expect(server.files).toContain('App.tsx');
    expect(server.packages.filter(isServerClient)).toEqual(['@ai-hub/server-client']);
  });
});
