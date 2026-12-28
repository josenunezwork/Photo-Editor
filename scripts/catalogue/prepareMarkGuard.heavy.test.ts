import { writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as markEvidence from '@/lib/automation/generalImage/methodBrandMarks';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { hash } from './identity';
import { runCatalogue } from './run';
import { refuseHeldOutPath } from './batchJournal';
import { createPrepareMarkGuard, type CleanSourceOffload, type CleanSourceOutcome, type PrepareMarkGuardCache } from './prepareMarkGuard';
import { startQualifyWorker } from './releaseQualifyWorkerPool';

interface SyntheticPhoto { readonly width: number; readonly height: number; readonly data: Uint8Array }

// Encoding a 1000 px synthetic photo costs about as much as cleaning it, and the same few photos recur in most tests,
// so each is encoded once per file. Callers get a copy, so a worker transfer or a mutation cannot leak between tests.
const encodedPhotos = new Map<string, Uint8Array>();
function png<O>(photo: (variant: number, options?: O) => SyntheticPhoto, variant: number, options?: O) {
  const key = `${photo.name}:${variant}:${JSON.stringify(options ?? {})}`;
  let bytes = encodedPhotos.get(key);
  if (!bytes) encodedPhotos.set(key, bytes = encodeRgba8Png(photo(variant, options)));
  return bytes.slice();
}

// The first guard per learned set learns it from the decoded photos; later guards restore it through the resume cache,
// the path a resumed run takes. Only the set is cached: per-photo "nothing to clean" answers are never stored, so every
// cleanSource still inspects and cleans its photo.
const learnedSets = new Map<string, string>();
const learnedSetCache: PrepareMarkGuardCache = {
  read: async name => name.startsWith('set-') ? learnedSets.get(name) ?? null : null,
  write: async (name, text) => { if (name.startsWith('set-')) learnedSets.set(name, text); },
};
async function learnedFrom(photoCount: number, set: readonly Uint8Array[]) {
  const guard = createPrepareMarkGuard(photoCount, learnedSetCache);
  await guard.learn((async function* () { yield* set; })(), set.map(bytes => hash(bytes)));
  return guard;
}

const studioSize = 256;

// A gentle vertical studio sweep, so cleaned corners are judged against the backdrop they sit on.
function sweepAt(y: number): readonly [number, number, number] {
  const value = 248 + Math.round(6 * y / (studioSize - 1));
  return [value, value, Math.min(255, value + 1)];
}

interface StudioOptions {
  readonly badge?: 'large' | 'small';
  readonly leg?: boolean;
  readonly secondLine?: boolean;
  readonly diagonal?: boolean;
}

function studioPhoto(variant: number, options: StudioOptions = {}) {
  const width = studioSize, height = studioSize;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const [r, g, b] = sweepAt(y);
    for (let x = 0; x < width; x++) data.set([r, g, b, 255], (y * width + x) * 4);
  }
  const paint = (x0: number, y0: number, w: number, h: number, rgb: readonly number[]) => {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) data.set([...rgb, 255], (y * width + x) * 4);
  };
  paint(88 - variant * 16, 35 + variant * 12, 80 + variant * 32, 150 - variant * 24, [36, 70, 115]);
  if (options.leg) {
    // A pale grey leg joined to the product that reaches 3 px into the badge.
    paint(150, 168, 66, 8, [210, 212, 215]);
    paint(205, 168, 11, 60, [210, 212, 215]);
  }
  if (options.badge === 'large') {
    paint(199, 225, 42, 16, [28, 40, 62]);
    for (let glyph = 0; glyph < 5; glyph++) paint(203 + 7 * glyph, 230, 3, 6, [250, 250, 250]);
  }
  const smallLine = (y: number) => {
    paint(212, y, 34, 10, [28, 40, 62]);
    for (let glyph = 0; glyph < 5; glyph++) paint(215 + 6 * glyph, y + 2, 2, 6, [250, 250, 250]);
  };
  if (options.badge === 'small') smallLine(244);
  if (options.secondLine) smallLine(226);
  if (options.diagonal) {
    for (let glyph = 0; glyph < 7; glyph++) paint(30 + 27 * glyph, 187 - 23 * glyph, 3, 18, [215, 25, 30]);
  }
  return { width, height, data };
}

async function learnedGuard(badge: 'large' | 'small') {
  return learnedFrom(4, [0, 1, 2].map(variant => png(studioPhoto, variant, { badge })).concat(png(studioPhoto, 0)));
}

interface CataloguePhotoOptions {
  readonly gap?: number;
  readonly gradient?: boolean;
  readonly diagonal?: boolean;
  readonly extraCorner?: boolean;
}

function cataloguePhoto(variant: number, options: CataloguePhotoOptions = {}) {
  const width = 1000, height = 1000;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const fill = options.gradient ? 200 + Math.round(52 * x / width) : 252;
    data.set([fill, fill, fill, 255], (y * width + x) * 4);
  }
  const paint = (x0: number, y0: number, w: number, h: number, rgb: readonly number[]) => {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) data.set(rgb, (y * width + x) * 4);
  };
  paint(240 - variant * 40, 120 + variant * 35, 480 + variant * 50, 550 - variant * 40, [36, 70, 115, 255]);
  if (options.gap !== undefined) {
    paint(650, 600, 234, 24, [70, 82, 98, 255]);
    paint(860, 600, 24, 320 - options.gap, [70, 82, 98, 255]);
  }
  const badge = (x: number) => {
    paint(x, 920, 120, 40, [28, 40, 62, 255]);
    for (let glyph = 0; glyph < 5; glyph++) paint(x + 12 + glyph * 20, 926, 12, 28, [250, 250, 250, 255]);
  };
  badge(840);
  if (options.extraCorner) badge(40);
  if (options.diagonal) for (let glyph = 0; glyph < 7; glyph++) {
    paint(120 + 105 * glyph, 730 - 90 * glyph, 12, 70, [215, 25, 30, 255]);
  }
  return { width, height, data };
}

async function catalogueGuard() {
  return learnedFrom(3, [0, 1, 2].map(variant => png(cataloguePhoto, variant)));
}

describe('template fallback', () => {
  afterEach(() => vi.restoreAllMocks());

  it('re-evaluates a v1 held source on resume under v2', async () => {
    await mkdir('.tmp', { recursive: true });
    const root = refuseHeldOutPath(await mkdtemp('.tmp/markfallback-resume-'));
    const options = {
      listings: join(root, 'listings.json'), assets: join(root, 'assets'), spec: join(root, 'spec.json'),
      out: join(root, 'out'), resume: false, dryRun: false, only: [], shard: null,
    };
    try {
      await mkdir(options.assets);
      const names = ['witness-0.png', 'witness-1.png', 'witness-2.png', 'near-leg.png'];
      for (const [index, name] of names.entries()) {
        await writeFile(join(options.assets, name), png(cataloguePhoto, index % 3, index === 3 ? { gap: 6 } : {}));
      }
      await writeFile(options.listings, JSON.stringify({ listings: names.map((name, index) => ({
        id: 'product-' + index, title: 'Product', images: [{ path: name }],
      })) }));
      await writeFile(options.spec, JSON.stringify({
        version: 1, background: '#ffffff', shadow: 'keep', sizes: [{ name: 'square', width: 1000, height: 1000 }],
        format: 'png', quality: 95, framing: { rule: 'centre', margin: 0.075 }, mark: null,
        filename: '{listingId}-{n}.{ext}', blockingQc: [], stages: { separation: 'editor', tone: 'none' },
      }));
      // Suppress only the new fallback to retain a held source with the original v1 cleaner's pixels.
      const build = vi.spyOn(markEvidence, 'buildLocalMethodMarkEvidence').mockResolvedValue(undefined);
      // Another program keeps saving a tsconfig.json below the project meanwhile: no photo in hand is lost by it.
      const saving = setInterval(() => writeFileSync(join(root, 'tsconfig.json'), '{}'), 300);
      const first = (await runCatalogue(options, () => {}).finally(() => clearInterval(saving)))!;
      build.mockRestore();
      const held = first.rows.find(row => row.sourceImage === 'near-leg.png')!;
      expect(held, JSON.stringify(held.exceptions)).toMatchObject({ status: 'held', approvedForRelease: false });
      expect(held.exceptions).toContainEqual(expect.objectContaining({ reason: 'vendor-mark-present' }));
      const second = (await runCatalogue({ ...options, resume: true }, () => {}))!;
      const clean = second.rows.find(row => row.sourceImage === 'near-leg.png')!;
      expect(clean).toMatchObject({ status: 'prepared', approvedForRelease: true });
      const removed = clean.exceptions.find(entry => entry.reason === 'vendor-mark-removed')!;
      expect(removed.evidence).toMatchObject({ guardOutcome: 'template-fallback-applied' });
      expect(clean.exceptions.some(entry => entry.reason === 'vendor-mark-present')).toBe(false);
      expect(clean.fingerprint).not.toBe(held.fingerprint);
      expect(hash(await readFile(join(options.out, clean.evidenceDirectory!, 'source.png'))))
        .toBe((removed.evidence as { cleanedSha256: string }).cleanedSha256);
    } finally { await rm(root, { recursive: true, force: true }); }
  }, 240_000);
});

describe('worker offload', () => {
  afterEach(() => vi.restoreAllMocks());

  it('cleans in a slot child exactly as in-process, across applied, fallback, held and unreadable sources', async () => {
    const cases: [() => ReturnType<typeof learnedGuard>, Uint8Array][] = [
      [() => learnedGuard('large'), png(studioPhoto, 1, { badge: 'large' })],
      [() => learnedGuard('large'), png(studioPhoto, 2)],
      [catalogueGuard, png(cataloguePhoto, 0, { gap: 6 })],
      [catalogueGuard, png(cataloguePhoto, 0, { gap: 2 })],
      [catalogueGuard, png(cataloguePhoto, 0, { gap: 6, diagonal: true })],
      [catalogueGuard, new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])],
    ];
    const fallbacks: string[] = [];
    const worker = startQualifyWorker(reason => fallbacks.push(reason));
    let answered = 0;
    const offload: CleanSourceOffload = async job => {
      const outcome = await worker.clean!(job);
      if (outcome && 'result' in outcome) answered++;
      return outcome;
    };
    try {
      for (const [make, bytes] of cases) {
        const [local, remote] = [await make(), await make()];
        try {
          const expected = await local.cleanSource(bytes);
          expect(await remote.cleanSource(bytes, offload)).toEqual(expected);
          expect(remote.stats()).toEqual(local.stats());
        } finally { await Promise.all([local.close(), remote.close()]); }
      }
      expect({ answered, fallbacks }).toEqual({ answered: cases.length, fallbacks: [] });
    } finally { await worker.close(); }
  }, 180_000);

  it.each([
    ['cannot answer', null],
    ['needs the browser decoder', { needsBrowserDecode: true }],
  ] as const)('cleans in-process when the child %s, counting the fallback once', async (_name, answer) => {
    const [local, remote] = [await catalogueGuard(), await catalogueGuard()];
    try {
      const bytes = png(cataloguePhoto, 0, { gap: 6 });
      let asked = 0;
      const offload: CleanSourceOffload = async () => { asked++; return answer as CleanSourceOutcome | null; };
      expect(await remote.cleanSource(bytes, offload)).toEqual(await local.cleanSource(bytes));
      expect(asked).toBe(1);
      expect(remote.stats()).toEqual({ reached: 1, applied: 1, refusals: {} });
    } finally { await Promise.all([local.close(), remote.close()]); }
  }, 180_000);

  it('serializes in-process cleans behind the shared decoder', async () => {
    const build = markEvidence.buildLocalMethodMarkEvidence;
    let active = 0, peak = 0;
    vi.spyOn(markEvidence, 'buildLocalMethodMarkEvidence').mockImplementation(async (...args) => {
      active++; peak = Math.max(peak, active);
      try { await new Promise<void>(resolve => setImmediate(resolve)); return await build(...args); }
      finally { active--; }
    });
    const guard = await catalogueGuard();
    try {
      const bytes = png(cataloguePhoto, 0, { gap: 6 });
      const results = await Promise.all([guard.cleanSource(bytes), guard.cleanSource(bytes, async () => null)]);
      expect(results[1]).toEqual(results[0]);
      expect({ peak, stats: guard.stats() }).toEqual({ peak: 1, stats: { reached: 2, applied: 2, refusals: {} } });
    } finally { await guard.close(); }
  }, 180_000);
});
