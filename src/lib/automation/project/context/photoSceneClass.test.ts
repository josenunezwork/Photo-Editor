import { afterEach, describe, expect, it, vi } from 'vitest';
import { sampleTestProof, sampleTestSources, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import { methodJobJson } from '@/lib/automation/project/jobs/projectMethodPlan';
import { projectMethodContextNote } from '@/lib/automation/project/jobs/projectMethodExecutor';
import { prepareProjectMethodItem } from '@/lib/automation/project/jobs/projectMethodPrepareItem';
import { contextNotesKey, readContextNotes, recordContextNote } from './contextNotesStore';
import type { ContextNoteV1, PhotoSceneV1 } from './contextTypes';
import { buildPhotoContext, type PhotoContextInput } from './photoContext';
import { PHOTO_SCENE_CLASSIFIER, photoSceneClass, SEAM_STEP, SEAM_STEPS, TEXTURE_STEP } from './photoSceneClass';

const shared = vi.hoisted(() => ({ hold: false, sceneCalls: 0 }));
vi.mock('./photoSceneClass', async importOriginal => {
  const actual = await importOriginal<typeof import('./photoSceneClass')>();
  return {
    ...actual,
    photoSceneClass: (...args: Parameters<typeof actual.photoSceneClass>) => {
      shared.sceneCalls++;
      return actual.photoSceneClass(...args);
    },
  };
});
vi.mock('@/lib/automation/generalImage/methodLocalRunner', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/methodLocalRunner')>();
  return {
    ...actual,
    runLocalMethod: vi.fn(async (...args: Parameters<typeof actual.runLocalMethod>) => {
      const result = await actual.runLocalMethod(...args);
      return shared.hold ? { status: 'needs-check' as const, receipt: { ...result.receipt,
        failures: ['source-enlargement-required'], requiredEnlargement: 2.5, enlargementLimit: 1.5 } } : result;
    }),
  };
});

afterEach(() => { shared.hold = false; shared.sceneCalls = 0; });

const W = 400;
const H = 300;
type Rgb = readonly [number, number, number];

/** A deterministic hash in [0, 1) for pixel noise. */
const hash = (x: number, y: number) => {
  let h = Math.imul(x * 374761393 + y * 668265263, 1274126177) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/** A frame whose backdrop is `back(x, y)` with a centred subject covering `subjectSide` of each side. */
function frame(back: (x: number, y: number) => Rgb, subject: Rgb, subjectSide = 0.6, w = W, h = H): Uint8Array {
  const rgba = new Uint8Array(w * h * 4);
  const [x0, x1] = [w * (1 - subjectSide) / 2, w * (1 + subjectSide) / 2];
  const [y0, y1] = [h * (1 - subjectSide) / 2, h * (1 + subjectSide) / 2];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = x >= x0 && x < x1 && y >= y0 && y < y1 ? subject : back(x, y);
      const at = (y * w + x) * 4;
      rgba[at] = c[0]; rgba[at + 1] = c[1]; rgba[at + 2] = c[2]; rgba[at + 3] = 255;
    }
  }
  return rgba;
}

const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
const grey = (v: number): Rgb => [clamp(v), clamp(v), clamp(v)];
/** A seamless sweep's slight noise (about ±2). */
const paperNoise = (x: number, y: number) => (hash(x, y) - 0.5) * 4;

const FRAMES: ReadonlyArray<readonly [string, Uint8Array, PhotoSceneV1]> = [
  ['white sweep', frame((x, y) => grey(248 + paperNoise(x, y)), grey(90)), { backdrop: 'plain-light', lighting: 'even' }],
  ['black velvet', frame((x, y) => grey(12 + paperNoise(x, y)), grey(180)), { backdrop: 'plain-dark', lighting: 'even' }],
  ['coloured paper', frame((x, y) => [clamp(200 + paperNoise(x, y)), 60, 60], grey(200)), { backdrop: 'plain-colour', lighting: 'even' }],
  ['noisy wood', frame((x, y) => { const v = 60 + hash(x, y) * 140; return [clamp(v * 1.2), clamp(v * 0.8), clamp(v * 0.45)]; }, grey(150)),
    { backdrop: 'textured', lighting: 'even' }],
  ['left-to-right gradient', frame(x => grey(255 - (145 * x) / W), grey(90)), { backdrop: 'plain-light', lighting: 'gradient' }],
  ['dim room', frame((x, y) => grey(50 + paperNoise(x, y)), grey(20)), { backdrop: 'plain-dark', lighting: 'dim' }],
  ['overexposed', frame(() => grey(255), grey(246)), { backdrop: 'plain-light', lighting: 'bright' }],
];

describe('photoSceneClass', () => {
  it.each(FRAMES)('classes a synthetic %s frame', (_name, rgba, expected) => {
    expect(photoSceneClass(rgba, W, H)).toEqual(expected);
  });

  it('gives the same class for the same pixels, never writes them, and is null for an invalid frame', () => {
    for (const [, rgba, expected] of FRAMES) {
      const before = rgba.slice();
      expect(photoSceneClass(rgba, W, H)).toEqual(photoSceneClass(rgba.slice(), W, H));
      expect(photoSceneClass(rgba, W, H)).toEqual(expected);
      expect(rgba).toEqual(before);
    }
    expect(photoSceneClass(new Uint8Array(4), 1, 1)).toEqual({ backdrop: 'plain-dark', lighting: 'dim' });
    expect(photoSceneClass(new Uint8Array(8), 1, 1)).not.toBeNull();
    expect(photoSceneClass(new Uint8Array(4), 2, 1)).toBeNull();
    expect(photoSceneClass(new Uint8Array(0), 0, 0)).toBeNull();
    expect(photoSceneClass(new Uint8Array(16), 1.5, 2)).toBeNull();
  });

  it('reads at most 64x64 pixels of a 12 MP frame', () => {
    const w = 4000; const h = 3000;
    const pixels = new Uint8Array(w * h * 4).fill(240);
    let reads = 0;
    const counted = new Proxy(pixels, {
      get(target, key, receiver) {
        if (typeof key === 'string' && /^\d+$/u.test(key)) reads++;
        const value = Reflect.get(target, key, receiver === counted ? target : receiver) as unknown;
        return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
      },
    });
    expect(photoSceneClass(counted, w, h)).toEqual({ backdrop: 'plain-light', lighting: 'even' });
    expect(reads).toBe(64 * 64 * 3);
    const started = performance.now();
    for (let i = 0; i < 20; i++) photoSceneClass(pixels, w, h);
    const ms = (performance.now() - started) / 20;
    console.info(`[photoSceneClass] 12 MP frame: ${ms.toFixed(3)} ms per call, ${reads} channel reads`);
    expect(ms).toBeLessThan(5);
  });

  it('exports the classifier version token and texture constants', () => {
    expect(PHOTO_SCENE_CLASSIFIER).toBe('ring-steps-v2');
    expect(TEXTURE_STEP).toBeGreaterThan(0);
    expect(SEAM_STEP).toBeGreaterThan(TEXTURE_STEP);
    expect(SEAM_STEPS).toBeGreaterThanOrEqual(4);
  });

  it('ignores an isolated stray pixel in the ring so a single speck does not mark a plain backdrop textured', () => {
    const plain = frame(() => grey(220), grey(120), 0.6, 64, 64);
    const at = (1 * 64 + 1) * 4;
    plain[at] = 20; plain[at + 1] = 20; plain[at + 2] = 20;
    expect(photoSceneClass(plain, 64, 64)?.backdrop).toBe('plain-light');
  });

  it('classes left-to-right stripes (rows alternating by 30 luma) as textured', () => {
    const striped = frame((_x, y) => grey(y % 2 === 0 ? 185 : 155), grey(120), 0.6, 64, 64);
    expect(photoSceneClass(striped, 64, 64)?.backdrop).toBe('textured');
  });

  it('classes a two-tone border (top half luma 200, bottom half luma 120) as textured', () => {
    const split = frame((_x, y) => grey(y < 32 ? 200 : 120), grey(120), 0.6, 64, 64);
    expect(photoSceneClass(split, 64, 64)?.backdrop).toBe('textured');
  });

  it('keeps a flat border with a 10% top-to-bottom fall-off in its plain class', () => {
    const lightFalloff = frame((_x, y) => grey(230 * (1 - 0.1 * (y / H))), grey(120));
    const darkFalloff = frame((_x, y) => grey(55 * (1 - 0.1 * (y / H))), grey(140));
    const colourFalloff = frame(
      (_x, y) => {
        const k = 1 - 0.1 * (y / H);
        return [clamp(200 * k), clamp(65 * k), clamp(60 * k)];
      },
      grey(140),
    );
    expect(photoSceneClass(lightFalloff, W, H)?.backdrop).toBe('plain-light');
    expect(photoSceneClass(darkFalloff, W, H)?.backdrop).toBe('plain-dark');
    expect(photoSceneClass(colourFalloff, W, H)?.backdrop).toBe('plain-colour');
  });

  it('reads only ring samples for backdrop: random inner area matches a flat inner area', () => {
    const size = 64;
    const flatInner = frame(() => grey(220), grey(128), 0.7, size, size);
    const randomInner = flatInner.slice();
    const min = Math.ceil(size * 0.06);
    const max = Math.floor(size * 0.94);
    for (let y = min; y < max; y++) {
      for (let x = min; x < max; x++) {
        const at = (y * size + x) * 4;
        const v = Math.floor(hash(x, y) * 256);
        randomInner[at] = v;
        randomInner[at + 1] = (v * 3 + 17) & 255;
        randomInner[at + 2] = (v * 7 + 53) & 255;
      }
    }
    expect(photoSceneClass(randomInner, size, size)).toEqual(photoSceneClass(flatInner, size, size));

    // Even a sharp alternating inner checkerboard must not leak into ring step or two-tone measures.
    const harshInner = flatInner.slice();
    for (let y = min; y < max; y++) {
      for (let x = min; x < max; x++) {
        const at = (y * size + x) * 4;
        const v = (x + y) % 2 === 0 ? 255 : 0;
        harshInner[at] = v;
        harshInner[at + 1] = v;
        harshInner[at + 2] = v;
      }
    }
    expect(photoSceneClass(harshInner, size, size)?.backdrop).toBe('plain-light');
  });

  it('reports timing on a 1,536 px picture', () => {
    const size = 1536;
    const pixels = new Uint8Array(size * size * 4).fill(200);
    for (let i = 0; i < 100; i++) photoSceneClass(pixels, size, size);
    const reps = 500;
    const runs: number[] = [];
    for (let r = 0; r < 5; r++) {
      const started = performance.now();
      for (let i = 0; i < reps; i++) photoSceneClass(pixels, size, size);
      runs.push((performance.now() - started) / reps);
    }
    runs.sort((a, b) => a - b);
    const median = runs[2]!;
    console.info(`[photoSceneClass] 1536x1536 frame: median ${median.toFixed(5)} ms per call`);
    expect(median).toBeLessThan(5);
  });
});

describe('scene in the photo context and the note', () => {
  const scene: PhotoSceneV1 = { backdrop: 'plain-light', lighting: 'gradient' };
  const base: PhotoContextInput = { nativeWidth: 10, nativeHeight: 10, holdReason: 'margin-text' };

  it('copies only a valid scene into the record and the note', () => {
    expect(buildPhotoContext({ ...base, scene })?.scene).toEqual(scene);
    expect(buildPhotoContext({ ...base, scene: { ...scene, extra: 1 } as PhotoSceneV1 })?.scene).toEqual(scene);
    expect(buildPhotoContext(base)).not.toHaveProperty('scene');
    expect(buildPhotoContext({ ...base, scene: { backdrop: 'wood', lighting: 'even' } as unknown as PhotoSceneV1 }))
      .not.toHaveProperty('scene');
    expect(projectMethodContextNote('job', 1, { ...base, scene }, [])?.scene).toEqual(scene);
    expect(projectMethodContextNote('job', 1, base, [])).not.toHaveProperty('scene');
  });

  function memoryStorage() {
    const map = new Map<string, string>();
    const local = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => { map.set(k, v); },
      removeItem: (k: string) => { map.delete(k); },
      key: (i: number) => [...map.keys()][i] ?? null,
      get length() { return map.size; },
    };
    return { map, storage: () => local };
  }
  const note = (ordinal: number, extra: Record<string, unknown> = {}) => ({
    jobId: 'job-1', ordinal, holdReason: 'margin-text', wouldApply: 'none',
    why: { sentence: 'No earlier choice applies.', evidence: { outcome: 'original', reason: 'margin-text', photos: 0, runs: 0 } },
    ...extra,
  }) as unknown as ContextNoteV1;

  it('round-trips a note with and without scene, and reads a note stored before scene existed', () => {
    const { map, storage } = memoryStorage();
    // As main writes it today: no scene key at all.
    map.set(contextNotesKey('p', 'job-1'), JSON.stringify({ version: 1, jobId: 'job-1', updatedAt: 5, notes: [note(0)] }));
    expect(readContextNotes('p', storage)).toEqual({ corrupt: false, jobs: [{ jobId: 'job-1', updatedAt: 5, notes: [note(0)] }] });
    expect(recordContextNote('p', note(1, { scene }), 6, storage)).toBe(true);
    const read = readContextNotes('p', storage);
    expect(read.corrupt).toBe(false);
    expect(read.jobs[0]!.notes).toEqual([note(0), note(1, { scene })]);
    expect(read.jobs[0]!.notes[0]).not.toHaveProperty('scene');
  });

  it('refuses a malformed scene on write, and reads a stored one as corrupt without touching it', () => {
    const bad = [null, 'plain-light', [], {}, { backdrop: 'plain-light' }, { lighting: 'even' },
      { backdrop: 'wood', lighting: 'even' }, { backdrop: 'plain-light', lighting: 'Even' }];
    for (const value of bad) {
      const { map, storage } = memoryStorage();
      expect(recordContextNote('p', note(0, { scene: value }), 1, storage)).toBe(false);
      expect(map.size).toBe(0);
      const raw = JSON.stringify({ version: 1, jobId: 'job-1', updatedAt: 1, notes: [note(0, { scene: value })] });
      map.set(contextNotesKey('p', 'job-1'), raw);
      expect(readContextNotes('p', storage)).toEqual({ corrupt: true, jobs: [] });
      expect(map.get(contextNotesKey('p', 'job-1'))).toBe(raw);
    }
  });
});

describe('prepareProjectMethodItem scene (shadow)', () => {
  async function inputs() {
    const version = await sampleTestVersion();
    const { proof } = await sampleTestProof(version, 3);
    const [source] = await sampleTestSources(1);
    const expected = (await methodSampleWitness(source!.identity, source!))!;
    return { source: source!, expected, definition: version.definition, parameters: proof.parameters, markSet: null,
      assertActive: () => undefined };
  }

  it('measures the scene only for a held photo with a callback, beside a byte-identical result', async () => {
    const base = await inputs();
    shared.hold = true;
    const without = await prepareProjectMethodItem(base);
    expect(shared.sceneCalls).toBe(0);
    const seen: PhotoContextInput[] = [];
    const withContext = await prepareProjectMethodItem({ ...base, onPhotoContext: c => { seen.push(c); } });
    expect(without.kind).toBe('skip');
    expect(methodJobJson(withContext)).toBe(methodJobJson(without));
    expect(shared.sceneCalls).toBe(1);
    const expectedScene = photoSceneClass(base.source.rgba, base.source.width, base.source.height);
    expect(expectedScene).not.toBeNull();
    expect(seen).toHaveLength(1);
    expect(seen[0]!.scene).toEqual(expectedScene);
    expect(buildPhotoContext(seen[0]!)?.scene).toEqual(expectedScene);

    shared.sceneCalls = 0;
    const staleSeen: PhotoContextInput[] = [];
    await prepareProjectMethodItem({ ...base, expected: { ...base.expected, pixelDigest: '0'.repeat(64) },
      onPhotoContext: c => { staleSeen.push(c); } });
    expect(staleSeen[0]!.scene).toEqual(expectedScene);
    expect(shared.sceneCalls).toBe(1);
  }, 60_000);

  it('measures a passed (released) photo only with the callback set, with no hold reason, and leaves its result unchanged', async () => {
    const base = await inputs();
    const plain = await prepareProjectMethodItem(base);
    expect(shared.sceneCalls).toBe(0);
    const seen: PhotoContextInput[] = [];
    const passed = await prepareProjectMethodItem({ ...base, onPhotoContext: c => { seen.push(c); } });
    expect(passed.kind).toBe('passed');
    expect(passed).toEqual(plain);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.holdReason).toBeUndefined();
    expect(seen[0]!.scene).toBeDefined();
    expect(shared.sceneCalls).toBe(1);
  }, 60_000);
});
