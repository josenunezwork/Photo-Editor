import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  FRESH_EXCLUDE_ENV, FRESH_FAMILIES, chooseFreshPhotos, fileSha256, freshCaseId, freshPhotoPool, planFreshMarks,
  type FreshPhoto,
} from './oracleBudgetFreshPhotos';

// A synthetic photo root shaped like the development one: three named folders, a folder that is not named, a held-out
// folder, a link from a named folder into the held-out one, a non-image file and two byte-identical photos.
let root = '';
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const NAMED = { lockers: 5, 'lockers-1000': 6, mailboxes: 7 } as const;

beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'fresh-photos-')));
  for (const [folder, count] of Object.entries(NAMED)) {
    await mkdir(join(root, 'smb', folder), { recursive: true });
    for (let i = 0; i < count; i++) await writeFile(join(root, 'smb', folder, `${i}.jpg`), `${folder}-${i}`);
  }
  // A duplicate of lockers/0.jpg under another name: one photo, offered once.
  await writeFile(join(root, 'smb', 'mailboxes', 'copy.png'), 'lockers-0');
  await writeFile(join(root, 'smb', 'mailboxes', 'notes.txt'), 'not a photo');
  for (const other of ['stores', 'holdout-fixtures']) {
    await mkdir(join(root, 'smb', other), { recursive: true });
    await writeFile(join(root, 'smb', other, 'z.jpg'), `${other}-z`);
  }
  await symlink(join(root, 'smb', 'holdout-fixtures', 'z.jpg'), join(root, 'smb', 'lockers', 'link.jpg'));
});

afterAll(async () => {
  if (root) await rm(root, { recursive: true, force: true });
});

describe('fresh development photos', () => {
  const registry = new Set([sha('lockers-1'), sha('mailboxes-2'), sha('mailboxes-3')]);

  it('offers only the named development folders, opens nothing else, and never a registered photo', async () => {
    const hashed: string[] = [];
    const result = await freshPhotoPool(root, registry, async path => { hashed.push(path); return fileSha256(path); });
    // 18 photos + the duplicate; the link, the text file and the other folders are never listed.
    expect(result.offered).toBe(5 + 6 + 7 + 1);
    expect(hashed).toHaveLength(result.offered);
    for (const path of [...hashed, ...result.pool.map(photo => photo.path)]) {
      expect(['lockers', 'lockers-1000', 'mailboxes']).toContain(basename(dirname(path)));
      expect(dirname(dirname(path))).toBe(join(root, 'smb'));
      expect(path).not.toMatch(/holdout|stores|link|notes/);
    }
    expect(result.registered).toBe(3);
    expect(result.pool.some(photo => registry.has(photo.sha256))).toBe(false);
    // One entry per distinct photo: the duplicate collapses onto its first listing.
    expect(result.pool).toHaveLength(result.offered - 3 - 1);
    expect(new Set(result.pool.map(photo => photo.sha256)).size).toBe(result.pool.length);
  });

  it('leaves out the photos an exclude list names, from the argument or the environment, and nothing else', async () => {
    const plain = await freshPhotoPool(root, registry);
    expect(plain.excluded).toBe(0);
    // lockers-0 is listed twice (copy.png); mailboxes-2 is registered, so registration wins and it is not "excluded".
    const names = [sha('lockers-0'), sha('mailboxes-5'), sha('mailboxes-2')];
    const given = await freshPhotoPool(root, registry, fileSha256, new Set(names));
    expect(given.excluded).toBe(3);
    expect(given.registered).toBe(plain.registered);
    expect(given.pool.map(photo => photo.sha256))
      .toEqual(plain.pool.map(photo => photo.sha256).filter(value => !names.includes(value)));
    expect(given.pool).toHaveLength(plain.pool.length - 2);
    // Seeded choice over the smaller pool keeps the rank order of the photos that are left.
    const left = new Set(given.pool.map(photo => photo.sha256));
    expect(chooseFreshPhotos(given.pool, 5, 7, registry))
      .toEqual(chooseFreshPhotos(plain.pool, plain.pool.length, 7, registry).filter(photo => left.has(photo.sha256)).slice(0, 5));
    const list = join(root, 'exclude.txt');
    await writeFile(list, `# earlier bank\n${names[0]}  # duplicate pair\n\n${names[1]}\n`);
    const previous = process.env[FRESH_EXCLUDE_ENV];
    try {
      process.env[FRESH_EXCLUDE_ENV] = list;
      const viaEnv = await freshPhotoPool(root, registry);
      expect(viaEnv.excluded).toBe(3);
      expect(viaEnv.pool).toHaveLength(plain.pool.length - 2);
      await writeFile(list, `${names[0]}\nlockers-0.jpg\n`);
      await expect(freshPhotoPool(root, registry)).rejects.toThrow(/Line 2 of the fresh exclude list/);
      process.env[FRESH_EXCLUDE_ENV] = join(root, 'heldout-exclude.txt');
      await expect(freshPhotoPool(root, registry)).rejects.toThrow(/development photos only/);
    } finally {
      if (previous === undefined) delete process.env[FRESH_EXCLUDE_ENV];
      else process.env[FRESH_EXCLUDE_ENV] = previous;
    }
  });

  it('refuses a held-out photo root before listing anything', async () => {
    let hashed = 0;
    await expect(freshPhotoPool(join(root, 'smb', 'holdout-fixtures'), registry, async () => { hashed++; return sha('x'); }))
      .rejects.toThrow(/development photos only/);
    expect(hashed).toBe(0);
  });

  it('chooses the same photos for a seed whatever the listing order, and other photos for another seed', async () => {
    const { pool } = await freshPhotoPool(root, registry);
    const first = chooseFreshPhotos(pool, 6, 7, registry);
    expect(chooseFreshPhotos([...pool].reverse(), 6, 7, registry)).toEqual(first);
    // The first choices of a longer run are the shorter run.
    expect(chooseFreshPhotos(pool, 10, 7, registry).slice(0, 6)).toEqual(first);
    expect(chooseFreshPhotos(pool, 6, 8, registry).map(photo => photo.sha256)).not.toEqual(first.map(photo => photo.sha256));
    expect(() => chooseFreshPhotos(pool, pool.length + 1, 7, registry)).toThrow(/Only 15 fresh development photos/);
  });

  it('never chooses a registered photo even when one is handed in', () => {
    const pool: FreshPhoto[] = [...Array(20).keys()].map(i => ({ path: `/dev/smb/mailboxes/${i}.jpg`, sha256: sha(`p${i}`) }));
    const registered = new Set(pool.slice(0, 15).map(photo => photo.sha256));
    for (const seed of [1, 2, 3, 4, 5]) {
      const chosen = chooseFreshPhotos(pool, 5, seed, registered);
      expect(chosen.map(photo => photo.sha256).sort()).toEqual(pool.slice(15).map(photo => photo.sha256).sort());
    }
    expect(() => chooseFreshPhotos(pool, 6, 1, registered)).toThrow(/Only 5/);
  });

  it('plans M marks per photo with stable ids, spread across families, and deterministic for a seed', () => {
    const photos: FreshPhoto[] = [...Array(8).keys()].map(i => ({ path: `/dev/smb/lockers/${i}.jpg`, sha256: sha(`q${i}`) }));
    const plan = planFreshMarks(photos, 4, 3);
    expect(planFreshMarks(photos, 4, 3)).toEqual(plan);
    expect(plan.fresh).toHaveLength(32);
    expect(plan.fresh.filter(mark => mark.sourceSha256 === photos[0]!.sha256).map(mark => mark.id))
      .toEqual([1, 2, 3, 4].map(k => `fresh-${photos[0]!.sha256.slice(0, 8)}-m${k}-s3`));
    expect(freshCaseId(sha('q0'), 2, 3)).toMatch(/^fresh-[0-9a-f]{8}-m2-s3$/);
    for (const photo of photos) {
      const marks = plan.fresh.filter(mark => mark.sourceSha256 === photo.sha256);
      // The marks of one photo start at different families; every mark can fall back through all of them.
      expect(new Set(marks.map(mark => mark.families[0])).size).toBe(4);
      for (const mark of marks) expect([...mark.families].sort()).toEqual([...FRESH_FAMILIES].sort());
      for (const mark of marks) {
        expect(mark.centre[0]).toBeGreaterThanOrEqual(0.42);
        expect(mark.centre[0]).toBeLessThanOrEqual(0.58);
        expect(mark.centre[1]).toBeGreaterThanOrEqual(0.40);
        expect(mark.centre[1]).toBeLessThanOrEqual(0.64);
      }
    }
    // Over the photos, every family leads at least once.
    expect(new Set(plan.fresh.map(mark => mark.families[0])).size).toBe(FRESH_FAMILIES.length);
    expect(planFreshMarks(photos, 4, 4).fresh.map(mark => mark.centre)).not.toEqual(plan.fresh.map(mark => mark.centre));
    expect(() => planFreshMarks([{ path: '/x/heldout/a.jpg', sha256: sha('h') }], 1, 1)).toThrow(/development photos only/);
    expect(() => planFreshMarks(photos, 0, 1)).toThrow(/--fresh-marks/);
  });
});
