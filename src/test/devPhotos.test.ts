import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { DEV_PHOTOS_ENV, devPhotosPath, mainCheckoutRoot } from './devPhotos';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

describe('devPhotosPath', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  let dir = '';
  let main = '';
  let linked = '';
  beforeAll(async () => {
    dir = await realpath(await mkdtemp(join(tmpdir(), 'dev-photos-')));
    main = join(dir, 'main');
    linked = join(dir, 'linked');
    const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore' });
    execFileSync('git', ['init', '-q', '-b', 'main', main], { stdio: 'ignore' });
    git(main, '-c', 'user.email=t@example.invalid', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'x');
    git(main, 'worktree', 'add', '-q', '-b', 'lane', linked);
  });
  afterAll(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it('resolves a linked worktree to the main checkout photos', async () => {
    expect(await realpath(mainCheckoutRoot(linked))).toBe(main);
    expect(devPhotosPath('smb/lockers', {}, linked)).toBe(join(main, 'tests/fixtures/photos/smb/lockers'));
    expect(devPhotosPath('', {}, main)).toBe(join(main, 'tests/fixtures/photos'));
  });

  it('prefers the environment override', () => {
    expect(devPhotosPath('smb', { [DEV_PHOTOS_ENV]: '/elsewhere/photos' }, linked)).toBe('/elsewhere/photos/smb');
  });

  it('falls back to the given folder outside a repository', async () => {
    const outside = await realpath(await mkdtemp(join(tmpdir(), 'dev-photos-none-')));
    try {
      expect(devPhotosPath('smb', {}, outside)).toBe(join(outside, 'tests/fixtures/photos/smb'));
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it('refuses held-out paths', () => {
    expect(() => devPhotosPath('heldout/x', {}, main)).toThrow(/held-out/u);
    expect(() => devPhotosPath('', { [DEV_PHOTOS_ENV]: '/a/HoldOut' })).toThrow(/held-out/u);
  });

  it('is the only way TypeScript reaches the main checkout photos: no new home-path fallbacks', () => {
    const literal = ['Projects', 'Photo Editor'].join('/');
    const hits = execFileSync('git', ['grep', '-l', '-F', literal, '--', '*.ts', '*.tsx'], {
      encoding: 'utf8',
    }).split('\n').filter(Boolean);
    // Shrink-only: these still name the folder and are follow-ups (task-file pins, a research folder, and two
    // photo-walking suites only the landing gate runs).
    expect(hits).toEqual([
      'scripts/engine-eval/devHard24Tasks.test.ts',
      'scripts/photoCrops/qualifyBank.ts',
      'src/lib/automation/generalImage/methodLocalCapabilityParity.test.ts',
      'src/ui/projects/project-methods-lazy/projectMethodShare.test.ts',
    ]);
  });

  it('resolves this repository without reading the ambient override', () => {
    vi.stubEnv(DEV_PHOTOS_ENV, '/ambient/override');
    expect(devPhotosPath('smb', {})).toBe(join(mainCheckoutRoot(), 'tests/fixtures/photos/smb'));
  });

  it('refuses every held-out spelling', () => {
    for (const bad of ['held-out/a', 'hold-out/a', 'held_out/a', 'hold_out/a', 'HeldOut/a', 'holdout/a']) {
      expect(() => devPhotosPath(bad, { [DEV_PHOTOS_ENV]: '/x/photos' }), bad).toThrow(/held-out/u);
    }
  });

  it('refuses an override or a sub-path whose real target is held-out', async () => {
    await mkdir(join(REPO_ROOT, '.tmp'), { recursive: true });
    const tmp = await realpath(await mkdtemp(join(REPO_ROOT, '.tmp', 'dev-photos-guard-')));
    try {
      const target = join(tmp, 'held_out');
      await mkdir(target);
      await symlink(target, join(tmp, 'photos-link'));
      await mkdir(join(tmp, 'ok'));
      await symlink(target, join(tmp, 'ok', 'smb'));
      expect(() => devPhotosPath('', { [DEV_PHOTOS_ENV]: join(tmp, 'photos-link') })).toThrow(/held-out/u);
      expect(() => devPhotosPath('lockers/a.jpg', { [DEV_PHOTOS_ENV]: join(tmp, 'photos-link') })).toThrow(/held-out/u);
      expect(() => devPhotosPath('smb/a.jpg', { [DEV_PHOTOS_ENV]: join(tmp, 'ok') })).toThrow(/held-out/u);
      expect(devPhotosPath('lockers/a.jpg', { [DEV_PHOTOS_ENV]: join(tmp, 'ok') })).toBe(join(tmp, 'ok', 'lockers/a.jpg'));
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  it('falls back to the repository root, not src/test, when git cannot run', () => {
    vi.stubEnv('PATH', '');
    expect(mainCheckoutRoot()).toBe(REPO_ROOT);
  });

  it('ignores ambient GIT_DIR, GIT_COMMON_DIR and GIT_WORK_TREE', async () => {
    const outside = await realpath(await mkdtemp(join(tmpdir(), 'dev-photos-gitenv-')));
    try {
      vi.stubEnv('GIT_DIR', join(main, '.git'));
      vi.stubEnv('GIT_COMMON_DIR', join(main, '.git'));
      vi.stubEnv('GIT_WORK_TREE', main);
      expect(mainCheckoutRoot(outside)).toBe(outside);
      expect(await realpath(mainCheckoutRoot(linked))).toBe(main);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});
