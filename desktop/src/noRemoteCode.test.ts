// Design policy, pinned at the source: the desktop shell never updates itself, never reports crashes, never loads a
// remote or file page, and ships with exactly the three pinned dependencies. The scanner is exported so the cases
// below prove it on synthetic lists, and one case runs it over the tracked files.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/** The only dependencies the shell may declare. */
export const ALLOWED_DEPENDENCIES = ['electron', 'electron-builder', 'esbuild'];

const BANNED_NAMES = ['autoUpdater', 'electron-updater', 'crashReporter', 'update-electron-app'];
/** Page loads that fetch remote or arbitrary file content; the shell serves its own `gimpshop://app` origin. */
const BANNED_LOADS = ["loadURL('http", 'loadURL("http', 'loadURL(`http', "loadURL('file:", 'loadURL("file:', 'loadURL(`file:'];
const TEXT_FILE = /\.(?:ts|mts|cts|js|mjs|cjs|json|yml|yaml|md|html)$/;
/** The package guard and its docs must name the updater they refuse; they skip the banned names only, never the loads,
 * dependency or publish checks. Exact paths, so a new file naming a banned name is still caught. */
const NAMES_GUARD_FILES = ['desktop/scripts/packagePlan.mjs', 'desktop/scripts/packagePlan.test.ts', 'desktop/README.md'];
const LOCK_FILE = /(?:^|\/)package-lock\.json$/;

export interface ScannedFile { path: string; text: string }

/** Every policy violation in the given files, as `path: what`. The package.json files are checked for dependencies,
 * `electron-builder.yml` for a `publish:` key, and every other text file for the banned names and page loads.
 * This test file and lock files are not scanned: the first names the bans, the second lists transitive packages.
 * The package guard's own files (`NAMES_GUARD_FILES`) skip only the banned names. */
export function scanForRemoteCode(files: ScannedFile[]): string[] {
  const hits: string[] = [];
  for (const { path, text } of files) {
    if (!TEXT_FILE.test(path) || LOCK_FILE.test(path) || path.endsWith('noRemoteCode.test.ts')) continue;
    const names = NAMES_GUARD_FILES.includes(path) ? BANNED_LOADS : [...BANNED_NAMES, ...BANNED_LOADS];
    for (const name of names) if (text.includes(name)) hits.push(`${path}: ${name}`);
    if (/(?:^|\/)electron-builder\.yml$/.test(path) && /^\s*publish\s*:/m.test(text)) hits.push(`${path}: publish key`);
    if (/(?:^|\/)package\.json$/.test(path)) {
      let manifest: Record<string, unknown>;
      try { manifest = JSON.parse(text) as Record<string, unknown>; } catch { hits.push(`${path}: not valid JSON`); continue; }
      for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
        const block = manifest[field];
        if (block && typeof block === 'object') {
          for (const name of Object.keys(block)) if (!ALLOWED_DEPENDENCIES.includes(name)) hits.push(`${path}: dependency ${name}`);
        }
      }
    }
  }
  return hits;
}

const file = (path: string, text: string): ScannedFile => ({ path, text });
const clean = [
  file('desktop/package.json', JSON.stringify({ devDependencies: { electron: '1', 'electron-builder': '1', esbuild: '1' } })),
  file('desktop/electron-builder.yml', 'appId: x\nmac:\n  target: dir\n'),
  file('desktop/src/main.ts', "win.loadURL('gimpshop://app/index.html');\n"),
];

describe('desktop shell source policy', () => {
  it('accepts a clean list', () => expect(scanForRemoteCode(clean)).toEqual([]));

  it.each(BANNED_NAMES)('flags %s', name => {
    expect(scanForRemoteCode([...clean, file('desktop/src/x.ts', `const a = ${name};`)])).toEqual([`desktop/src/x.ts: ${name}`]);
  });

  it.each(BANNED_LOADS)('flags %s', load => {
    expect(scanForRemoteCode([...clean, file('desktop/src/x.ts', `win.${load}://example.test');`)])).toEqual([`desktop/src/x.ts: ${load}`]);
  });

  it('flags a publish key in electron-builder.yml but not in another file', () => {
    expect(scanForRemoteCode([file('desktop/electron-builder.yml', 'mac:\n  target: dir\npublish:\n  provider: github\n')])).toEqual(['desktop/electron-builder.yml: publish key']);
    expect(scanForRemoteCode([file('desktop/README.md', 'publish: nothing\n')])).toEqual([]);
  });

  it('flags a dependency outside the pinned three, in any dependency block', () => {
    for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
      const manifest = file('desktop/package.json', JSON.stringify({ [field]: { electron: '1', left: '1' } }));
      expect(scanForRemoteCode([manifest])).toEqual(['desktop/package.json: dependency left']);
    }
  });

  it('skips lock files and non-text files', () => {
    expect(scanForRemoteCode([file('desktop/package-lock.json', 'electron-updater'), file('desktop/icon.png', 'autoUpdater')])).toEqual([]);
  });

  it('lets only the package guard files name a banned name, and still scans them for loads', () => {
    const guard = file('desktop/scripts/packagePlan.mjs', "// refuses electron-updater\nwin.loadURL('http://example.test');\n");
    expect(scanForRemoteCode([guard])).toEqual(["desktop/scripts/packagePlan.mjs: loadURL('http"]);
    expect(scanForRemoteCode([file('desktop/scripts/other.mjs', '// electron-updater\n')])).toEqual(['desktop/scripts/other.mjs: electron-updater']);
    expect(scanForRemoteCode([file('x/desktop/README.md', 'electron-updater')])).toEqual(['x/desktop/README.md: electron-updater']);
  });

  it('finds nothing in the tracked desktop files', () => {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
    const tracked = execFileSync('git', ['ls-files', '-z', 'desktop'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
    expect(tracked).toContain('desktop/package.json');
    const files = tracked.filter(path => TEXT_FILE.test(path)).map(path => file(path, readFileSync(resolve(root, path), 'utf8')));
    expect(files.length).toBeGreaterThan(5);
    expect(scanForRemoteCode(files)).toEqual([]);
  });
});
