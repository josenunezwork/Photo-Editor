import { describe, expect, it } from 'vitest';
import { countSubjectProducts } from './roleProgram';
import { RECORDED_HOLD_REASON_COPY } from '@/lib/automation/recorded/recordedAutomationCopy';
import type { RecordedAutomationV1, RecordedConstraintV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { planRecordedReplayV1 } from '@/lib/automation/recorded/recordedReplay';
import { compileRecordedForReplayV1 } from '@/lib/automation/recorded/recordedReplayPlan';
import { recordedRoleAtlasFromPixelsV1, type RecordedRoleSampleV1 } from '@/lib/automation/recorded/recordedRoleAtlas';
import { buildRecordedStepContextV1 } from '@/lib/automation/recorded/recordedStepContext';
import { recordedReplayDraftPhotoV1 } from '@/lib/automation/recorded/useRecordedReplayDraft';

// Synthetic shapes only: audit repro f4-pairs-captions + edge cases for captions, edge-cut legs and mirrored pairs.
type Px = readonly [number, number, number];
class Canvas {
  readonly data: Uint8Array;
  constructor(readonly width: number, readonly height: number, bg: Px = [244, 244, 244]) {
    this.data = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) this.data.set([...bg, 255], i * 4);
  }
  rect(x0: number, y0: number, x1: number, y1: number, c: Px): this {
    const { width: w, height: h } = this;
    for (let y = Math.max(0, Math.round(y0 * h)); y < Math.min(h, Math.round(y1 * h)); y++) {
      for (let x = Math.max(0, Math.round(x0 * w)); x < Math.min(w, Math.round(x1 * w)); x++) {
        this.data.set([...c, 255], (y * w + x) * 4);
      }
    }
    return this;
  }
  ellipse(cx: number, cy: number, rx: number, ry: number, c: Px): this {
    const { width: w, height: h } = this;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = (x / w - cx) / rx, dy = (y / h - cy) / ry;
        if (dx * dx + dy * dy <= 1) this.data.set([...c, 255], (y * w + x) * 4);
      }
    }
    return this;
  }
  sample(): RecordedRoleSampleV1 { return { width: this.width, height: this.height, data: this.data }; }
}

function thumb(src: RecordedRoleSampleV1, edge = 160): RecordedRoleSampleV1 {
  const scale = Math.min(1, edge / Math.max(src.width, src.height));
  const w = Math.max(1, Math.round(src.width * scale)), h = Math.max(1, Math.round(src.height * scale));
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor((x * src.width) / w), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * src.width) / w));
      const y0 = Math.floor((y * src.height) / h), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * src.height) / h));
      const sum = [0, 0, 0, 0];
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          for (let c = 0; c < 4; c++) sum[c]! += src.data[(yy * src.width + xx) * 4 + c]!;
        }
      }
      const n = (x1 - x0) * (y1 - y0);
      for (let c = 0; c < 4; c++) out[(y * w + x) * 4 + c] = Math.round(sum[c]! / n);
    }
  }
  return { width: w, height: h, data: out };
}

type Rect = readonly [number, number, number, number];
function mask(width: number, height: number, rects: readonly Rect[]): Uint8Array {
  const out = new Uint8Array(width * height);
  for (const [x0, y0, x1, y1] of rects) {
    for (let y = Math.max(0, y0); y < Math.min(height, y1); y++) {
      out.fill(255, y * width + Math.max(0, x0), y * width + Math.min(width, x1));
    }
  }
  return out;
}

const PRODUCT: Px = [40, 70, 130];
const brighten: RecordedStepV1 = {
  id: 's1', say: 'Brighten the product', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 's1', kind: 'adjust', intent: 'Brighten', where: { role: 'subject' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
  binding: { kind: 'role', where: { role: 'subject' } }, status: 'decided',
} as unknown as RecordedStepV1;
const ONE_PRODUCT: RecordedConstraintV1 = { kind: 'hold-if', role: 'subject', count: 'more-than-one' };
const auto: RecordedAutomationV1 = {
  schema: 'recorded-automation-v1', id: 'a', name: 'T', createdAt: '2026-12-12T00:00:00.000Z',
  steer: null, constraints: [ONE_PRODUCT], steps: [brighten],
};

function replayHoldKeys(pixels: RecordedRoleSampleV1): readonly string[] {
  const atlas = recordedRoleAtlasFromPixelsV1(pixels);
  const document = {
    width: pixels.width, height: pixels.height,
    layers: [{ type: 'raster' as const, visible: true, opacity: 1, blendMode: 'normal', offset: { x: 0, y: 0 }, size: { width: pixels.width, height: pixels.height } }],
  };
  const plan = planRecordedReplayV1(compileRecordedForReplayV1(auto), {
    sourceSha256: 'e'.repeat(64), atlas, context: buildRecordedStepContextV1(document, null, atlas),
  });
  return plan.status === 'held' ? plan.holds.map((h) => `${h.stepId}:${h.reason}`) : [];
}

const S = 960;
const auditScenes = {
  pairOfEarrings: () => new Canvas(S, S).ellipse(0.3, 0.5, 0.08, 0.2, PRODUCT).ellipse(0.7, 0.5, 0.08, 0.2, PRODUCT),
  pairOfShoes: () => new Canvas(S, S).ellipse(0.3, 0.5, 0.14, 0.25, PRODUCT).ellipse(0.7, 0.5, 0.14, 0.25, PRODUCT),
  stoolLegsCutByFrame: () => new Canvas(S, S).rect(0.2, 0.5, 0.3, 1, PRODUCT).rect(0.7, 0.5, 0.8, 1, PRODUCT),
  captionBanner: () => new Canvas(S, S).rect(0.3, 0.15, 0.7, 0.55, PRODUCT).rect(0.1, 0.84, 0.9, 0.93, [30, 30, 30]),
};

describe('audit repro f4-pairs-captions (captions, edge-cut legs, mirrored pairs)', () => {
  it('captionBanner and stoolLegsCutByFrame are not held as more than one product on Try-on (thumbnail and full size)', async () => {
    for (const name of ['captionBanner', 'stoolLegsCutByFrame'] as const) {
      const full = auditScenes[name]().sample();
      for (const pixels of [thumb(full), full]) {
        const draft = await recordedReplayDraftPhotoV1(auto, { photoId: name, name, pixels });
        // One judge (rec-onejudge): the role method holds these synthetic shapes for an untrusted product outline, so
        // Try on does too; never as a count of products.
        expect(draft.steps[0]!.reason, `${name} (${pixels.width}px)`).toBe(RECORDED_HOLD_REASON_COPY['part-missing']);
        expect(replayHoldKeys(pixels), `${name} (${pixels.width}px)`).toEqual([]);
      }
    }
  });

  it('pairOfEarrings and pairOfShoes hold as part-ambiguous, never "Has more than one product"', async () => {
    for (const name of ['pairOfEarrings', 'pairOfShoes'] as const) {
      const full = auditScenes[name]().sample();
      for (const pixels of [thumb(full), full]) {
        const keys = replayHoldKeys(pixels);
        expect(keys, `${name} (${pixels.width}px)`).toContain('*:part-ambiguous');
        expect(keys, `${name} (${pixels.width}px)`).not.toContain('*:more-than-one-product');
        const draft = await recordedReplayDraftPhotoV1(auto, { photoId: name, name, pixels });
        expect(draft.steps[0]!.reason, `${name} (${pixels.width}px)`).not.toBe(RECORDED_HOLD_REASON_COPY['more-than-one-product']);
        expect(draft.steps[0]!.reason, `${name} (${pixels.width}px)`).toBe(RECORDED_HOLD_REASON_COPY['part-ambiguous']);
      }
    }
  });
});

describe('countSubjectProducts: captions, edge-cut legs and mirrored pairs', () => {
  it('drops a top or bottom caption/price banner in a separate band, while keeping two real products above a banner', () => {
    // Top banner + single product -> 1
    expect(countSubjectProducts(mask(1000, 1000, [[100, 50, 900, 140], [300, 350, 700, 800]]), 1000, 1000))
      .toEqual({ count: 1, ambiguous: false });
    // Bottom 12% banner + single product -> 1
    expect(countSubjectProducts(mask(1000, 1000, [[300, 150, 700, 550], [100, 850, 900, 970]]), 1000, 1000))
      .toEqual({ count: 1, ambiguous: false });
    // Lone horizontal bar in bottom band (e.g. a ruler) is still 1, never 0
    expect(countSubjectProducts(mask(1000, 1000, [[100, 860, 900, 940]]), 1000, 1000))
      .toEqual({ count: 1, ambiguous: false });
    // Two clearly different products + wide bottom caption banner -> still sure 2 (banner does not bridge them)
    expect(countSubjectProducts(mask(1000, 1000, [[100, 200, 420, 620], [580, 300, 820, 550], [80, 850, 920, 940]]), 1000, 1000))
      .toEqual({ count: 2, ambiguous: false });
    // A short wide product overlapping vertically with a tall product beside it (>= 25% of largest) is NOT dropped as a caption
    expect(countSubjectProducts(mask(1000, 1000, [[80, 350, 340, 920], [500, 810, 950, 920]]), 1000, 1000))
      .toEqual({ count: 2, ambiguous: false });
    // Non-square frame: banner width >= 2.5x height in real pixels
    expect(countSubjectProducts(mask(1600, 800, [[500, 120, 1100, 520], [200, 680, 1400, 750]]), 1600, 800))
      .toEqual({ count: 1, ambiguous: false });
    // Stray corner speck in the bottom band does not block dropping a bottom caption banner
    expect(countSubjectProducts(mask(1000, 1000, [[300, 150, 700, 550], [160, 850, 900, 930], [20, 860, 45, 885]]), 1000, 1000))
      .toEqual({ count: 1, ambiguous: false });
  });

  it('keeps short wide products in top or bottom margin bands when they are not centered full-span banners (review finding 1)', () => {
    // reviewOpusAttack A: tall bottle + off-center short wide product (pen/sunglasses) in bottom band
    expect(countSubjectProducts(mask(1000, 1000, [[600, 100, 800, 600], [50, 800, 450, 900]]), 1000, 1000))
      .toEqual({ count: 2, ambiguous: false });
    // reviewOpusAttack A2: jar + off-center short wide product (strap) in top band
    expect(countSubjectProducts(mask(1000, 1000, [[550, 450, 850, 900], [50, 80, 450, 180]]), 1000, 1000))
      .toEqual({ count: 2, ambiguous: false });
    // Centered but narrow short wide product (50% frame width sunglasses/pen) below a product stays held (never dropped to 1)
    expect(countSubjectProducts(mask(1000, 1000, [[300, 150, 700, 600], [250, 820, 750, 910]]), 1000, 1000))
      .toEqual({ count: 2, ambiguous: true });
    expect(countSubjectProducts(mask(1000, 1000, [[300, 80, 700, 430], [250, 820, 750, 910]]), 1000, 1000))
      .toEqual({ count: 2, ambiguous: false });
    // Wide but off-center strap/ruler tucked to one side (68% width, center 0.36) stays two
    expect(countSubjectProducts(mask(1000, 1000, [[600, 100, 850, 600], [20, 820, 700, 900]]), 1000, 1000))
      .toEqual({ count: 2, ambiguous: false });
  });

  it('joins slender agreeing-width legs cut by the same frame edge on any edge, but keeps thicker/unequal ones apart', () => {
    // Stool legs cut by bottom edge (gap 400 = 4.25 bridges)
    expect(countSubjectProducts(mask(1000, 1000, [[200, 500, 300, 1000], [700, 500, 800, 1000]]), 1000, 1000))
      .toEqual({ count: 1, ambiguous: false });
    // Slender legs cut by top edge
    expect(countSubjectProducts(mask(1000, 1000, [[200, 0, 300, 500], [700, 0, 800, 500]]), 1000, 1000))
      .toEqual({ count: 1, ambiguous: false });
    // Slender legs cut by left edge
    expect(countSubjectProducts(mask(1000, 1000, [[0, 200, 500, 300], [0, 700, 500, 800]]), 1000, 1000))
      .toEqual({ count: 1, ambiguous: false });
    // Stool legs cut by bottom edge + a third separate product -> still 2
    expect(countSubjectProducts(mask(1000, 1000, [[100, 500, 190, 1000], [450, 500, 540, 1000], [720, 200, 940, 650]]), 1000, 1000))
      .toEqual({ count: 2, ambiguous: false });
    // Slender legs too far apart (gap 600 > 5 bridges) stay separate
    expect(countSubjectProducts(mask(1000, 1000, [[50, 500, 150, 1000], [750, 500, 850, 1000]]), 1000, 1000).count)
      .toBe(2);
  });

  it('keeps visibly different slim edge-cut products separate at 3.5-5 bridges (review finding 2)', () => {
    // reviewOpusAttack B: two visibly different slim products cut by bottom edge (50x600 + 90x900, ~4.5 bridges) stay 2, not ambiguous
    expect(countSubjectProducts(mask(1000, 1000, [[300, 400, 350, 1000], [755, 100, 845, 1000]]), 1000, 1000))
      .toEqual({ count: 2, ambiguous: false });
    // Slim edge-cut products with same width but visibly different length (600 vs 900) stay 2 (ambiguous at 3.6 bridges, sure 2 at 4.4 bridges)
    expect(countSubjectProducts(mask(1000, 1000, [[300, 400, 380, 1000], [720, 100, 800, 1000]]), 1000, 1000))
      .toEqual({ count: 2, ambiguous: true });
    expect(countSubjectProducts(mask(1000, 1000, [[300, 400, 380, 1000], [790, 100, 870, 1000]]), 1000, 1000))
      .toEqual({ count: 2, ambiguous: false });
    // Slim edge-cut products with same length but visibly different width (50 vs 90) stay 2, not ambiguous
    expect(countSubjectProducts(mask(1000, 1000, [[300, 400, 350, 1000], [755, 400, 845, 1000]]), 1000, 1000))
      .toEqual({ count: 2, ambiguous: false });
  });

  it('marks freestanding mirrored pairs ambiguous while keeping clearly different, diagonal, stacked or 3-product scenes sure', () => {
    // Mirrored pair with slight vertical offset and ~0.85x area -> ambiguous
    expect(countSubjectProducts(mask(1000, 1000, [[180, 300, 380, 700], [600, 330, 780, 700]]), 1000, 1000))
      .toEqual({ count: 2, ambiguous: true });
    // Mirrored pair + backdrop dust specks in the same column -> still ambiguous (dust must not shift box/edges)
    const dustyPair = mask(1000, 1000, [[180, 300, 380, 700], [620, 300, 820, 700], [250, 0, 251, 1], [700, 999, 701, 1000]]);
    expect(countSubjectProducts(dustyPair, 1000, 1000))
      .toEqual({ count: 2, ambiguous: true });
    // Two clearly different side-by-side products (tall bottle + wide bowl of similar area) -> sure 2
    expect(countSubjectProducts(mask(1000, 1000, [[150, 250, 300, 650], [550, 350, 850, 550]]), 1000, 1000))
      .toEqual({ count: 2, ambiguous: false });
    // Two clearly different sizes side by side -> sure 2
    expect(countSubjectProducts(mask(1000, 1000, [[100, 250, 420, 750], [600, 380, 800, 620]]), 1000, 1000))
      .toEqual({ count: 2, ambiguous: false });
    // Two equal products staggered diagonally -> sure 2
    expect(countSubjectProducts(mask(1000, 1000, [[100, 100, 350, 400], [650, 600, 900, 900]]), 1000, 1000))
      .toEqual({ count: 2, ambiguous: false });
    // Three equal products side by side -> sure 3 (not a pair)
    expect(countSubjectProducts(mask(1000, 1000, [[50, 300, 250, 700], [400, 300, 600, 700], [750, 300, 950, 700]]), 1000, 1000))
      .toEqual({ count: 3, ambiguous: false });
  });
});
