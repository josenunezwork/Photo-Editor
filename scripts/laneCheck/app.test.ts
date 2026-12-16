import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { describeApp, refuseHeldOut, unpackSource } from './app.mjs';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
}

function writeRel(root: string, rel: string, content: string | Buffer): void {
  const full = join(root, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

function initRepo(): string {
  const repo = makeTempDir('lane-check-app-repo-');
  git(repo, 'init', '-b', 'main');
  git(repo, 'config', 'user.name', 'Test User');
  git(repo, 'config', 'user.email', 'test@example.com');
  writeRel(repo, 'src/index.ts', 'export const ok = true;\n');
  writeRel(repo, 'native/filters2-wasm/filters2.wasm', Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]));
  writeRel(repo, 'tailwind.config.js', 'export default {};\n');
  writeRel(repo, 'tests/unit.test.ts', 'export const t = 1;\n');
  writeRel(repo, 'docs/note.md', '# Note\n');
  writeRel(repo, 'README.md', '# Repo\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-m', 'base');
  return repo;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('laneCheck/app build input tracking', () => {
  it('gives two commits differing only in native/ distinct cache keys', () => {
    const repo = initRepo();
    const baseSha = git(repo, 'rev-parse', 'HEAD');
    const baseDesc = describeApp(repo, baseSha);

    writeRel(repo, 'native/filters2-wasm/filters2.wasm', Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x09]));
    git(repo, 'add', 'native/filters2-wasm/filters2.wasm');
    git(repo, 'commit', '-m', 'update wasm');
    const nextSha = git(repo, 'rev-parse', 'HEAD');
    const nextDesc = describeApp(repo, nextSha);

    expect(nextDesc.key).not.toBe(baseDesc.key);
  });

  it('tracks uncommitted native/ edits in the cache key and overlays them into the unpacked build tree', async () => {
    const repo = initRepo();
    const clean = describeApp(repo, null);
    expect(clean.edited).toEqual([]);

    const editedBytes = Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x02, 0x03, 0x04, 0x05]);
    writeRel(repo, 'native/filters2-wasm/filters2.wasm', editedBytes);

    const dirty = describeApp(repo, null);
    expect(dirty.key).not.toBe(clean.key);
    expect(dirty.edited).toContain('native/filters2-wasm/filters2.wasm');
    expect(dirty.name).toMatch(/\+edits$/u);

    const work = makeTempDir('lane-check-app-work-');
    await unpackSource(repo, dirty, work);
    expect(readFileSync(join(work, 'native/filters2-wasm/filters2.wasm'))).toEqual(editedBytes);
    expect(existsSync(join(work, 'tests'))).toBe(false);
    expect(existsSync(join(work, 'docs'))).toBe(false);
    expect(existsSync(join(work, 'README.md'))).toBe(false);
  });

  it('automatically tracks any new top-level folder without a hand-written allowlist', async () => {
    const repo = initRepo();
    const before = describeApp(repo, null);

    writeRel(repo, 'extra-wasm/kernel.wasm', Buffer.from([9, 8, 7, 6]));
    const untracked = describeApp(repo, null);
    expect(untracked.key).not.toBe(before.key);
    expect(untracked.edited).toContain('extra-wasm/kernel.wasm');

    const work = makeTempDir('lane-check-app-newdir-');
    await unpackSource(repo, untracked, work);
    expect(readFileSync(join(work, 'extra-wasm/kernel.wasm'))).toEqual(Buffer.from([9, 8, 7, 6]));

    git(repo, 'add', 'extra-wasm/kernel.wasm');
    git(repo, 'commit', '-m', 'add new top-level folder');
    const committed = describeApp(repo, 'HEAD');
    expect(committed.key).not.toBe(before.key);
  });

  it('removes deleted tracked files from the unpacked tree and changes the cache key', async () => {
    const repo = initRepo();
    const before = describeApp(repo, null);
    rmSync(join(repo, 'tailwind.config.js'));

    const after = describeApp(repo, null);
    expect(after.key).not.toBe(before.key);
    expect(after.edited).toContain('tailwind.config.js');

    const work = makeTempDir('lane-check-app-del-');
    await unpackSource(repo, after, work);
    expect(existsSync(join(work, 'tailwind.config.js'))).toBe(false);
  });

  it('ignores edits to tests, docs, top-level markdown, and laneCheck scripts', () => {
    const repo = initRepo();
    const before = describeApp(repo, null);

    writeRel(repo, 'tests/unit.test.ts', 'export const t = 2;\n');
    writeRel(repo, 'docs/note.md', '# Changed\n');
    writeRel(repo, 'README.md', '# Changed\n');
    writeRel(repo, 'src/example.test.ts', 'export {};\n');
    writeRel(repo, 'scripts/laneCheck/helper.mjs', 'export const h = 1;\n');

    const after = describeApp(repo, null);
    expect(after.key).toBe(before.key);
    expect(after.edited).toEqual([]);
  });

  it('refuses held-out paths', () => {
    expect(() => refuseHeldOut('native/holdout-fixtures/a.bin')).toThrow(/held-out/iu);
    expect(() => refuseHeldOut('src/heldout/b.ts')).toThrow(/held-out/iu);
  });
});
