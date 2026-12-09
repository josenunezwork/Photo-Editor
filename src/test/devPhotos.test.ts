import { execFileSync } from 'node:child_process';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEV_PHOTOS_ENV, devPhotosPath, mainCheckoutRoot } from './devPhotos';

describe('devPhotosPath', () => {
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

  it('resolves this repository without throwing', () => {
    expect(devPhotosPath('smb').endsWith(join('tests', 'fixtures', 'photos', 'smb'))).toBe(true);
  });
});
