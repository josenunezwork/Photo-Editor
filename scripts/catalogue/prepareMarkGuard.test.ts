import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as markEvidence from '@/lib/automation/generalImage/methodBrandMarks';
import * as localSubject from '@/lib/automation/generalImage/methodLocalSubject';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeSource } from '../marketplaceBatch/decode';
import { hash } from './identity';
import { runCatalogue } from './run';
import { refuseHeldOutPath } from './batchJournal';
import {
  createPrepareMarkGuard, PREPARE_MARK_CLEAN_REVISION, type CleanSourceOffload, type CleanSourceOutcome, type PrepareMarkGuardCache,
} from './prepareMarkGuard';
import { startQualifyWorker } from './releaseQualifyWorkerPool';

function productWithOutlinedArtwork(separateClusters: boolean) {
  const width = 320, height = 280;
  const data = new Uint8Array(width * height * 4).fill(255);
  function paint(x: number, y: number, w: number, h: number, rgb: readonly number[]) {
    for (let row = y; row < y + h; row++) for (let col = x; col < x + w; col++) {
      data.set(rgb, (row * width + col) * 4);
    }
  }
  paint(30, 45, 260, 190, [132, 145, 172, 255]);
  for (let glyph = 0; glyph < 8; glyph++) {
    const x = 48 + 14 * glyph + (glyph < 4 ? 0 : separateClusters ? 85 : 5);
    paint(x, 178, 12, 11, [24, 24, 24, 255]);
    paint(x + 3, 180, 6, 7, [255, 255, 255, 255]);
  }
  return encodeRgba8Png({ width, height, data });
}

it('does not join widely separated packaging details into an outlined caption', async () => {
  const guard = createPrepareMarkGuard(1);
  await expect(guard.inspect(productWithOutlinedArtwork(true))).resolves.toEqual([]);
});

it('holds an actual outlined caption even when every glyph is inside the product', async () => {
  const guard = createPrepareMarkGuard(1);
  await expect(guard.inspect(productWithOutlinedArtwork(false))).resolves.toMatchObject([{
    stage: 'qc', reason: 'overlay-text', evidence: { kinds: ['outlined-caption'] },
  }]);
});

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

function decoded(bytes: Uint8Array) {
  const result = decodeSource(bytes);
  if (!result.ok) throw new Error(result.reason);
  return result.source;
}

describe('cleanSource', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('cleans an isolated learned corner badge on a studio sweep without writing outside the mask', async () => {
    const exclusion = vi.spyOn(localSubject, 'applyCapabilityExclusionMask');
    const guard = await learnedGuard('large');
    const original = studioPhoto(1, { badge: 'large' });
    const result = await guard.cleanSource(encodeRgba8Png(original));
    expect(exclusion.mock.calls.length).toBeGreaterThan(0);
    expect(result.bytes).not.toBeNull();
    expect(result.cleanedSha256).toBe(hash(result.bytes!));
    expect(result.finding).toMatchObject({
      stage: 'mark', reason: 'vendor-mark-removed', blocking: false,
      evidence: { guardOutcome: 'applied', cleanedSha256: result.cleanedSha256, maskedPixels: expect.any(Number), boxes: expect.any(Array) },
    });
    expect(result.findings).toEqual([result.finding]);
    const cleaned = decoded(result.bytes!);
    let cornerError = 0, outside = 0;
    for (let y = 225; y < 241; y++) for (let x = 199; x < 241; x++) {
      const at = (y * studioSize + x) * 4, sweep = sweepAt(y);
      for (let channel = 0; channel < 3; channel++) cornerError = Math.max(cornerError, Math.abs(cleaned.rgba[at + channel]! - sweep[channel]!));
    }
    for (let i = 0; i < studioSize * studioSize; i++) {
      if (result.grownMask![i]) continue;
      for (let channel = 0; channel < 4; channel++) if (cleaned.rgba[i * 4 + channel] !== original.data[i * 4 + channel]) outside++;
    }
    expect(cornerError).toBeLessThanOrEqual(2);
    expect(outside).toBe(0);
    await expect(guard.inspect(result.bytes!)).resolves.toEqual([]);
    await guard.close();
  });

  it('refuses a badge that touches a pale grey product leg and leaves the leg untouched', async () => {
    const exclusion = vi.spyOn(localSubject, 'applyCapabilityExclusionMask');
    const guard = await learnedGuard('large');
    const result = await guard.cleanSource(png(studioPhoto, 0, { badge: 'large', leg: true }));
    expect(exclusion.mock.calls.length).toBeGreaterThan(0);
    expect(result.bytes).toBeNull();
    expect(result.cleanedSha256).toBeNull();
    expect(result.finding).toMatchObject({
      stage: 'mark', reason: 'vendor-mark-present', blocking: true,
      evidence: expect.objectContaining({ guardOutcome: 'capability-mask-touched-product' }),
    });
    expect(result.findings).toEqual([result.finding]);
    await guard.close();
  });

  it('holds when a second mark line outside the learned box is still there after cleaning', async () => {
    const guard = await learnedGuard('small');
    const result = await guard.cleanSource(png(studioPhoto, 0, { badge: 'small', secondLine: true }));
    expect(result.bytes).toBeNull();
    expect(result.cleanedSha256).toBeNull();
    expect(result.finding).toMatchObject({
      stage: 'mark', reason: 'vendor-mark-present', blocking: true,
      evidence: expect.objectContaining({ guardOutcome: 'residual-after-clean' }),
    });
    await guard.close();
  });

  it('never cleans a photo that carries overlay text, with or without a corner badge', async () => {
    const guard = await learnedGuard('large');
    for (const options of [{ diagonal: true }, { diagonal: true, badge: 'large' as const }]) {
      const result = await guard.cleanSource(png(studioPhoto, 0, options));
      expect(result.bytes).toBeNull();
      expect(result.cleanedSha256).toBeNull();
      expect(result.findings).toContainEqual(expect.objectContaining({
        stage: 'qc', reason: 'overlay-text', blocking: true,
        evidence: expect.objectContaining({ kinds: expect.arrayContaining(['diagonal-stamp']) }),
      }));
      expect(result.findings.every(finding => finding.blocking)).toBe(true);
    }
    await guard.close();
  });

  it('holds a flat corner badge the product shadow reaches, which is neither learned nor detached', async () => {
    const guard = await learnedGuard('large');
    const shadowed = (badge: boolean) => {
      const photo = studioPhoto(2);
      for (let y = 200; y < 250; y++) for (let x = 6; x < 150; x++) photo.data.set([200, 200, 203, 255], (y * photo.width + x) * 4);
      if (badge) for (let y = 214; y < 240; y++) for (let x = 14; x < 40; x++) {
        if (Math.hypot(x - 27, y - 227) <= 12) photo.data.set([205, 28, 40, 255], (y * photo.width + x) * 4);
      }
      return encodeRgba8Png(photo);
    };
    const held = await guard.cleanSource(shadowed(true));
    expect(held.bytes).toBeNull();
    expect(held.finding).toMatchObject({ reason: 'vendor-mark-present', blocking: true, evidence: { attached: [{ corner: 'bottom-left' }] } });
    expect((await guard.cleanSource(shadowed(false))).findings.some(entry => entry.reason === 'vendor-mark-present')).toBe(false);
    await guard.close();
  });

  it('leaves a photo without marks alone', async () => {
    const guard = await learnedGuard('large');
    await expect(guard.cleanSource(png(studioPhoto, 2))).resolves.toEqual({
      bytes: null, cleanedSha256: null, finding: null, findings: [],
    });
    await guard.close();
  });
});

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

  it('cleans a learned badge six pixels from a leg, with zero writes outside the padded box', async () => {
    const primary = vi.spyOn(localSubject, 'applyCapabilityExclusionMask');
    const guard = await catalogueGuard();
    try {
      const original = cataloguePhoto(0, { gap: 6 });
      const result = await guard.cleanSource(encodeRgba8Png(original));
      expect(primary.mock.results[0]?.value).toMatchObject({ ok: false });
      expect(result.finding).toMatchObject({ reason: 'vendor-mark-removed', evidence: { guardOutcome: 'template-fallback-applied' } });
      expect(result).toMatchObject({ toneInput: 'original' });
      expect(result.bytes).not.toBeNull();
      const clean = decoded(result.bytes!);
      let changed = 0, outside = 0, product = 0;
      for (let i = 0; i < original.width * original.height; i++) {
        if (!clean.rgba.subarray(i * 4, i * 4 + 4).some((v, c) => v !== original.data[i * 4 + c])) continue;
        changed++;
        const x = i % 1000, y = Math.floor(i / 1000);
        if (!result.grownMask?.[i] || x < 838 || x >= 962 || y < 918 || y >= 962) outside++;
        if (y < 914) product++;
      }
      expect(changed).toBeGreaterThan(0);
      expect({ outside, product }).toEqual({ outside: 0, product: 0 });
      expect(result.cleanedSha256).toBe(hash(result.bytes!));
      expect(guard.stats()).toMatchObject({ reached: 1, applied: 1 });
      await expect(guard.inspect(result.bytes!)).resolves.toEqual([]);
    } finally { await guard.close(); }
  });

  it.each([
    ['touching foot', { gap: 0 }],
    ['two pixel gap', { gap: 2 }],
    ['gradient', { gap: 6, gradient: true }],
    ['overlay', { gap: 6, diagonal: true }],
    ['outside detached box', { gap: 6, extraCorner: true }],
  ] as const)('holds %s without publishing any pixels', async (name, options) => {
    const validation = vi.spyOn(localSubject, 'validateLocalMethodMarkEvidence');
    const guard = await catalogueGuard();
    try {
      const bytes = png(cataloguePhoto, 0, options);
      const before = hash(bytes);
      const result = await guard.cleanSource(bytes);
      expect(result.bytes === null).toBe(true);
      expect(result.cleanedSha256).toBeNull();
      expect(result.finding?.blocking).toBe(true);
      expect(hash(bytes)).toBe(before);
      expect(guard.stats().applied).toBe(0);
      if (name === 'two pixel gap') {
        expect(validation.mock.results[0]?.value).toMatchObject({ ok: true, mark: { cleanedRgba: expect.any(Uint8Array) } });
        expect(result.finding?.evidence).toMatchObject({ guardOutcome: 'template-fallback-product-contact' });
        expect(guard.stats().reached).toBe(1);
      }
      if (name === 'overlay' || name === 'outside detached box') expect(guard.stats().reached).toBe(0);
    } finally { await guard.close(); }
  });

  it('keeps primary-cleaned PNG bytes identical without entering the fallback', async () => {
    const primary = vi.spyOn(localSubject, 'applyCapabilityExclusionMask');
    const build = vi.spyOn(markEvidence, 'buildLocalMethodMarkEvidence');
    const validate = vi.spyOn(localSubject, 'validateLocalMethodMarkEvidence');
    for (const [guard, photo] of [
      [await catalogueGuard(), cataloguePhoto(0)],
      [await learnedGuard('large'), studioPhoto(1, { badge: 'large' })],
    ] as const) {
      try {
        primary.mockClear();
        const result = await guard.cleanSource(encodeRgba8Png(photo));
        const outcome = primary.mock.results[0]?.value as ReturnType<typeof localSubject.applyCapabilityExclusionMask>;
        expect(outcome.ok && outcome.applied).toBe(true);
        if (!outcome.ok || !outcome.applied) throw new Error('Primary fixture did not clean');
        expect(hash(result.bytes!)).toBe(hash(encodeRgba8Png({ width: photo.width, height: photo.height, data: outcome.cleanedRgba })));
        expect(result.finding?.evidence).toMatchObject({ guardOutcome: 'applied' });
        expect(result).not.toHaveProperty('toneInput');
        expect(guard.stats()).toEqual({ reached: 0, applied: 0, refusals: {} });
      } finally { await guard.close(); }
    }
    expect(build).not.toHaveBeenCalled();
    expect(validate).not.toHaveBeenCalled();
  });

  it('rejects an otherwise validated clean that writes one pixel outside the learned mask', async () => {
    const validate = localSubject.validateLocalMethodMarkEvidence;
    vi.spyOn(localSubject, 'validateLocalMethodMarkEvidence').mockImplementation((...args) => {
      const result = validate(...args);
      if (result.ok && result.mark?.cleanedRgba) {
        const cleanedRgba = result.mark.cleanedRgba.slice();
        cleanedRgba[0] = 0;
        return { ...result, mark: { ...result.mark, cleanedRgba } };
      }
      return result;
    });
    const guard = await catalogueGuard();
    try {
      const result = await guard.cleanSource(png(cataloguePhoto, 0, { gap: 6 }));
      expect(result.bytes === null).toBe(true);
      expect(result.finding?.evidence).toMatchObject({ guardOutcome: 'template-fallback-product-contact', templateFallbackDetail: 'outside-learned-mask' });
      expect(guard.stats()).toMatchObject({ reached: 1, applied: 0 });
    } finally { await guard.close(); }
  });

  it('holds a partial template clean when a residual mark remains', async () => {
    const validate = localSubject.validateLocalMethodMarkEvidence;
    vi.spyOn(localSubject, 'validateLocalMethodMarkEvidence').mockImplementation((...args) => {
      const result = validate(...args);
      if (result.ok && result.mark?.cleanedRgba) {
        const cleanedRgba = args[0].rgba.slice();
        // One real ink pixel clears while the rest of the badge survives for the residual detector.
        const at = (920 * 1000 + 840) * 4;
        cleanedRgba.set(result.mark.cleanedRgba.subarray(at, at + 4), at);
        return { ...result, mark: { ...result.mark, cleanedRgba } };
      }
      return result;
    });
    const guard = await catalogueGuard();
    try {
      const result = await guard.cleanSource(png(cataloguePhoto, 0, { gap: 6 }));
      expect(result.bytes === null).toBe(true);
      expect(result.finding?.evidence).toMatchObject({ guardOutcome: 'residual-after-clean' });
      expect(guard.stats()).toEqual({ reached: 1, applied: 0, refusals: { 'residual-after-clean': 1 } });
    } finally { await guard.close(); }
  });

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
      const first = (await runCatalogue(options, () => {}))!;
      build.mockRestore();
      const held = first.rows.find(row => row.sourceImage === 'near-leg.png')!;
      expect(held).toMatchObject({ status: 'held', approvedForRelease: false });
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

  it('changes the prepared-source identity revision when the guard finds more', () => {
    expect(PREPARE_MARK_CLEAN_REVISION).toBe('prepare-mark-clean-v3');
  });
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
  }, 60_000);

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
  }, 60_000);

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
  }, 60_000);
});
