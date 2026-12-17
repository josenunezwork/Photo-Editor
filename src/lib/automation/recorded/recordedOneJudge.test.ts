// One judge (rec-onejudge): Try on, the per-photo runner and the project role method decide "the product" the same
// way. Synthetic scenes only (generated shapes, no photos).
import { describe, expect, it, vi } from 'vitest';

import { prepareProjectRoleSample } from '@/lib/automation/generalImage/projectMethodSynthesis';
import { RECORDED_HOLD_REASON_COPY } from './recordedAutomationCopy';
import type { RecordedAutomationV1, RecordedConstraintV1, RecordedStepV1 } from './recordedAutomationTypes';
import { recordedBatchRouteV1, toProjectRoleMethodProgram } from './recordedBatch';
import { boxPainter } from './recordedDocumentRender.test';
import { runRecordedProjectBatchV1, type RecordedProjectRasterV1, type RecordedProjectRunRowV1 } from './recordedProjectRun';
import { compileRecordedForReplayV1 } from './recordedReplayPlan';
import * as roleAtlas from './recordedRoleAtlas';
import type { RecordedRoleSampleV1 } from './recordedRoleAtlas';
import { recordedJudgeFrameSizeV1, recordedJudgeFrameV1, recordedReplayDraftPhotoV1 } from './useRecordedReplayDraft';

type Px = readonly [number, number, number];
const BACKDROP: Px = [244, 244, 244];
const PRODUCT: Px = [40, 70, 130];
const INK: Px = [30, 30, 30];
const S = 960;

class Scene {
  readonly data: Uint8Array;
  constructor(readonly width = S, readonly height = S) {
    this.data = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) this.data.set([...BACKDROP, 255], i * 4);
  }
  rect(x0: number, y0: number, x1: number, y1: number, c: Px): this {
    const { width: w, height: h } = this;
    for (let y = Math.round(y0 * h); y < Math.round(y1 * h); y++) for (let x = Math.round(x0 * w); x < Math.round(x1 * w); x++) this.data.set([...c, 255], (y * w + x) * 4);
    return this;
  }
  ellipse(cx: number, cy: number, rx: number, ry: number, c: Px): this {
    const { width: w, height: h } = this;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const dx = (x / w - cx) / rx, dy = (y / h - cy) / ry;
      if (dx * dx + dy * dy <= 1) this.data.set([...c, 255], (y * w + x) * 4);
    }
    return this;
  }
  sample(): RecordedRoleSampleV1 { return { width: this.width, height: this.height, data: this.data }; }
}

/** Box-filter downscale to a long edge (Try on's thumbnail and working copy). */
function shrink(src: RecordedRoleSampleV1, edge: number): RecordedRoleSampleV1 {
  const scale = Math.min(1, edge / Math.max(src.width, src.height));
  const w = Math.max(1, Math.round(src.width * scale)), h = Math.max(1, Math.round(src.height * scale));
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const x0 = Math.floor((x * src.width) / w), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * src.width) / w));
    const y0 = Math.floor((y * src.height) / h), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * src.height) / h));
    const sum = [0, 0, 0, 0];
    for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) for (let c = 0; c < 4; c++) sum[c]! += src.data[(yy * src.width + xx) * 4 + c]!;
    for (let c = 0; c < 4; c++) out[(y * w + x) * 4 + c] = Math.round(sum[c]! / ((x1 - x0) * (y1 - y0)));
  }
  return { width: w, height: h, data: out };
}

const brighten = {
  id: 's1', say: 'Brighten the product', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 's1', kind: 'adjust', intent: 'Brighten', where: { role: 'subject' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
  binding: { kind: 'role', where: { role: 'subject' } }, status: 'decided',
} as unknown as RecordedStepV1;
const textUnder = {
  id: 't', say: 'Add text under the product', from: { historyIndex: 2, producer: 'operator-add-text' }, kind: 'document',
  literal: { type: 'add-text-layer', text: { content: 'SALE', fontSize: 48 } },
  binding: { kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: 0.06, size: 0.5 }, status: 'decided',
} as unknown as RecordedStepV1;
const automation = (steps: readonly RecordedStepV1[], constraints: readonly RecordedConstraintV1[] = []): RecordedAutomationV1 => ({
  schema: 'recorded-automation-v1', id: 'a', name: 'T', createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints, steps,
});
const raster = (s: RecordedRoleSampleV1) => ({ width: s.width, height: s.height, data: Uint8Array.from(s.data) });

const scenes = {
  plain: () => new Scene().rect(0.3, 0.25, 0.7, 0.75, PRODUCT),
  shadowBeside: () => new Scene().rect(0.3, 0.25, 0.6, 0.75, PRODUCT).ellipse(0.78, 0.72, 0.1, 0.03, [150, 150, 150]),
  reflectionBelow: () => new Scene().rect(0.35, 0.1, 0.65, 0.5, PRODUCT).rect(0.35, 0.62, 0.65, 0.95, [170, 180, 200]),
  whiteLabelBand: () => new Scene().rect(0.3, 0.2, 0.7, 0.8, PRODUCT).rect(0.3, 0.45, 0.7, 0.55, [244, 244, 244]),
  lidBeside: () => new Scene().rect(0.15, 0.25, 0.5, 0.75, PRODUCT).ellipse(0.75, 0.68, 0.1, 0.07, PRODUCT),
};
function captioned(): Scene {
  const c = new Scene().rect(0.3, 0.15, 0.7, 0.6, PRODUCT);
  for (let i = 0; i < 24; i++) c.rect(0.2 + i * 0.025, 0.86, 0.215 + i * 0.025, 0.89, INK);
  return c;
}
const crumb = () => new Scene().rect(0.3, 0.15, 0.7, 0.6, PRODUCT).rect(0.1, 0.94, 0.112, 0.952, [90, 90, 90]);

async function runOne(auto: RecordedAutomationV1, photo: RecordedRoleSampleV1) {
  let out = null as { row: RecordedProjectRunRowV1; raster: RecordedProjectRasterV1 | null } | null;
  await runRecordedProjectBatchV1(auto, ['p'], async () => photo, (row, r) => { out = { row, raster: r }; }, undefined, { textPainter: boxPainter() });
  return out!;
}
const at = (r: { width: number; data: ArrayLike<number> }, fx: number, fy: number) => {
  const i = (Math.round(fy * S) * r.width + Math.round(fx * S)) * 4;
  return [r.data[i], r.data[i + 1], r.data[i + 2]];
};

describe('one judge for "the product" (rec-onejudge)', () => {
  it('Try on (thumbnail, and with a working copy) and the per-photo runner hold exactly the photos the role method holds', async () => {
    const auto = automation([brighten]);
    const compiled = compileRecordedForReplayV1(auto);
    expect(recordedBatchRouteV1(compiled)).toBe('role-method');
    const program = toProjectRoleMethodProgram(compiled)!;
    const admit = vi.spyOn(roleAtlas, 'recordedAdmitSubjectV1');
    const seen: Record<string, string> = {};
    const expected: Record<string, string> = {};
    for (const [name, make] of Object.entries(scenes)) {
      const full = make().sample();
      const role = await prepareProjectRoleSample(program, { photoId: name, source: raster(full), peopleChecked: 'clear' });
      const verdict = role.raster ? 'applies' : 'held';
      const thumbOnly = await recordedReplayDraftPhotoV1(auto, { photoId: name, name, pixels: shrink(full, 160) });
      const withWorking = await recordedReplayDraftPhotoV1(auto, { photoId: name, name, pixels: shrink(full, 160), working: shrink(full, 768), photoSize: { width: S, height: S } });
      const runner = await runOne(auto, full);
      seen[name] = [thumbOnly.steps[0]!.ok, withWorking.steps[0]!.ok, runner.row.holds.length === 0].map((ok) => (ok ? 'applies' : 'held')).join(' ');
      expected[name] = [verdict, verdict, verdict].join(' ');
    }
    expect(seen).toEqual(expected);
    // The role method holds the four doubtful scenes and runs the plain one; all three recorded paths follow it.
    expect(Object.values(expected)).toEqual(['applies applies applies', ...Array(4).fill('held held held')]);
    // The admission ran once per photo on each recorded path; the working copy is the frame it judged.
    expect(admit).toHaveBeenCalledTimes(3 * Object.keys(scenes).length);
    expect(admit.mock.calls.some(([sample]) => sample.width === 768)).toBe(true);
    admit.mockRestore();
  });

  it('a held product reads as the role method reads it: "Couldn\'t find the product"', async () => {
    const tried = await recordedReplayDraftPhotoV1(automation([brighten]), { photoId: 'p', name: 'p', pixels: shrink(scenes.shadowBeside().sample(), 160) });
    expect(tried.steps[0]).toMatchObject({ ok: false, reason: RECORDED_HOLD_REASON_COPY['part-missing'] });
  });

  it('"Brighten the product" leaves a caption under the product alone in the per-photo runner, as the role method does', async () => {
    const photo = captioned().sample();
    const auto = automation([brighten]);
    const role = await prepareProjectRoleSample(toProjectRoleMethodProgram(compileRecordedForReplayV1(auto))!, { photoId: 'p', source: raster(photo), peopleChecked: 'clear' });
    const runner = await runOne(auto, photo);
    expect(role.raster).not.toBeNull();
    expect(runner.raster).not.toBeNull();
    const glyph = [0.2075, 0.875] as const;
    expect(at(role.raster!, ...glyph)).toEqual([...INK]);
    expect(at(runner.raster!, ...glyph)).toEqual([...INK]);
    // The product itself is still brightened.
    expect(at(runner.raster!, 0.5, 0.4)).not.toEqual([...PRODUCT]);
  });

  it('a caption or a 12 px crumb below the product does not hold "text under the product"', async () => {
    const auto = automation([textUnder]);
    const holds = async (scene: Scene) => (await runOne(auto, scene.sample())).row.holds.map((h) => RECORDED_HOLD_REASON_COPY[h.reason]);
    expect({ plain: await holds(new Scene().rect(0.3, 0.15, 0.7, 0.6, PRODUCT)), captioned: await holds(captioned()), crumb: await holds(crumb()) })
      .toEqual({ plain: [], captioned: [], crumb: [] });
  });

  it('the product mask of a plain photo is the flood mask itself; a caption and a crumb are cut from it', () => {
    const subjectOf = (scene: Scene) => roleAtlas.recordedRoleAtlasFromPixelsV1(scene.sample()).getMask({ part: 'subject' }, 'working')!;
    const backdropOf = (scene: Scene) => roleAtlas.recordedRoleAtlasFromPixelsV1(scene.sample()).getMask({ part: 'backdrop' }, 'working')!;
    const alpha = new Uint8Array(S * S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if (x >= 0.3 * S && x < 0.7 * S && y >= 0.25 * S && y < 0.75 * S) alpha[y * S + x] = 255;
    expect(roleAtlas.recordedDominantSubjectV1(alpha, S, S)).toBe(alpha);
    const plain = subjectOf(scenes.plain());
    expect(Array.from(backdropOf(scenes.plain()), (v) => 255 - v)).toEqual(Array.from(plain));
    for (const scene of [captioned(), crumb()]) {
      const subject = subjectOf(scene);
      const backdrop = backdropOf(scene);
      const cut = subject.reduce((n, v, i) => n + (v === 0 && backdrop[i] === 0 ? 1 : 0), 0);
      expect(cut).toBeGreaterThan(0); // caption glyphs / crumb: neither product nor backdrop
      expect(subject[Math.round(0.4 * S) * S + Math.round(0.5 * S)]).toBe(255);
    }
  });

  it('a pair of equal products keeps both', () => {
    const pair = new Scene().rect(0.1, 0.3, 0.4, 0.7, PRODUCT).rect(0.6, 0.3, 0.9, 0.7, PRODUCT).sample();
    const subject = roleAtlas.recordedRoleAtlasFromPixelsV1(pair).getMask({ part: 'subject' }, 'working')!;
    expect(subject[Math.round(0.5 * S) * S + Math.round(0.25 * S)]).toBe(255);
    expect(subject[Math.round(0.5 * S) * S + Math.round(0.75 * S)]).toBe(255);
  });

  it('Try on runs the people check on the working-size copy when it has one', async () => {
    const full = scenes.plain().sample();
    const checked: number[] = [];
    const checkPeople = async (pixels: RecordedRoleSampleV1) => { checked.push(pixels.width); return 'none' as const; };
    const auto = automation([brighten], [{ kind: 'hold-if', role: 'person', present: true }]);
    await recordedReplayDraftPhotoV1(auto, { photoId: 'p', name: 'p', pixels: shrink(full, 160), working: shrink(full, 768) }, {}, checkPeople);
    await recordedReplayDraftPhotoV1(auto, { photoId: 'q', name: 'q', pixels: shrink(full, 160) }, {}, checkPeople);
    expect(checked).toEqual([768, 160]);
  });
});

// Review round 1 (agy-neon F1-F4): every path agrees with the role method on these shapes too.
function paint(w: number, h: number, colour: (x: number, y: number) => Px): RecordedRoleSampleV1 {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([...colour(x, y), 255], (y * w + x) * 4);
  return { width: w, height: h, data };
}
async function verdictsOf(auto: RecordedAutomationV1, full: RecordedRoleSampleV1) {
  const program = toProjectRoleMethodProgram(compileRecordedForReplayV1(auto))!;
  const role = await prepareProjectRoleSample(program, { photoId: 'p', source: raster(full), peopleChecked: 'clear' });
  const tryThumb = await recordedReplayDraftPhotoV1(auto, { photoId: 'p', name: 'p', pixels: shrink(full, 160) });
  const tryWork = await recordedReplayDraftPhotoV1(auto, { photoId: 'p', name: 'p', pixels: shrink(full, 160), working: shrink(full, 768),
    photoSize: { width: full.width, height: full.height } });
  const runner = await runOne(auto, full);
  return { role: role.raster ? 'applies' : 'held', tryThumb: tryThumb.steps[0]!.ok ? 'applies' : 'held',
    tryWork: tryWork.steps[0]!.ok ? 'applies' : 'held', runner: runner.row.holds.length === 0 ? 'applies' : 'held' };
}
const ONE_PRODUCT: RecordedConstraintV1 = { kind: 'hold-if', role: 'subject', count: 'more-than-one' };

describe('one judge: review round 1', () => {
  it('F1: sparse single-pixel dust never outweighs a small product', async () => {
    const W = 1000;
    let seed = 11;
    const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    const full = paint(W, W, (x, y) => {
      if (x >= 150 && x < 350 && y >= 400 && y < 600) return [60, 60, 60];
      if (x >= 700 && rand() < 0.03) return [150, 150, 150];
      return [246, 246, 246];
    });
    const subject = roleAtlas.recordedRoleAtlasFromPixelsV1(full).getMask({ part: 'subject' }, 'working')!;
    expect({ productCenter: subject[500 * W + 250], verdicts: await verdictsOf(automation([brighten]), full) }).toEqual({
      productCenter: 255, verdicts: { role: 'applies', tryThumb: 'applies', tryWork: 'applies', runner: 'applies' },
    });
  });

  it('F2: two products without a hold-if are judged too, and held as the role method holds them', async () => {
    const pair = paint(S, S, (x, y) => ((x >= 0.1 * S && x < 0.4 * S) || (x >= 0.6 * S && x < 0.9 * S)) && y >= 0.3 * S && y < 0.7 * S ? PRODUCT : BACKDROP);
    expect(await verdictsOf(automation([brighten]), pair)).toEqual({ role: 'held', tryThumb: 'held', tryWork: 'held', runner: 'held' });
  });

  it('F3: a working copy with no light backdrop does not admit the thumbnail\'s product', async () => {
    const scene = paint(S, S, (x, y) => {
      if (x >= 0.3 * S && x < 0.6 * S && y >= 0.25 * S && y < 0.75 * S) return PRODUCT;
      const dx = (x / S - 0.78) / 0.1, dy = (y / S - 0.72) / 0.03;
      if (dx * dx + dy * dy <= 1) return [150, 150, 150];
      const v = ((x + y) & 1) === 0 ? 230 : 250;
      return [v, v, v];
    });
    expect(await verdictsOf(automation([brighten]), scene)).toEqual({ role: 'held', tryThumb: 'held', tryWork: 'held', runner: 'held' });
  });

  it('F4: a thin second product seen only on the working copy still holds under "Only photos with one product"', async () => {
    const boxAndWire = paint(S, S, (x, y) => {
      if (x >= 80 && x < 360 && y >= 240 && y < 720) return PRODUCT;
      if (x >= 560 && x < 900 && y >= 200 && y < 760 && ((x - 560) % 24 === 0 || y === 759)) return [30, 30, 30];
      return BACKDROP;
    });
    expect(await verdictsOf(automation([brighten], [ONE_PRODUCT]), boxAndWire)).toEqual({ role: 'held', tryThumb: 'held', tryWork: 'held', runner: 'held' });
  });
});

// Review round 2 (agy-neon R2-F1..F3).
const brightenBackdrop = {
  id: 's1', say: 'Brighten the background', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 's1', kind: 'adjust', intent: 'Brighten', where: { role: 'backdrop' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
  binding: { kind: 'role', where: { role: 'backdrop' } }, status: 'decided',
} as unknown as RecordedStepV1;

describe('one judge: review round 2', () => {
  it('R2-F1: dust spread over the whole backdrop is not the product, even where it touches it', async () => {
    const W = 1000;
    let seed = 11;
    const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    const full = paint(W, W, (x, y) => {
      if (x >= 150 && x < 350 && y >= 400 && y < 600) return [60, 60, 60];
      if (rand() < 0.015) return [150, 150, 150];
      return [246, 246, 246];
    });
    const subject = roleAtlas.recordedRoleAtlasFromPixelsV1(full).getMask({ part: 'subject' }, 'working')!;
    let dustOnRight = 0;
    for (let y = 0; y < W; y++) for (let x = 700; x < W; x++) if (subject[y * W + x]! > 127) dustOnRight++;
    expect({ productCenter: subject[500 * W + 250], dustOnRight, verdicts: await verdictsOf(automation([brighten]), full) }).toEqual({
      productCenter: 255, dustOnRight: 0, verdicts: { role: 'applies', tryThumb: 'applies', tryWork: 'applies', runner: 'applies' },
    });
  });

  it('R2-F2: a wide bottom-band product is never dropped as a caption in favour of a crumb', async () => {
    const ruler = paint(S, S, (x, y) => {
      if (x >= 100 && x < 860 && y >= 830 && y < 910) return PRODUCT;
      if (x >= 450 && x < 466 && y >= 200 && y < 216) return [80, 80, 80];
      return BACKDROP;
    });
    const subject = roleAtlas.recordedRoleAtlasFromPixelsV1(ruler).getMask({ part: 'subject' }, 'working')!;
    expect({ rulerCenter: subject[870 * S + 480], crumbCenter: subject[208 * S + 458], verdicts: await verdictsOf(automation([brighten]), ruler) }).toEqual({
      rulerCenter: 255, crumbCenter: 0, verdicts: { role: 'applies', tryThumb: 'applies', tryWork: 'applies', runner: 'applies' },
    });
  });

  it('R2-F3: under "Only photos with one product", products are counted on the working copy too', async () => {
    const boxAndWire = paint(S, S, (x, y) => {
      if (x >= 80 && x < 360 && y >= 240 && y < 720) return PRODUCT;
      if (x >= 560 && x < 900 && y >= 200 && y < 760 && ((x - 560) % 24 === 0 || y === 759)) return [30, 30, 30];
      return BACKDROP;
    });
    const { role, tryWork, runner } = await verdictsOf(automation([brightenBackdrop], [ONE_PRODUCT]), boxAndWire);
    expect({ role, tryWork, runner }).toEqual({ role: 'held', tryWork: 'held', runner: 'held' });
    const tried = await recordedReplayDraftPhotoV1(automation([brighten], [ONE_PRODUCT]), { photoId: 'p', name: 'p',
      pixels: shrink(boxAndWire, 160), working: shrink(boxAndWire, 768) });
    expect(tried.steps[0]!.reason).not.toBe(RECORDED_HOLD_REASON_COPY['part-missing']);
  });
});

// Review round 3 (Opus N6): a thin cable joining one product's parts fades on the thumbnail; Try on with its working
// copy counts on the working copy, as the run counts on the photo.
describe('one judge: review round 3', () => {
  for (const [shade, thick] of [[150, 1], [170, 1], [120, 1], [150, 2], [190, 2], [100, 1]] as const) {
    it(`N6: two boxes joined by a thin cable (shade ${String(shade)}, ${String(thick)} px)`, async () => {
      const W = 1000;
      const full = paint(W, W, (x, y) => (((x >= 100 && x < 300) || (x >= 700 && x < 900)) && y >= 400 && y < 600 ? PRODUCT
        : x >= 300 && x < 700 && y >= 500 && y < 500 + thick ? [shade, shade, shade] : BACKDROP));
      for (const auto of [automation([brighten], [ONE_PRODUCT]), automation([brighten])]) {
        const { role, tryWork, runner } = await verdictsOf(auto, full);
        expect({ tryWork, runner }).toEqual({ tryWork: role, runner: role });
      }
    });
  }
});

// Review round 4 (Opus N7): Try on judges on the run's own analysis frame, not a fixed 768 px copy.
describe('one judge: review round 4', () => {
  it('N7: a thin wire-frame product admitted on the photo is admitted by Try on too', async () => {
    const W = 1000;
    const full = paint(W, W, (x, y) => (x >= 300 && x < 700 && y >= 300 && y < 700 && ((x - 300) % 40 === 0 || (y - 300) % 40 === 0) ? [170, 170, 170] : BACKDROP));
    const auto = automation([brighten]);
    const program = toProjectRoleMethodProgram(compileRecordedForReplayV1(auto))!;
    const role = await prepareProjectRoleSample(program, { photoId: 'p', source: raster(full), peopleChecked: 'clear' });
    const tried = await recordedReplayDraftPhotoV1(auto, { photoId: 'p', name: 'p', pixels: shrink(full, 160), working: shrink(full, 768),
      judge: full, photoSize: { width: W, height: W } });
    const runner = await runOne(auto, full);
    expect({ role: role.raster ? 'applies' : 'held', tryOn: tried.steps[0]!.ok ? 'applies' : 'held', runner: runner.row.holds.length === 0 ? 'applies' : 'held' })
      .toEqual({ role: 'applies', tryOn: 'applies', runner: 'applies' });
  });
});

describe('recordedJudgeFrameSizeV1: the run\'s own analysis frame', () => {
  it('keeps the photo\'s size up to the pixel limit and goes to a 1024 px long edge above it', () => {
    expect(recordedJudgeFrameSizeV1(1000, 1000)).toEqual({ width: 1000, height: 1000 });
    expect(recordedJudgeFrameSizeV1(2048, 2048)).toEqual({ width: 2048, height: 2048 });
    expect(recordedJudgeFrameSizeV1(4000, 3000)).toEqual({ width: 1024, height: 768 });
  });

  it('the runner judges a photo up to the limit on the photo itself (same object: outputs unchanged)', () => {
    const photo = scenes.plain().sample();
    expect(recordedJudgeFrameV1(photo)).toBe(photo);
    const huge = paint(2600, 2600, () => BACKDROP);
    expect(recordedJudgeFrameV1(huge)).toMatchObject({ width: 1024, height: 1024 });
  });
});

// Review round 5 (Opus N8): above maxPixels Try on and the per-photo runner decide on the same 1024 px judge frame.
describe('one judge: review round 5 (photos above the pixel limit)', () => {
  const W = 2600, k = W / 1000;
  const big = {
    cablePair: () => paint(W, W, (x, y) => (((x >= 100 * k && x < 300 * k) || (x >= 700 * k && x < 900 * k)) && y >= 400 * k && y < 600 * k ? PRODUCT
      : x >= 300 * k && x < 700 * k && y === Math.round(500 * k) ? [150, 150, 150] : BACKDROP)),
    plain: () => paint(W, W, (x, y) => (x >= 0.3 * W && x < 0.7 * W && y >= 0.25 * W && y < 0.75 * W ? PRODUCT : BACKDROP)),
    shadowBeside: () => paint(W, W, (x, y) => {
      if (x >= 0.3 * W && x < 0.6 * W && y >= 0.25 * W && y < 0.75 * W) return PRODUCT;
      const dx = (x / W - 0.78) / 0.1, dy = (y / W - 0.72) / 0.03;
      return dx * dx + dy * dy <= 1 ? [150, 150, 150] : BACKDROP;
    }),
    pair: () => paint(W, W, (x, y) => ((x >= 0.1 * W && x < 0.4 * W) || (x >= 0.6 * W && x < 0.9 * W)) && y >= 0.3 * W && y < 0.7 * W ? PRODUCT : BACKDROP),
  };
  const tryOn = async (auto: RecordedAutomationV1, full: RecordedRoleSampleV1) => (await recordedReplayDraftPhotoV1(auto, { photoId: 'p', name: 'p',
    pixels: shrink(full, 160), working: shrink(full, 768), judge: shrink(full, 1024), photoSize: { width: full.width, height: full.height } })).steps[0]!.ok;

  it('N8: a 1 px cable lost at 1024 px gives Try on and the runner the same verdict', async () => {
    const full = big.cablePair();
    const auto = automation([brighten], [ONE_PRODUCT]);
    const runner = await runOne(auto, full);
    expect(runner.row.holds.length === 0).toBe(await tryOn(auto, full));
  });

  it('Try on, the runner and the role method hold the same big photos', async () => {
    const auto = automation([brighten], [ONE_PRODUCT]);
    const program = toProjectRoleMethodProgram(compileRecordedForReplayV1(auto))!;
    const seen: Record<string, string> = {};
    for (const name of ['plain', 'shadowBeside', 'pair'] as const) {
      const full = big[name]();
      const role = await prepareProjectRoleSample(program, { photoId: name, source: raster(full), peopleChecked: 'clear' });
      const runner = await runOne(auto, full);
      seen[name] = [role.raster ? 'ready' : 'held', (await tryOn(auto, full)) ? 'ready' : 'held', runner.row.holds.length === 0 ? 'ready' : 'held'].join(' ');
    }
    expect(seen).toEqual({ plain: 'ready ready ready', shadowBeside: 'held held held', pair: 'held held held' });
  });

  it('a big photo is judged at 1024 but drawn at full size: the product is brightened where it is on the photo', async () => {
    const full = big.plain();
    const runner = await runOne(automation([brighten]), full);
    expect(runner.raster).toMatchObject({ width: W, height: W });
    const px = (fx: number, fy: number) => { const i = (Math.round(fy * W) * W + Math.round(fx * W)) * 4; return [...runner.raster!.data.slice(i, i + 3)]; };
    expect(px(0.31, 0.26)).not.toEqual([...PRODUCT]); // just inside the product's corner: brightened
    expect(px(0.29, 0.24)).toEqual([...BACKDROP]); // just outside: untouched
  });
});

// Review round 6 (orchestrator): the role method also counts products on the judge frame for recorded automations.
describe('one judge: review round 6 (one count frame for all three)', () => {
  const threeWay = async (auto: RecordedAutomationV1, full: RecordedRoleSampleV1) => {
    const program = toProjectRoleMethodProgram(compileRecordedForReplayV1(auto))!;
    const role = await prepareProjectRoleSample(program, { photoId: 'p', source: raster(full), peopleChecked: 'clear' });
    const judged = full.width * full.height > 4_194_304 ? shrink(full, 1024) : full;
    const tried = await recordedReplayDraftPhotoV1(auto, { photoId: 'p', name: 'p', pixels: shrink(full, 160), working: shrink(full, 768),
      judge: judged, photoSize: { width: full.width, height: full.height } });
    const runner = await runOne(auto, full);
    return [role.raster ? 'ready' : 'held', tried.steps[0]!.ok ? 'ready' : 'held', runner.row.holds.length === 0 ? 'ready' : 'held'].join(' ');
  };
  const cable = (W: number) => {
    const k = W / 1000;
    return paint(W, W, (x, y) => (((x >= 100 * k && x < 300 * k) || (x >= 700 * k && x < 900 * k)) && y >= 400 * k && y < 600 * k ? PRODUCT
      : x >= 300 * k && x < 700 * k && y === Math.round(500 * k) ? [150, 150, 150] : BACKDROP));
  };
  const box = (W: number, two: boolean) => paint(W, W, (x, y) => (y >= 0.3 * W && y < 0.7 * W
    && ((x >= 0.1 * W && x < 0.4 * W) || (two && x >= 0.6 * W && x < 0.9 * W)) ? PRODUCT : BACKDROP));

  it('N8: the 2600 px cable pair under "Only photos with one product" gets one verdict on all three paths', async () => {
    const verdict = await threeWay(automation([brighten], [ONE_PRODUCT]), cable(2600));
    expect(new Set(verdict.split(' ')).size, verdict).toBe(1);
  });

  it('Try on, the runner and the role method agree above and below the pixel limit', async () => {
    const auto = automation([brighten], [ONE_PRODUCT]);
    const seen: Record<string, string> = {};
    for (const W of [1000, 2600]) {
      seen[`cable ${String(W)}`] = await threeWay(auto, cable(W));
      seen[`one ${String(W)}`] = await threeWay(auto, box(W, false));
      seen[`two ${String(W)}`] = await threeWay(auto, box(W, true));
    }
    for (const [name, verdict] of Object.entries(seen)) expect(new Set(verdict.split(' ')).size, `${name}: ${verdict}`).toBe(1);
    expect(seen['one 1000']).toBe('ready ready ready');
    expect(seen['two 2600']).toBe('held held held');
  });
});
