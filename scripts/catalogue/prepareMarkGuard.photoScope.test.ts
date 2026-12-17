import { describe, expect, it, vi } from 'vitest';

import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { createPrepareMarkGuard, type CleanSourceResult } from './prepareMarkGuard';
import { brandMarkAssemblyTestHooks } from '@/lib/marketplace/brandMarks';

vi.setConfig({ testTimeout: 180_000 });

type Rgb = readonly [number, number, number];
const hooks = brandMarkAssemblyTestHooks;
const probe = hooks.resampleProbe;

interface Photo { readonly width: number; readonly height: number; readonly data: Uint8Array }

function blank(width: number, height: number, rgb: Rgb = [252, 252, 252]): Photo {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([rgb[0], rgb[1], rgb[2], 255], i * 4);
  return { width, height, data };
}

function paint(photo: Photo, x0: number, y0: number, w: number, h: number, rgb: Rgb) {
  for (let y = Math.max(0, y0); y < Math.min(photo.height, y0 + h); y++) {
    for (let x = Math.max(0, x0); x < Math.min(photo.width, x0 + w); x++) photo.data.set([rgb[0], rgb[1], rgb[2], 255], (y * photo.width + x) * 4);
  }
}

interface SceneOptions {
  readonly mark?: boolean;
  /** Product leg `gap` px from the badge: the primary exclusion guard refuses it and the template fallback runs. */
  readonly gap?: number;
  readonly centreText?: boolean;
  readonly backdrop?: Rgb;
  readonly scale?: number;
}

/** A catalogue photo: a product block and a corner badge of five white glyphs on a dark plate. */
function scene(variant: number, options: SceneOptions = {}): Photo {
  const s = options.scale ?? 1;
  const size = Math.round(1000 * s);
  const photo = blank(size, size, options.backdrop);
  const r = (v: number) => Math.round(v * s);
  paint(photo, r(240 - variant * 40), r(120 + variant * 35), r(480 + variant * 50), r(550 - variant * 40), [36, 70, 115]);
  if (options.gap !== undefined) {
    paint(photo, r(650), r(600), r(234), r(24), [70, 82, 98]);
    paint(photo, r(860), r(600), r(24), r(320 - options.gap), [70, 82, 98]);
  }
  if (options.mark !== false) {
    paint(photo, r(840), r(920), r(120), r(40), [28, 40, 62]);
    for (let glyph = 0; glyph < 5; glyph++) paint(photo, r(852 + glyph * 20), r(926), r(12), r(28), [250, 250, 250]);
  }
  if (options.centreText) for (let glyph = 0; glyph < 9; glyph++) paint(photo, 300 + glyph * 44, 760, 14, 40, [20, 20, 20]);
  return photo;
}

async function guardFor(learnFrom: readonly Photo[]) {
  const guard = createPrepareMarkGuard(learnFrom.length);
  await guard.learn((async function* () { for (const photo of learnFrom) yield encodeRgba8Png(photo); })());
  return guard;
}

type Arm = 'main-direct' | 'per-call' | 'photo';

/** Cleans `bytes` on main's direct path, on main's one-scope-per-call path, or with the new photo scope. */
async function clean(guard: Awaited<ReturnType<typeof guardFor>>, bytes: Uint8Array, arm: Arm) {
  const before = { frameLabellings: probe.frameLabellings, photoScopeCalls: probe.photoScopeCalls, frameHits: probe.frameHits };
  probe.disabled = arm === 'main-direct';
  probe.photoDisabled = arm !== 'photo';
  const log: NonNullable<typeof probe.frameLog> = [];
  probe.frameLog = log;
  try {
    const result = await guard.cleanSource(bytes.slice());
    return {
      result,
      log,
      labellings: probe.frameLabellings - before.frameLabellings,
      photoScopeCalls: probe.photoScopeCalls - before.photoScopeCalls,
      frameHits: probe.frameHits - before.frameHits,
    };
  } finally {
    probe.disabled = false;
    probe.photoDisabled = false;
    probe.frameLog = null;
  }
}

function comparable(result: CleanSourceResult) {
  return { ...result, bytes: result.bytes ? Array.from(result.bytes) : null, grownMask: result.grownMask ? Array.from(result.grownMask) : undefined };
}

describe('brand-mark photo scope in the prepare mark guard', () => {
  it('labels the frame once per distinct backdrop key per photo across detect, evidence and validation', async () => {
    const guard = await guardFor([0, 1, 2].map(v => scene(v)));
    const bytes = encodeRgba8Png(scene(0, { gap: 6 }));
    const perCall = await clean(guard, bytes, 'per-call');
    const photo = await clean(guard, bytes, 'photo');
    // The template fallback route: detect, buildLocalMethodMarkEvidence and validateLocalMethodMarkEvidence all ran.
    expect(photo.result.finding?.evidence).toMatchObject({ guardOutcome: 'template-fallback-applied' });
    expect(comparable(photo.result)).toEqual(comparable(perCall.result));

    const original = (log: typeof perCall.log) => log.filter(entry => entry.rgba === log[0]!.rgba);
    const keys = (log: typeof perCall.log) => new Set(log.map(entry => entry.key));
    const before = original(perCall.log), after = original(photo.log);
    // Main repeats the same whole-frame labelling in each top-level call on the photo.
    expect(before.length).toBeGreaterThan(keys(before).size);
    // Rule 12: with the photo scope every labelling of the original photo is kept by that scope, once per key.
    expect(after.length).toBe(keys(before).size);
    expect(keys(after)).toEqual(keys(before));
    expect(after.every(entry => entry.photo)).toBe(true);
    // Detect and validation; the evidence step reuses detect's analysis of this photo instead of searching it again.
    expect(photo.photoScopeCalls).toBeGreaterThanOrEqual(2);
    expect(perCall.photoScopeCalls).toBe(0);
    // The cleaned copy is another buffer: its own per-call scopes, exactly as on main, never the photo's.
    const cleanedBefore = perCall.log.filter(entry => entry.rgba !== perCall.log[0]!.rgba);
    const cleanedAfter = photo.log.filter(entry => entry.rgba !== photo.log[0]!.rgba);
    expect(cleanedAfter.map(entry => entry.key)).toEqual(cleanedBefore.map(entry => entry.key));
    expect(cleanedAfter.some(entry => entry.photo)).toBe(false);
    expect(photo.labellings).toBe(perCall.labellings - (before.length - after.length));
    expect(hooks.photoScopeCount()).toBe(0);
  });

  it('returns findings, boxes, cleaned bytes and cleanedSha256 identical to main on every scene kind', async () => {
    const guard = await guardFor([0, 1, 2].map(v => scene(v)));
    const tinted = await guardFor([0, 1, 2].map(v => scene(v, { backdrop: [236, 224, 200] })));
    const scaled = await guardFor([0, 1, 2].flatMap(v => [scene(v, { scale: 0.32 }), scene(v)]));
    const cases: [string, Awaited<ReturnType<typeof guardFor>>, Photo][] = [
      ['corner logo', guard, scene(1)],
      ['template fallback', guard, scene(0, { gap: 6 })],
      ['centre text overlay', guard, scene(2, { centreText: true })],
      ['no mark', guard, scene(1, { mark: false })],
      ['tinted backdrop', tinted, scene(1, { backdrop: [236, 224, 200] })],
      ['mark at 0.32x', scaled, scene(1, { scale: 0.32 })],
      ['mark at 1x', scaled, scene(1)],
    ];
    const outcomes: Record<string, unknown> = {};
    let reached = 0;
    for (const [name, g, photo] of cases) {
      const bytes = encodeRgba8Png(photo);
      const main = await clean(g, bytes, 'main-direct');
      const perCall = await clean(g, bytes, 'per-call');
      const scoped = await clean(g, bytes, 'photo');
      expect(comparable(scoped.result), name).toEqual(comparable(main.result));
      expect(comparable(perCall.result), name).toEqual(comparable(main.result));
      reached += scoped.photoScopeCalls;
      outcomes[name] = (scoped.result.finding?.evidence as { guardOutcome?: string } | undefined)?.guardOutcome ?? scoped.result.finding?.reason ?? 'clean';
    }
    // The scenes cover the routes they are named for.
    expect(outcomes).toMatchObject({
      'corner logo': 'applied', 'template fallback': 'template-fallback-applied', 'centre text overlay': 'overlay-text', 'no mark': 'clean',
    });
    expect(reached).toBeGreaterThan(0);
    expect(hooks.photoScopeCount()).toBe(0);
  });
});

