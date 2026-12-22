import { describe, expect, it } from 'vitest';
import { admitPaidOutline, PAID_OUTLINE_ADMISSION, type OutlineMapping, type PaidOutlineRaster } from './paidOutlineMatte';
import { paidOutlineEligible } from './paidOutlineEligibility';

// Synthetic only: a striped ellipse "product" with a soft contact shadow on a light sweep, its truth matte by
// supersampling, and replies built from it the way a provider cutout can go wrong.
const W = 480, H = 320, DIGEST = 'a'.repeat(64);
const CX = 240, CY = 170, RX = 110, RY = 80;

function insideEllipse(x: number, y: number, cx = CX, cy = CY, rx = RX, ry = RY) {
  return ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
}

function coverage(x: number, y: number, inside: (x: number, y: number) => boolean) {
  let hits = 0;
  for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) if (inside(x + (sx + 0.5) / 4, y + (sy + 0.5) / 4)) hits++;
  return hits / 16;
}

function productColour(x: number, y: number, flat: boolean): [number, number, number] {
  if (flat) return [150, 60, 40];
  const stripe = Math.sin(x * 0.55 + y * 0.31) * 45 + Math.sin(y * 0.23 - x * 0.11) * 20;
  return [150 + stripe, 70 + stripe * 0.6, 40 + stripe * 0.3].map(v => Math.max(0, Math.min(255, Math.round(v)))) as [number, number, number];
}

function scene(options: { flat?: boolean; width?: number; height?: number } = {}) {
  const w = options.width ?? W, h = options.height ?? H, k = w / W;
  const inside = (x: number, y: number) => insideEllipse(x, y, CX * k, CY * k, RX * k, RY * k);
  const rgba = new Uint8Array(w * h * 4), truth = new Uint8Array(w * h);
  let seed = 7;
  const noise = () => { seed = (seed * 1103515245 + 12345) >>> 0; return ((seed >>> 16) & 7) - 3.5; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    const a = coverage(x, y, inside);
    truth[i] = Math.round(a * 255);
    const sweep = 182 + 18 * (y / h);
    // A soft shadow under the product is backdrop, never product.
    const shadow = Math.max(0, 1 - Math.hypot((x - CX * k) / (RX * k * 1.1), (y - (CY + RY * 0.95) * k) / (14 * k))) * 50;
    const bg = sweep - shadow + noise();
    const [pr, pg, pb] = productColour(x / k, y / k, !!options.flat);
    rgba[i * 4] = Math.round(pr * a + bg * (1 - a));
    rgba[i * 4 + 1] = Math.round(pg * a + bg * (1 - a));
    rgba[i * 4 + 2] = Math.round(pb * a + bg * (1 - a));
    rgba[i * 4 + 3] = 255;
  }
  return { source: { width: w, height: h, rgba } as PaidOutlineRaster, truth };
}

const identity = (w = W, h = H): OutlineMapping => ({ sourceWidth: w, sourceHeight: h, canvasWidth: w, canvasHeight: h, mode: 'resize', content: { x: 0, y: 0, width: w, height: h } });

/** A reply: carrier RGB (or `rgb`) under `alpha`, with the trace alpha models leave on the backdrop. */
function reply(carrier: PaidOutlineRaster, alpha: Uint8Array, rgb?: (x: number, y: number, i: number) => [number, number, number], trace = true): PaidOutlineRaster {
  const out = new Uint8Array(carrier.rgba.length);
  for (let i = 0; i < alpha.length; i++) {
    const x = i % carrier.width, y = Math.floor(i / carrier.width);
    const [r, g, b] = rgb ? rgb(x, y, i) : [carrier.rgba[i * 4]!, carrier.rgba[i * 4 + 1]!, carrier.rgba[i * 4 + 2]!];
    out[i * 4] = r; out[i * 4 + 1] = g; out[i * 4 + 2] = b;
    out[i * 4 + 3] = alpha[i]! || (trace && (x * 7 + y * 13) % 29 === 0 ? 1 + ((x + y) % 14) : 0);
  }
  return { width: carrier.width, height: carrier.height, rgba: out };
}

/** Moves a whole reply (RGB and alpha) by (dx, dy), as a model that redrew the photo off-place would. */
function shifted(r: PaidOutlineRaster, dx: number, dy: number): PaidOutlineRaster {
  const out = new Uint8Array(r.rgba.length);
  for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) {
    const sx = Math.max(0, Math.min(r.width - 1, x - dx)), sy = Math.max(0, Math.min(r.height - 1, y - dy));
    out.set(r.rgba.subarray((sy * r.width + sx) * 4, (sy * r.width + sx) * 4 + 4), (y * r.width + x) * 4);
  }
  return { ...r, rgba: out };
}

function moveAlpha(alpha: Uint8Array, w: number, h: number, dx: number, dy: number): Uint8Array {
  const out = new Uint8Array(alpha.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sx = x - dx, sy = y - dy;
    if (sx >= 0 && sy >= 0 && sx < w && sy < h) out[y * w + x] = alpha[sy * w + sx]!;
  }
  return out;
}

function iou(a: Uint8Array, b: Uint8Array) {
  let inter = 0, union = 0;
  for (let i = 0; i < a.length; i++) { const p = a[i]! >= 128, q = b[i]! >= 128; if (p && q) inter++; if (p || q) union++; }
  return union ? inter / union : 0;
}

function admit(source: PaidOutlineRaster, r: PaidOutlineRaster, mapping = identity(source.width, source.height), carrier = source) {
  return admitPaidOutline({ source, carrier, reply: r, mapping, sourcePixelDigest: DIGEST });
}

const reason = (result: ReturnType<typeof admitPaidOutline>) => (result.status === 'refused' ? result.reason : 'admitted');
const refusedMeasures = (result: ReturnType<typeof admitPaidOutline>): Readonly<Record<string, number>> => (result.status === 'refused' ? result.measures : {});

describe('admitPaidOutline', () => {
  const { source, truth } = scene();

  it('admits a correct cutout: alpha only, trace cleared, on the source grid', () => {
    const result = admit(source, reply(source, truth));
    expect(reason(result)).toBe('admitted');
    if (result.status !== 'admitted') return;
    expect(result.alpha.length).toBe(W * H);
    expect(iou(result.alpha, truth)).toBeGreaterThanOrEqual(0.98);
    expect(result.measures.traceClamped).toBeGreaterThan(0);
    expect(result.measures.shiftPx).toBe(0);
    expect(result.confidence).toBeGreaterThanOrEqual(0.95);
    expect(result.sourcePixelDigest).toBe(DIGEST);
    // The contact shadow is backdrop and no trace alpha survives anywhere off the product.
    let offProduct = 0;
    for (let i = 0; i < truth.length; i++) if (!truth[i] && result.alpha[i]) offProduct++;
    expect(offProduct).toBe(0);
  });

  it('refuses a reply that is not at the requested canvas', () => {
    const small = scene({ width: W - 16, height: H });
    expect(reason(admit(source, reply(small.source, small.truth)))).toBe('reply-size');
  });

  it('refuses an opaque reply (no transparent background)', () => {
    expect(reason(admit(source, reply(source, new Uint8Array(W * H).fill(255), undefined, false)))).toBe('reply-not-rgba');
  });

  it('refuses an empty reply and one whose alpha is all trace', () => {
    expect(reason(admit(source, reply(source, new Uint8Array(W * H), undefined, false)))).toBe('empty');
    const faint = Uint8Array.from({ length: W * H }, (_, i) => 1 + (i % 15));
    expect(reason(admit(source, reply(source, faint, undefined, false)))).toBe('empty');
  });

  it('refuses a frame-filling reply', () => {
    const most = Uint8Array.from({ length: W * H }, (_, i) => (i % W < W - 30 ? 255 : 0));
    expect(reason(admit(source, reply(source, most)))).toBe('frame-filling');
  });

  it('refuses a reply moved 3 px', () => {
    const result = admit(source, shifted(reply(source, truth), 3, 0));
    expect(reason(result)).toBe('registration-shift');
    expect(refusedMeasures(result).dx).toBe(3);
  });

  it('applies a 1 px move to the alpha as a pure translation', () => {
    const result = admit(source, shifted(reply(source, truth), 0, 1));
    expect(reason(result)).toBe('admitted');
    if (result.status !== 'admitted') return;
    expect(result.measures.shiftPx).toBe(1);
    // Moved back: unmoved it would score about 0.985.
    expect(iou(result.alpha, truth)).toBeGreaterThanOrEqual(0.995);
  });

  const zoom = (factor: number) => {
    const r = reply(source, truth);
    const zoomed = new Uint8Array(r.rgba.length);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const sx = Math.round(W / 2 + (x - W / 2) / factor), sy = Math.round(H / 2 + (y - H / 2) / factor);
      zoomed.set(r.rgba.subarray((sy * W + sx) * 4, (sy * W + sx) * 4 + 4), (y * W + x) * 4);
    }
    return admit(source, { ...r, rgba: zoomed });
  };

  it('refuses a 5% zoom', () => {
    expect(reason(zoom(1.05))).toBe('registration-shift');
  });

  it('refuses a part redrawn off-place inside an unchanged outline (one tile disagrees)', () => {
    // The outline and most of the product are exact; the upper-left of the product is the photo moved 3 px.
    const r = reply(source, truth, (x, y, i) => {
      const inPart = x >= 140 && x < 205 && y >= 100 && y < 145 && truth[i]! === 255;
      const j = inPart ? y * W + x - 3 : i;
      return [source.rgba[j * 4]!, source.rgba[j * 4 + 1]!, source.rgba[j * 4 + 2]!];
    });
    const result = admit(source, r);
    expect(reason(result)).toBe('registration-shift');
    expect(refusedMeasures(result).warpTiles).toBeGreaterThan(0);
  });

  it('refuses an outline moved 2 px off an in-place, plain product (the contour finds the edge)', () => {
    const plain = scene({ flat: true });
    const result = admit(plain.source, reply(plain.source, moveAlpha(plain.truth, W, H, 2, 0)));
    expect(reason(result)).toBe('registration-shift');
    expect(refusedMeasures(result).contourDx).toBe(2);
  });

  it('admits a reply whose only difference is a removed colour cast, and still refuses a re-textured one', () => {
    const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
    // The cast taken out: one offset and gain per channel, as the live candle replies came back.
    const neutral = reply(source, truth, (_x, _y, i) => [clamp(source.rgba[i * 4]! * 0.97 + 42), clamp(source.rgba[i * 4 + 1]! + 17), clamp(source.rgba[i * 4 + 2]! * 1.1 - 30)]);
    const result = admit(source, neutral);
    expect(result.status).toBe('admitted');
    // The same cast over different stripes is another drawing of the product, not this photo.
    const redrawn = reply(source, truth, (x, y, i) => {
      const stripe = Math.sin(x * 0.21 - y * 0.47) * 45;
      return truth[i]! >= 128 ? [clamp(190 + stripe), clamp(90 + stripe * 0.6), clamp(20 + stripe * 0.3)] : [source.rgba[i * 4]!, source.rgba[i * 4 + 1]!, source.rgba[i * 4 + 2]!];
    });
    expect(reason(admit(source, redrawn))).toBe('photo-mismatch');
  });

  it('refuses a repainted product', () => {
    const repainted = reply(source, truth, (x, y, i) => (truth[i]! >= 128 ? [60, 90, 170] : [source.rgba[i * 4]!, source.rgba[i * 4 + 1]!, source.rgba[i * 4 + 2]!]));
    expect(reason(admit(source, repainted))).toBe('photo-mismatch');
  });

  it('refuses a see-through product', () => {
    const glass = Uint8Array.from(truth, (a, i) => {
      const x = i % W, y = Math.floor(i / W);
      return insideEllipse(x, y, CX, CY, RX - 4, RY - 4) ? 100 : a;
    });
    const result = admit(source, reply(source, glass));
    expect(reason(result)).toBe('translucent-product');
  });

  it('admits a soft fringe on an opaque body (fur, fluff), keeping the fringe', () => {
    const fringe = Uint8Array.from({ length: W * H }, (_, i) => {
      const x = i % W, y = Math.floor(i / W);
      const d = Math.hypot((x - CX) / RX, (y - CY) / RY);
      return d <= 0.95 ? 255 : d >= 1.05 ? 0 : Math.round(255 * (1.05 - d) / 0.1);
    });
    const result = admit(source, reply(source, fringe));
    expect(reason(result)).toBe('admitted');
    if (result.status !== 'admitted') return;
    let partial = 0;
    for (const a of result.alpha) if (a > 20 && a < 200) partial++;
    expect(partial).toBeGreaterThan(500);
  });

  it('refuses two objects', () => {
    const two = Uint8Array.from(truth, (a, i) => {
      const x = i % W, y = Math.floor(i / W);
      return x >= 20 && x < 90 && y >= 20 && y < 90 ? 255 : a;
    });
    expect(reason(admit(source, reply(source, two)))).toBe('split-subject');
  });

  it('drops a detached speck and keeps the product', () => {
    const speck = Uint8Array.from(truth, (a, i) => {
      const x = i % W, y = Math.floor(i / W);
      return x >= 20 && x < 26 && y >= 20 && y < 26 ? 255 : a;
    });
    const result = admit(source, reply(source, speck));
    expect(reason(result)).toBe('admitted');
    if (result.status === 'admitted') expect(result.alpha[22 * W + 22]).toBe(0);
  });

  it('refuses an outline that misses the photo edges', () => {
    const grown = Uint8Array.from({ length: W * H }, (_, i) => (insideEllipse(i % W, Math.floor(i / W), CX, CY, RX + 9, RY + 9) ? 255 : 0));
    expect(reason(admit(source, reply(source, grown)))).toBe('edge-disagreement');
  });

  it('maps a padded canvas back to a larger source grid', () => {
    const big = scene({ width: W * 2, height: H * 2 });
    // The carrier: the source halved into a centred content box on a taller canvas, edge-replicated above and below.
    const padTop = 40, cw = W, chh = H + 2 * padTop;
    const carrier = new Uint8Array(cw * chh * 4);
    for (let y = 0; y < chh; y++) for (let x = 0; x < cw; x++) {
      const cy = Math.max(0, Math.min(H - 1, y - padTop));
      for (let c = 0; c < 4; c++) {
        let s = 0;
        for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) s += big.source.rgba[((cy * 2 + dy) * W * 2 + x * 2 + dx) * 4 + c]!;
        carrier[(y * cw + x) * 4 + c] = Math.round(s / 4);
      }
    }
    const carrierRaster = { width: cw, height: chh, rgba: carrier };
    const alpha = new Uint8Array(cw * chh);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) alpha[(y + padTop) * cw + x] = truth[y * W + x]!;
    // Alpha in the pad is the model reading the replicated rows: it never counts.
    for (let x = 0; x < cw; x++) alpha[5 * cw + x] = 255;
    const mapping: OutlineMapping = { sourceWidth: W * 2, sourceHeight: H * 2, canvasWidth: cw, canvasHeight: chh, mode: 'pad', content: { x: 0, y: padTop, width: W, height: H } };
    const result = admit(big.source, reply(carrierRaster, alpha), mapping, carrierRaster);
    expect(reason(result)).toBe('admitted');
    if (result.status !== 'admitted') return;
    expect(result.alpha.length).toBe(W * 2 * H * 2);
    expect(iou(result.alpha, big.truth)).toBeGreaterThanOrEqual(0.98);
  });

  it('keeps its thresholds where the design and the probe calibration put them', () => {
    expect(PAID_OUTLINE_ADMISSION.traceAlpha).toBe(16);
    expect(PAID_OUTLINE_ADMISSION.maximumShift).toBe(1);
    expect(PAID_OUTLINE_ADMISSION.maximumTranslucentShare).toBe(0.02);
  });
});

describe('paidOutlineEligibility', () => {
  describe('paidOutlineEligible', () => {
    it.each([
      // Free outline tried and failed on an opaque, quiet photo.
      [['not-separated'], 'plain-background', true],
      [['no-subject'], 'contrast', true],
      [['mask covers 0.0012 of the frame (< 0.002)'], 'plain-background', true],
      [['not-separated; model-unsure'], 'local-object-model', true],
      [['no-subject; edge-disagreement'], 'local-object-model', true],
      [['not-separated; implausible-subject-size'], 'local-object-model', true],
      [['not-separated; contradicts-classical-mask'], 'local-object-model', true],
      [['not-separated'], undefined, true],
      // Not an outline problem.
      [['not-separated; person-or-animal'], 'local-object-model', false],
      [['more-than-one-product'], 'plain-background', false],
      [['cropped-at-source-frame'], 'plain-background', false],
      // The free route has not answered yet.
      [['not-separated; local-object-model-unavailable'], 'local-object-model', false],
      [['not-separated; local-segmenter-unavailable'], 'sam31-text', false],
      // Routes a paid outline never answers.
      [['not-separated'], 'busy-scene', false],
      [['not-separated'], 'mark-evidence', false],
      [['no-subject'], 'source-alpha', false],
      // A capability's own refusal, and holds that are not about the subject at all.
      [['capability-subject-mask:edge-disagreement'], 'capability-subject-mask', false],
      [['not-separated', 'logo-differs'], 'plain-background', false],
      [[], 'plain-background', false],
    ] as const)('%j on %s -> %s', (failures, route, expected) => {
      expect(paidOutlineEligible(failures, route)).toBe(expected);
    });
  });
});
