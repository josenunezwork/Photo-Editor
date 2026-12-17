/**
 * Fresh photos for the draft-choice bank: development photos that no registered case was planted on, so a
 * confirmation can be out-of-sample by photo. The photos come only from the named development folders that
 * `forgeCorpus.ts` lists (its `listDevSmbPhotos`); a photo whose sha256 is a registered case's `sha256` is never
 * chosen. The choice and the marks planned on each photo are a pure function of the photo bytes and the seed.
 * `oracleBudget.py --fresh-plan` plants the plan with the registered planters. A second confirmation bank can leave out
 * photos an earlier fresh bank used (or near-duplicates of registered photos): name a file of sha256s, one per line, in
 * `ORACLE_BUDGET_FRESH_EXCLUDE`; with the variable unset the pool is unchanged.
 */
import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { listDevSmbPhotos } from './forgeCorpus';
import { resolveSafeDevPhotoPath } from './forge';
import { assertDevelopmentPath, seededGenerator } from './oracleBudgetVariants';

/** The development folders `forgeCorpus.ts` lists (its ALLOWED_SMB_SUBDIRS); used here to check, never to widen. */
const FORGE_FOLDERS = ['lockers', 'lockers-1000', 'mailboxes'] as const;

/**
 * Planter families that ground on the simulated SAM mask or on classical grounding, so they need no saved SAM
 * response: the v1 planter's groups on a 1480 x 600 tile and the physics-v2 text planter on a 1120 x 760 crop.
 * The v1 `native` group is left out: it needs a 12 MP photo and the development shop folders hold none.
 */
export const FRESH_FAMILIES = [
  'v1-shadow', 'v1-uniform', 'v1-wide', 'v1-badge', 'v1-periodic', 'v1-tight-shadow-stack', 'v1-emboss-bevel',
  'v1-diagonal-multi-surface', 'v2-shadow', 'v2-diagonal',
] as const;
export type FreshFamily = typeof FRESH_FAMILIES[number];

const TEXT_COLOURS: readonly (readonly [number, number, number])[] = [[205, 70, 51], [223, 29, 44]];
const TEXT_OPACITIES = [0.65, 0.62, 0.69] as const;
const SHADOW_MODELS = 3;
const SCALES = [0.85, 0.92, 1, 1.08] as const;

export interface FreshPhoto {
  readonly path: string;
  readonly sha256: string;
}

export interface FreshPool {
  /** Development photos whose bytes no registered case uses, one per distinct sha256. */
  readonly pool: readonly FreshPhoto[];
  /** Files the named development folders hold. */
  readonly offered: number;
  /** Of those, files whose sha256 is a registered case's photo. */
  readonly registered: number;
  /** Of the rest, files whose sha256 the exclude list names. */
  readonly excluded: number;
}

/** Names a file of sha256s the fresh pool leaves out (an earlier fresh bank's photos, screened near-duplicates). */
export const FRESH_EXCLUDE_ENV = 'ORACLE_BUDGET_FRESH_EXCLUDE';

/**
 * Reads an exclude list: one lowercase sha256 per line; blank lines and text after `#` are ignored. Any other line
 * stops the run, so a malformed list never silently excludes nothing.
 */
export async function readFreshExclude(path: string): Promise<ReadonlySet<string>> {
  assertDevelopmentPath(path);
  const exclude = new Set<string>();
  for (const [i, raw] of (await readFile(path, 'utf8')).split('\n').entries()) {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) continue;
    if (!/^[0-9a-f]{64}$/.test(line)) throw new Error(`Line ${i + 1} of the fresh exclude list is not a sha256.`);
    exclude.add(line);
  }
  return exclude;
}

/** Planter parameters for one fresh mark; each family reads the ones its planter takes. */
export interface FreshParameters {
  /** v1 `plant()` index: opacity class, cast offset and direction, emboss string. */
  readonly index: number;
  readonly colour: readonly [number, number, number];
  readonly opacity: number;
  /** physics v2: index into `SHADOWS` (used by v2-shadow only). */
  readonly shadow: number;
  readonly scale: number;
  /** physics v2 text: the grounding route (v1 groups take the route their group was registered with). */
  readonly grounding: 'find' | 'mark-stroke';
}

export interface FreshMark {
  readonly id: string;
  readonly k: number;
  readonly seed: number;
  readonly sourceSha256: string;
  readonly photo: string;
  /** Mark centre as a fraction of the photo's width and height. */
  readonly centre: readonly [number, number];
  /** Families to try in order: the planter takes the first whose mark fits inside the photo. */
  readonly families: readonly FreshFamily[];
  readonly parameters: FreshParameters;
}

export interface FreshPlan {
  readonly version: 1;
  readonly seed: number;
  readonly photos: number;
  readonly marks: number;
  readonly fresh: readonly FreshMark[];
}

export function freshCaseId(sha256: string, k: number, seed: number): string {
  return `fresh-${sha256.slice(0, 8)}-m${k}-s${seed}`;
}

export async function fileSha256(path: string): Promise<string> {
  return createHash('sha256').update(await readFile(path)).digest('hex');
}

/**
 * Lists the photos of the named development folders under `<photosRoot>/smb` with forgeCorpus's own lister and
 * keeps those whose bytes are not a registered case's photo. Every path is checked to lie, after links, directly in
 * one of those folders and to name no held-out resource.
 */
export async function freshPhotoPool(photosRoot: string, registry: ReadonlySet<string>,
  hash: (path: string) => Promise<string> = fileSha256, exclude?: ReadonlySet<string>): Promise<FreshPool> {
  assertDevelopmentPath(photosRoot);
  const excludeFile = process.env[FRESH_EXCLUDE_ENV];
  const left = exclude ?? (excludeFile ? await readFreshExclude(excludeFile) : new Set<string>());
  const smbRoot = resolve(photosRoot, 'smb');
  const inventory = await listDevSmbPhotos(smbRoot);
  const folders = new Set<string>();
  for (const folder of FORGE_FOLDERS) {
    const real = await realpath(join(smbRoot, folder)).catch(() => null);
    if (real) folders.add(assertDevelopmentPath(real));
  }
  const bySha = new Map<string, string>();
  let registered = 0, excluded = 0;
  for (const listed of inventory.all) {
    assertDevelopmentPath(listed);
    const path = await resolveSafeDevPhotoPath(listed);
    assertDevelopmentPath(path);
    if (!folders.has(dirname(path))) throw new Error(`A listed photo lies outside the named development folders: ${listed}`);
    const sha256 = await hash(path);
    if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error('Expected a sha256 for every development photo.');
    if (registry.has(sha256)) {
      registered++;
      continue;
    }
    if (left.has(sha256)) {
      excluded++;
      continue;
    }
    if (!bySha.has(sha256)) bySha.set(sha256, path);
  }
  return { pool: [...bySha].map(([sha256, path]) => ({ path, sha256 })), offered: inventory.all.length, registered,
    excluded };
}

/** The seeded order of the pool: a function of each photo's bytes and the seed, never of paths or listing order. */
export function chooseFreshPhotos(pool: readonly FreshPhoto[], count: number, seed: number,
  registry: ReadonlySet<string>): FreshPhoto[] {
  if (!Number.isInteger(count) || count < 1) throw new Error('--fresh-photos takes a whole number of at least 1.');
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error('--seed takes a whole number from 0.');
  const rank = (photo: FreshPhoto) => createHash('sha256').update(`fresh-photo-v1\n${seed}\n${photo.sha256}`).digest('hex');
  const chosen = pool.filter(photo => !registry.has(photo.sha256))
    .map(photo => ({ photo, rank: rank(photo) }))
    .sort((a, b) => a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0)
    .slice(0, count).map(entry => entry.photo);
  if (chosen.length < count) throw new Error(`Only ${chosen.length} fresh development photos are available; asked for ${count}.`);
  return chosen;
}

/** Plans `marks` marks on each chosen photo; mark k of a photo starts at a different family than its other marks. */
export function planFreshMarks(photos: readonly FreshPhoto[], marks: number, seed: number): FreshPlan {
  if (!Number.isInteger(marks) || marks < 1 || marks > FRESH_FAMILIES.length) {
    throw new Error(`--fresh-marks takes a whole number from 1 to ${FRESH_FAMILIES.length}.`);
  }
  const fresh: FreshMark[] = [];
  for (const photo of photos) {
    assertDevelopmentPath(photo.path);
    const offset = seededGenerator(`fresh-family-v1\n${seed}\n${photo.sha256}`).next();
    const first = Math.floor(offset * FRESH_FAMILIES.length);
    for (let k = 1; k <= marks; k++) {
      const random = seededGenerator(`fresh-mark-v1\n${seed}\n${photo.sha256}\n${k}`);
      const start = (first + k - 1) % FRESH_FAMILIES.length;
      const families = FRESH_FAMILIES.map((_, i) => FRESH_FAMILIES[(start + i) % FRESH_FAMILIES.length]!);
      const centre = [0.5 + (random.next() - 0.5) * 0.16, 0.52 + (random.next() - 0.5) * 0.24]
        .map(value => Math.round(value * 1e4) / 1e4) as [number, number];
      fresh.push({
        id: freshCaseId(photo.sha256, k, seed), k, seed, sourceSha256: photo.sha256, photo: photo.path, centre, families,
        parameters: {
          index: Math.floor(random.next() * 60), colour: random.pick(TEXT_COLOURS), opacity: random.pick(TEXT_OPACITIES),
          shadow: Math.floor(random.next() * SHADOW_MODELS), scale: random.pick(SCALES),
          grounding: random.next() < 0.5 ? 'find' : 'mark-stroke',
        },
      });
    }
  }
  if (new Set(fresh.map(mark => mark.id)).size !== fresh.length) throw new Error('Two fresh photos share a sha256 prefix.');
  return { version: 1, seed, photos: photos.length, marks, fresh };
}
