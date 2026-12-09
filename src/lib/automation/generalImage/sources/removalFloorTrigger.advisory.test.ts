import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { PixelRect, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import {
  measureRemovalDraftDefects, shouldEscalateRemoval,
  type RemovalDraftDefectInput, type RemovalDraftDefectOptions, type RemovalDraftDefectWitness,
} from './removalFloorTrigger';

/**
 * The optional background-departure reading (E, scored outside the witness) is advisory only: with E absent the
 * witness is byte-identical to main, and with E present it adds one advisory `background-departure` hotspot on the
 * matte box when E >= its threshold, never a kind, never the defect flag, never the escalation decision.
 */

type Rgb = readonly [number, number, number];
type Fill = 'texture' | 'flat' | 'ghost' | 'offset' | 'halo' | 'empty';

function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

interface Spec {
  readonly name: string;
  readonly seed: number;
  readonly width: number;
  readonly height: number;
  readonly roi?: PixelRect;
  readonly blob: Readonly<{ cx: number; cy: number; rx: number; ry: number }>;
  readonly fill: Fill;
  readonly core?: boolean;
}

/** A tilted, striped backdrop with a red mark; the draft fills the matte according to `fill`. */
function scene(spec: Spec): RemovalDraftDefectInput {
  const r = rng(spec.seed);
  const { width, height } = spec;
  const roi = spec.roi ?? { x: 0, y: 0, width, height };
  const { cx, cy, rx, ry } = spec.blob;
  const inside = (lx: number, ly: number, grow: number) => spec.fill !== 'empty'
    && ((lx - cx) / (rx + grow)) ** 2 + ((ly - cy) / (ry + grow)) ** 2 <= 1;
  const backdrop = (x: number, y: number, noise: number): Rgb => {
    const t = 110 + 0.08 * x + 0.15 * y + 18 * Math.sin(x / 7) + noise * 14;
    return [t, t * 0.92, t * 0.8];
  };
  const before = new Uint8Array(width * height * 4);
  const draft = new Uint8Array(width * height * 4);
  const alpha = new Uint8Array(roi.width * roi.height);
  const core = new Uint8Array(roi.width * roi.height);
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const o = (y * width + x) * 4;
      const lx = x - roi.x, ly = y - roi.y;
      const inRoi = lx >= 0 && ly >= 0 && lx < roi.width && ly < roi.height;
      const inMatte = inRoi && inside(lx, ly, 1);
      const onMark = inRoi && inside(lx, ly, -1);
      if (inMatte) alpha[ly * roi.width + lx] = 255;
      if (inRoi && inside(lx, ly, -3)) core[ly * roi.width + lx] = 255;
      const bg = backdrop(x, y, r() - 0.5);
      const mark: Rgb = [210 + 20 * r(), 40, 60];
      const src = onMark ? mark : bg;
      before.set([clamp(src[0]), clamp(src[1]), clamp(src[2]), 255], o);
      let out: Rgb = src;
      if (inMatte) {
        const n = r() - 0.5;
        if (spec.fill === 'flat') out = [118, 109, 94];
        else if (spec.fill === 'ghost') out = [0.5 * bg[0] + 0.5 * mark[0], 0.5 * bg[1] + 0.5 * mark[1], 0.5 * bg[2] + 0.5 * mark[2]];
        else if (spec.fill === 'offset') out = backdrop(x, y, n).map(v => v + 16) as unknown as Rgb;
        else out = backdrop(x, y, n);
      } else if (spec.fill === 'halo' && inRoi && inside(lx, ly, 3)) {
        out = [235, 235, 235];
      }
      draft.set([clamp(out[0]), clamp(out[1]), clamp(out[2]), 255], o);
    }
  }
  const matte: ResolvedMatte = { roi, alpha, band: new Uint8Array(alpha.length), reliable: true };
  return { before: { width, height, data: before }, draft: { width, height, data: draft }, matte, ...(spec.core ? { core } : {}) };
}

const SPECS: readonly Spec[] = [
  { name: 'clean textured fill', seed: 1, width: 200, height: 160, blob: { cx: 90, cy: 80, rx: 18, ry: 14 }, fill: 'texture' },
  { name: 'flat fill', seed: 2, width: 200, height: 160, blob: { cx: 100, cy: 70, rx: 20, ry: 16 }, fill: 'flat' },
  { name: 'ghost outline, inner core', seed: 3, width: 220, height: 170, blob: { cx: 110, cy: 85, rx: 22, ry: 15 }, fill: 'ghost', core: true },
  { name: 'tone offset at an odd roi', seed: 4, width: 240, height: 190, roi: { x: 37, y: 23, width: 171, height: 141 },
    blob: { cx: 80, cy: 70, rx: 17, ry: 21 }, fill: 'offset' },
  { name: 'halo around the fill', seed: 5, width: 200, height: 160, blob: { cx: 96, cy: 76, rx: 16, ry: 16 }, fill: 'halo' },
  { name: 'empty matte', seed: 6, width: 120, height: 100, blob: { cx: 60, cy: 50, rx: 10, ry: 10 }, fill: 'empty' },
];
/**
 * A grey cable across pale board and a dark mat with a ghost of it left in the draft: the local reads fire here
 * (contour-segment and advisory hotspots), so the hotspot list is non-empty before E is added.
 */
function cableScene(): RemovalDraftDefectInput {
  const W = 180, H = 100;
  const r = rng(11);
  const ground: Rgb[] = [];
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const n = r() - 0.5;
    ground.push(x < 90 ? [205 + 6 * n, 200 + 6 * n, 192 + 6 * n] : [48 + 6 * n, 46 + 6 * n, 44 + 6 * n]);
  }
  const onCable = (x: number, y: number) => x >= 12 && x < W - 12 && y >= 46 && y <= 53;
  const cable: Rgb = [128, 124, 120];
  const before = new Uint8Array(W * H * 4), draft = new Uint8Array(W * H * 4);
  const alpha = new Uint8Array(W * H), core = new Uint8Array(W * H);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const i = y * W + x, g = ground[i]!;
    if (x >= 10 && x < W - 10 && y >= 44 && y <= 55) alpha[i] = 255;
    if (onCable(x, y)) core[i] = 255;
    const src = onCable(x, y) ? cable : g;
    const out = onCable(x, y) ? g.map((v, c) => v + (cable[c]! - v) * 0.45) : g;
    before.set([...src.map(Math.round), 255], i * 4);
    draft.set([...out.map(Math.round), 255], i * 4);
  }
  const matte: ResolvedMatte = { roi: { x: 0, y: 0, width: W, height: H }, alpha, band: new Uint8Array(W * H), reliable: true };
  return { before: { width: W, height: H, data: before }, draft: { width: W, height: H, data: draft }, matte, core };
}

const OPTIONS: readonly RemovalDraftDefectOptions[] = [{}, { advisory: true }];

/**
 * sha256 of JSON.stringify(witness) for every scene x option, measured on main at f31fc2f3e779 before this change.
 * A witness without an E reading must reproduce these bytes exactly.
 */
const MAIN_DIGESTS: Readonly<Record<string, string>> = {
  'clean textured fill': 'c1c39bd7e732e0550ede9c7f4f1fc7246f1d75ce62aadf6a0a3b6edff145110e',
  'clean textured fill (advisory)': 'c1c39bd7e732e0550ede9c7f4f1fc7246f1d75ce62aadf6a0a3b6edff145110e',
  'flat fill': '42f2884f3e022c8c01cdd61c0014f4c5e56a57ab167c90c564bccf3c7f7f06a5',
  'flat fill (advisory)': '42f2884f3e022c8c01cdd61c0014f4c5e56a57ab167c90c564bccf3c7f7f06a5',
  'ghost outline, inner core': '7ce0f4ca6488fc2d4b73be77446cfae4c4d541c4a8691d40335ae8185f6a6f26',
  'ghost outline, inner core (advisory)': '7ce0f4ca6488fc2d4b73be77446cfae4c4d541c4a8691d40335ae8185f6a6f26',
  'tone offset at an odd roi': 'e7da6a8ca232469a2e46ea1b9eb4e4c5a7af6eb4ef1062f7a14248e00b47310b',
  'tone offset at an odd roi (advisory)': 'e7da6a8ca232469a2e46ea1b9eb4e4c5a7af6eb4ef1062f7a14248e00b47310b',
  'halo around the fill': '47c1d121618abc0690779e9a143fbc010231b03b984f58adc657f736c908312c',
  'halo around the fill (advisory)': '47c1d121618abc0690779e9a143fbc010231b03b984f58adc657f736c908312c',
  'empty matte': '4fda75336c10e7ed4ffbd2e7fc0fa27b9d1067099eb844366074870d8b8b08c2',
  'empty matte (advisory)': '4fda75336c10e7ed4ffbd2e7fc0fa27b9d1067099eb844366074870d8b8b08c2',
  'ghost cable across light and dark': 'fe12238b74ba4c2143f9f13f271ac1fccf136b9bbf8b95d108b6c05a92f56f15',
  'ghost cable across light and dark (advisory)': 'fe12238b74ba4c2143f9f13f271ac1fccf136b9bbf8b95d108b6c05a92f56f15',
};

const digest = (witness: RemovalDraftDefectWitness) => createHash('sha256').update(JSON.stringify(witness)).digest('hex');
const keyOf = (spec: Spec, options: RemovalDraftDefectOptions) => `${spec.name}${options.advisory ? ' (advisory)' : ''}`;
const CABLE: Spec = { name: 'ghost cable across light and dark', seed: 11, width: 180, height: 100,
  blob: { cx: 0, cy: 0, rx: 0, ry: 0 }, fill: 'ghost' };
const scenes = [...SPECS.map(spec => ({ spec, input: scene(spec) })), { spec: CABLE, input: cableScene() }];

/** The matte's alpha >= 128 bounding box on the input grid. */
function matteBox(matte: ResolvedMatte): PixelRect {
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let y = 0; y < matte.roi.height; y += 1) for (let x = 0; x < matte.roi.width; x += 1) {
    if (matte.alpha[y * matte.roi.width + x]! < 128) continue;
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  return { x: matte.roi.x + x0, y: matte.roi.y + y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

describe('background departure absent: the witness is byte-identical to main', () => {
  for (const { spec, input } of scenes) {
    for (const options of OPTIONS) {
      it(keyOf(spec, options), () => {
        const witness = measureRemovalDraftDefects(input, options);
        expect(digest(witness)).toBe(MAIN_DIGESTS[keyOf(spec, options)]);
        expect(witness.localHotspots?.some(spot => spot.kind === 'background-departure') ?? false).toBe(false);
      });
    }
  }

  it('the scenes exercise both clean and flagged witnesses, with and without hotspots', () => {
    const witnesses = scenes.flatMap(({ input }) => OPTIONS.map(options => measureRemovalDraftDefects(input, options)));
    expect(witnesses.filter(w => w.defect).length).toBeGreaterThanOrEqual(2);
    expect(witnesses.filter(w => !w.defect).length).toBeGreaterThanOrEqual(2);
    expect(witnesses.filter(w => (w.localHotspots?.length ?? 0) > 0).length).toBeGreaterThanOrEqual(1);
  });
});

describe('background departure present: advisory only', () => {
  const E = (score: number, threshold = 0.0727) =>
    ({ score, threshold, model: 'dinov2-small', sourceKind: 'lama', backgroundShare: 0.8 });
  let fired = 0;

  for (const { spec, input } of scenes) {
    for (const options of OPTIONS) {
      it(`${keyOf(spec, options)}: below threshold is identical, at or above adds one advisory hotspot`, () => {
        const absent = measureRemovalDraftDefects(input, options);
        expect(measureRemovalDraftDefects({ ...input, backgroundDeparture: E(0.05) }, options)).toStrictEqual(absent);
        expect(measureRemovalDraftDefects({ ...input, backgroundDeparture: E(Number.NaN) }, options)).toStrictEqual(absent);

        const present = measureRemovalDraftDefects({ ...input, backgroundDeparture: E(0.0727) }, options);
        if (spec.fill === 'empty') {
          // No matte pixels, no box to point at: nothing is added.
          expect(present).toStrictEqual(absent);
          return;
        }
        fired += 1;
        expect(present.defect).toBe(absent.defect);
        expect(present.kinds).toStrictEqual(absent.kinds);
        expect(present.scores).toStrictEqual(absent.scores);
        expect(shouldEscalateRemoval(present)).toStrictEqual(shouldEscalateRemoval(absent));
        const extra = present.localHotspots!.filter(spot => spot.kind === 'background-departure');
        expect(extra).toStrictEqual([{ kind: 'background-departure', box: matteBox(input.matte), score: 0.0727,
          threshold: 0.0727, advisory: true, model: 'dinov2-small' }]);
        // Every earlier hotspot is kept, in order, before the new one.
        expect(present.localHotspots!.slice(0, -1)).toStrictEqual(absent.localHotspots ?? []);
        expect(present.localHotspots!.at(-1)!.kind).toBe('background-departure');
        expect(Object.isFrozen(present.localHotspots)).toBe(true);
      });
    }
  }

  it('the present-E cases reached the advisory read', () => {
    expect(fired).toBe((scenes.length - 1) * OPTIONS.length);
  });
});

describe('background departure: premises refuse the read with a not-applicable note, never a hotspot', () => {
  const reading = { score: 0.4, threshold: 0.0727, model: 'dinov2-small', sourceKind: 'lama', backgroundShare: 0.8 };
  const cable = scenes.at(-1)!.input;
  const absent = measureRemovalDraftDefects(cable, { advisory: true });

  for (const sourceKind of ['paid-generative', 'gemini', 'unknown', '', 'LaMa']) {
    it(`source ${JSON.stringify(sourceKind)} is not read`, () => {
      const witness = measureRemovalDraftDefects({ ...cable, backgroundDeparture: { ...reading, sourceKind } }, { advisory: true });
      expect(witness.localHotspots).toStrictEqual(absent.localHotspots);
      expect(witness.backgroundDeparture).toMatchObject({ status: 'not-applicable', reason: 'source-kind' });
      const { backgroundDeparture: _note, ...rest } = witness;
      expect(rest).toStrictEqual(absent);
    });
  }

  for (const backgroundShare of [0.49, 0.2, 0, Number.NaN]) {
    it(`background share ${backgroundShare} is not read`, () => {
      const witness = measureRemovalDraftDefects({ ...cable, backgroundDeparture: { ...reading, backgroundShare } }, { advisory: true });
      expect(witness.localHotspots).toStrictEqual(absent.localHotspots);
      expect(witness.backgroundDeparture).toMatchObject({ status: 'not-applicable', reason: 'background-share' });
      const { backgroundDeparture: _note, ...rest } = witness;
      expect(rest).toStrictEqual(absent);
    });
  }

  it('every listed local source at a half-background crop is read', () => {
    for (const sourceKind of ['donor', 'lama', 'match-ring', 'measured', 'component-local', 'guided-patch']) {
      const witness = measureRemovalDraftDefects({ ...cable, backgroundDeparture: { ...reading, sourceKind, backgroundShare: 0.5 } });
      expect(witness.backgroundDeparture).toBeUndefined();
      expect(witness.localHotspots?.at(-1)).toMatchObject({ kind: 'background-departure', advisory: true });
    }
  });
});
