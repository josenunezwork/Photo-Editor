// Three Point/Brush picks the 2026-12-13 scouting pass filmed going wrong, rebuilt from synthetic decodes and pixels:
// a click beside a thin object on a table, a click on headphones that carried the linen inside and around them, and a
// brush stroke whose union kept a detached lobe of carpet.
import { describe, expect, it } from 'vitest';
import {
  checkMarkAgainstPhoto,
  pickClickCandidate,
  promptCandidateStats,
  promptMaskTouchesBackground,
  resolveClickMarkMask,
  resolveStrokeMask,
  type PromptPointDecode,
} from './sam2MaskSelection';

const M = 256;

function decodeOf(boxes: readonly ([number, number, number, number][] | null)[], iou: readonly number[]) {
  const logits = new Float32Array(3 * M * M).fill(-8);
  boxes.forEach((parts, k) => {
    for (const [x0, y0, x1, y1] of parts ?? []) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) logits[k * M * M + y * M + x] = 8;
  });
  return { logits, iou };
}

describe('a click beside a thin object on a table (3 frame edges)', () => {
  // The tabletop: full width, lower 60 % of the frame (left, right, bottom edges; 0.6 of the frame). The spoon: a
  // thin bar wholly inside it, so the on-surface rule (mostly outside c0) does not catch it and c0-first answers
  // with the tabletop, as it does for any backdrop click.
  const table: [number, number, number, number] = [0, 102, 256, 256];
  const spoon: [number, number, number, number] = [100, 150, 160, 156];
  const click = { x: 130, y: 152 };

  it('is the tabletop, and the finished mark reads as background so Ask says so before Send', () => {
    const decode = { ...decodeOf([[table], [spoon], null], [0.9, 0.62, 0.05]), point: click, points: [click] };
    const stats = promptCandidateStats(decode, [click], M, M);
    expect(stats[0]!.edges).toBe(3);
    expect(pickClickCandidate(stats)).toBe(0);
    const mask = resolveClickMarkMask([decode], M, M)!;
    expect(promptMaskTouchesBackground(mask.alpha, M, M, 128)).toBe(true);
  });

  it('a mark on the spoon alone, or on an object touching two edges, does not', () => {
    const spoonOnly = new Uint8Array(M * M);
    for (let y = 150; y < 156; y++) for (let x = 100; x < 160; x++) spoonOnly[y * M + x] = 255;
    expect(promptMaskTouchesBackground(spoonOnly, M, M, 128)).toBe(false);
    // A product cropped at the bottom-left corner touches two edges: still an object.
    const corner = new Float32Array(M * M);
    for (let y = 120; y < M; y++) for (let x = 0; x < 120; x++) corner[y * M + x] = 1;
    expect(promptMaskTouchesBackground(corner, M, M)).toBe(false);
  });
});

describe('a brush stroke whose union keeps a detached lobe', () => {
  it('drops a lobe outside the brushed hull that holds no stroke point', () => {
    // The shoe: x 40..140, y 100..160. Each point's mask also carries a loop of carpet far to the right.
    const shoe: [number, number, number, number] = [40, 100, 140, 160];
    const lobe: [number, number, number, number] = [200, 180, 240, 220];
    const points = [{ x: 60, y: 130 }, { x: 90, y: 130 }, { x: 120, y: 130 }];
    const decodes: PromptPointDecode[] = points.map((point) => ({ ...decodeOf([[shoe, lobe], null, null], [0.9, 0.1, 0.1]), point }));
    const mask = resolveStrokeMask(decodes, M, M)!;
    expect(mask.alpha[200 * M + 220]).toBe(0);
    expect(mask.alpha[130 * M + 90]).toBe(255);
    expect(mask.alpha[105 * M + 45]).toBe(255);
  });

  it('keeps a lobe the stroke reached', () => {
    // A sole strip two cells below the shoe, within a brush radius of the stroke line.
    const shoe: [number, number, number, number] = [40, 120, 140, 140];
    const sole: [number, number, number, number] = [60, 142, 120, 150];
    const points = [{ x: 60, y: 130 }, { x: 90, y: 130 }, { x: 120, y: 130 }];
    const decodes: PromptPointDecode[] = points.map((point) => ({ ...decodeOf([[shoe, sole], null, null], [0.9, 0.1, 0.1]), point }));
    const mask = resolveStrokeMask(decodes, M, M)!;
    expect(mask.alpha[146 * M + 90]).toBe(255);
  });
});

/** Deterministic noise in -1..1. */
function noise(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 31 - 1; };
}

/** A `w` x `h` photo: `paint(x, y)` gives each pixel's RGB. */
function photo(w: number, h: number, paint: (x: number, y: number) => [number, number, number]): Uint8Array {
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [r, g, b] = paint(x, y);
    const p = (y * w + x) * 4;
    rgba[p] = r; rgba[p + 1] = g; rgba[p + 2] = b; rgba[p + 3] = 255;
  }
  return rgba;
}

function diskMask(w: number, h: number, cx: number, cy: number, r: number): Uint8Array {
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) mask[y * w + x] = 255;
  return mask;
}

describe('a click on headphones lying on linen (ring with a background hole)', () => {
  const w = 200, h = 150, cx = 100, cy = 75;
  const rnd = noise(7);
  // Linen: dark teal with a weave of +-14; the headphones: a near-black band, radius 30..40.
  const linen = photo(w, h, (x, y) => {
    const d = Math.hypot(x - cx, y - cy);
    if (d >= 30 && d <= 40) return [14, 14, 16];
    const t = 14 * rnd() + 6 * Math.sin(x / 3) * Math.cos(y / 4);
    return [30 + t, 62 + t, 72 + t];
  });

  it('clears the linen inside the band and the rim around it, and keeps the band', () => {
    const mask = diskMask(w, h, cx, cy, 50);
    const check = checkMarkAgainstPhoto(mask, linen, w, h, { x: cx, y: cy - 35 });
    expect(check.verdict).toBe('object');
    expect(check.dropped).toBeGreaterThan(0);
    expect(mask[cy * w + cx]).toBe(0); // the band's interior
    expect(mask[cy * w + cx + 46]).toBe(0); // the rim of linen outside it
    expect(mask[(cy - 35) * w + cx]).toBe(255); // the band
    expect(mask[cy * w + cx + 35]).toBe(255);
  });

  it('calls a click between the cups that returned a blob of linen background, and leaves the mask alone', () => {
    const mask = diskMask(w, h, cx, cy, 20);
    const before = mask.slice();
    const check = checkMarkAgainstPhoto(mask, linen, w, h, { x: cx, y: cy });
    expect(check.verdict).toBe('background');
    expect(mask).toEqual(before);
  });
});

describe('a white object on a white backdrop', () => {
  it('keeps every part of the object over a plain backdrop, even where the object is as white as the backdrop', () => {
    const w = 160, h = 120;
    const rnd = noise(3);
    // Backdrop 246 +-2; the object: 240 white, a 2 px grey outline, a dark sole along its bottom.
    const rgba = photo(w, h, (x, y) => {
      const inside = x >= 40 && x < 120 && y >= 30 && y < 90;
      if (!inside) { const v = 246 + 2 * rnd(); return [v, v, v]; }
      if (x < 42 || x >= 118 || y < 32) return [170, 170, 172];
      if (y >= 80) return [40, 40, 44];
      return [240, 240, 241];
    });
    const mask = new Uint8Array(w * h);
    for (let y = 30; y < 90; y++) for (let x = 40; x < 120; x++) mask[y * w + x] = 255;
    const before = mask.slice();
    const check = checkMarkAgainstPhoto(mask, rgba, w, h, { x: 80, y: 85 });
    expect(check).toEqual({ verdict: 'object', dropped: 0 });
    expect(mask).toEqual(before);
  });
});

describe('review round 1 (click reach, grain direction, dropped stroke points)', () => {
  it('review 3: a click in the middle of a 24 px band at pick size is on the object, not the background beside it', () => {
    const w = 1024, h = 768, cx = 512, cy = 384;
    const rnd = noise(7);
    const linen = photo(w, h, (x, y) => {
      const d = Math.hypot(x - cx, y - cy);
      if (d >= 150 && d <= 174) return [14, 14, 16];
      const t = 14 * rnd() + 6 * Math.sin(x / 3) * Math.cos(y / 4);
      return [30 + t, 62 + t, 72 + t];
    });
    const mask = diskMask(w, h, cx, cy, 270);
    const check = checkMarkAgainstPhoto(mask, linen, w, h, { x: cx, y: cy - 162 });
    expect(check.verdict).toBe('object');
    expect(mask[cy * w + cx]).toBe(0);
    expect(mask[cy * w + cx + 240]).toBe(0);
  });
  it('review 5: grain running along one axis still reads as texture', () => {
    const w = 200, h = 150, cx = 100, cy = 75;
    const wood = photo(w, h, (x, y) => {
      const d = Math.hypot(x - cx, y - cy);
      if (d >= 30 && d <= 40) return [14, 14, 16];
      const grain = 20 * Math.sin((y * Math.PI) / 4);
      return [120 + grain, 90 + grain, 65 + grain];
    });
    const mask = diskMask(w, h, cx, cy, 50);
    const check = checkMarkAgainstPhoto(mask, wood, w, h, { x: cx, y: cy - 35 });
    expect(check.dropped).toBeGreaterThan(0);
    expect(mask[cy * w + cx]).toBe(0);
  });
  it('review 6: a stroke point dropped as backdrop does not widen the hull', () => {
    const M = 256;
    const decodeOf = (boxes: readonly ([number, number, number, number][] | null)[], iou: readonly number[]) => {
      const logits = new Float32Array(3 * M * M).fill(-8);
      boxes.forEach((parts, k) => {
        for (const [x0, y0, x1, y1] of parts ?? []) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) logits[k * M * M + y * M + x] = 8;
      });
      return { logits, iou };
    };
    const shoe: [number, number, number, number] = [40, 100, 140, 160];
    const lobe: [number, number, number, number] = [200, 180, 240, 220];
    const backdrop: [number, number, number, number] = [0, 100, 256, 256];
    const decodes = [
      { ...decodeOf([[shoe, lobe], null, null], [0.9, 0.1, 0.1]), point: { x: 60, y: 130 } },
      { ...decodeOf([[shoe, lobe], null, null], [0.9, 0.1, 0.1]), point: { x: 90, y: 130 } },
      { ...decodeOf([[shoe, lobe], null, null], [0.9, 0.1, 0.1]), point: { x: 120, y: 130 } },
      { ...decodeOf([[backdrop], null, null], [0.9, 0.1, 0.1]), point: { x: 220, y: 200 } },
    ];
    const mask = resolveStrokeMask(decodes, M, M)!;
    expect(mask.alpha[200 * M + 220]).toBe(0);
  });
});

describe('review round 2 (thin and medium-contrast objects)', () => {
  it('review 2A: a click on a 5 px black strap on wood at pick size is on the object', () => {
    const w = 1024, h = 768, cx = 512, cy = 384;
    const wood = photo(w, h, (x, y) => {
      const d = Math.hypot(x - cx, y - cy);
      if (d >= 160 && d <= 165) return [14, 14, 16];
      const grain = 20 * Math.sin((y * Math.PI) / 4);
      return [120 + grain, 90 + grain, 65 + grain];
    });
    const mask = diskMask(w, h, cx, cy, 270);
    const check = checkMarkAgainstPhoto(mask, wood, w, h, { x: cx, y: cy - 162 });
    expect(check.verdict).toBe('object');
    expect(mask[cy * w + cx]).toBe(0);
  });

  it('review 2B: a click 3 px inside the edge of a 24 px slate band on wood is on the object', () => {
    const w = 1024, h = 768, cx = 512, cy = 384;
    const wood = photo(w, h, (x, y) => {
      const d = Math.hypot(x - cx, y - cy);
      if (d >= 150 && d <= 174) return [72, 70, 65];
      const grain = 20 * Math.sin((y * Math.PI) / 4);
      return [120 + grain, 90 + grain, 65 + grain];
    });
    const mask = diskMask(w, h, cx, cy, 270);
    const check = checkMarkAgainstPhoto(mask, wood, w, h, { x: cx, y: cy - 171 });
    expect(check.verdict).toBe('object');
    expect(mask[cy * w + cx]).toBe(0);
  });
});

describe('review round 2b (cords, slate, split blobs)', () => {

  for (const width of [2, 3, 4]) for (const cord of [[14, 14, 16], [40, 30, 25]] as const) it(`review r2 opus: a ${width} px cord (colour ${cord[0]}) on wood is an object`, () => {
    const w = 1024, h = 768, x0 = 300;
    const px = photo(w, h, (x, y) => {
      if (x >= x0 && x < x0 + width && y > 100 && y < 660) return [cord[0], cord[1], cord[2]];
      const grain = 20 * Math.sin((y * Math.PI) / 4);
      return [120 + grain, 90 + grain, 65 + grain];
    });
    const mask = new Uint8Array(w * h);
    for (let y = 60; y < 700; y++) for (let x = x0 - 60; x < x0 + 60; x++) mask[y * w + x] = 255;
    const check = checkMarkAgainstPhoto(mask, px, w, h, { x: x0, y: 384 });
    expect({ v: check.verdict, kept: mask[384 * w + x0], gone: mask[384 * w + x0 - 40] }).toEqual({ v: 'object', kept: 255, gone: 0 });
  });
  it('review r2b F1A: a 10 px slate band on wood is an object', () => {
    const w = 1024, h = 768, cx = 512, cy = 384;
    const wood = photo(w, h, (x, y) => {
      const d = Math.hypot(x - cx, y - cy);
      if (d >= 157 && d <= 167) return [72, 70, 65];
      const grain = 20 * Math.sin((y * Math.PI) / 4);
      return [120 + grain, 90 + grain, 65 + grain];
    });
    const mask = diskMask(w, h, cx, cy, 270);
    const check = checkMarkAgainstPhoto(mask, wood, w, h, { x: cx, y: cy - 162 });
    expect(check.verdict).toBe('object');
    expect(mask[cy * w + cx]).toBe(0);
  });
  it('review r2b F1B: a 50 px slate square inside carried-in wood is an object', () => {
    const w = 1024, h = 768, cx = 512, cy = 384;
    const wood = photo(w, h, (x, y) => {
      if (Math.abs(x - cx) <= 25 && Math.abs(y - cy) <= 25) return [72, 70, 65];
      const grain = 20 * Math.sin((y * Math.PI) / 4);
      return [120 + grain, 90 + grain, 65 + grain];
    });
    const mask = diskMask(w, h, cx, cy, 200);
    const check = checkMarkAgainstPhoto(mask, wood, w, h, { x: cx, y: cy });
    expect(check.verdict).toBe('object');
    expect(mask[cy * w + cx + 100]).toBe(0);
  });
  it('review r2b F2A: a background blob split by a crease is background from either half', () => {
    const w = 300, h = 240, cx = 150, cy = 120;
    const rnd = noise(13);
    const linen = photo(w, h, (x, y) => {
      const t = 14 * rnd() + 6 * Math.sin(x / 3) * Math.cos(y / 4);
      if (x >= cx - 8 && x <= cx - 5) return [12 + t * 0.3, 28 + t * 0.3, 34 + t * 0.3];
      return [30 + t, 62 + t, 72 + t];
    });
    const mask = diskMask(w, h, cx, cy, 70);
    const check = checkMarkAgainstPhoto(mask, linen, w, h, { x: cx - 35, y: cy });
    expect(check.verdict).toBe('background');
  });
  it('review r2b F2B (declined): a small dark patch with its own edges under the click stays, a button or a spot', () => {
    const w = 300, h = 240, cx = 150, cy = 120;
    const rnd = noise(19);
    const linen = photo(w, h, (x, y) => {
      const t = 14 * rnd() + 6 * Math.sin(x / 3) * Math.cos(y / 4);
      if (x >= cx + 64 && x <= cx + 72 && y >= cy - 4 && y <= cy + 4) return [15 + t * 0.5, 42 + t * 0.5, 50 + t * 0.5];
      return [30 + t, 62 + t, 72 + t];
    });
    const mask = diskMask(w, h, cx, cy, 70);
    const check = checkMarkAgainstPhoto(mask, linen, w, h, { x: cx + 67, y: cy });
    expect(check.verdict).toBe('object');
    expect(mask[cy * w + cx]).toBe(0);
    expect(mask[cy * w + cx + 67]).toBe(255);
  });
});

describe('a click on a table whose surroundings are several things', () => {
  const w = 240, h = 180;
  const rnd = noise(11);
  const inside = (x: number, y: number) => x >= 40 && x < 200 && y >= 50 && y < 140;
  // Grained wood runs on past three of the table's sides; a black radiator stands behind the fourth.
  const room = photo(w, h, (x, y) => {
    if (y < 50) return [4, 4, 4];
    if (x >= 60 && x < 90 && y >= 70 && y < 90) return [255, 255, 255]; // a pale plate on it, where the click lands
    const t = 12 * rnd();
    return [140 + t, 100 + t, 70 + t];
  });

  it('keeps the whole table: a mixed ring cannot say that most of the mark is background', () => {
    const mask = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inside(x, y)) mask[y * w + x] = 255;
    const before = mask.slice();
    const check = checkMarkAgainstPhoto(mask, room, w, h, { x: 75, y: 80 });
    expect(check).toEqual({ verdict: 'object', dropped: 0 });
    expect(mask).toEqual(before);
  });

  it('keeps an object whose larger half has a colour of the room, and still refuses a whole surface', () => {
    const verdict = (share: number) => {
      // The mark's left part is the wood's colour, the rest dark blue; the click is on the wood-coloured part.
      const split = 40 + 160 * share;
      const px = photo(w, h, (x, y) => {
        if (y < 50) return [4, 4, 4];
        if (inside(x, y) && x >= split) return [0, 0, 255];
        const t = 12 * rnd();
        return [140 + t, 100 + t, 70 + t];
      });
      const mask = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inside(x, y)) mask[y * w + x] = 255;
      return checkMarkAgainstPhoto(mask, px, w, h, { x: 60, y: 95 });
    };
    expect(verdict(0.6)).toEqual({ verdict: 'object', dropped: 0 });
    expect(verdict(1).verdict).toBe('background');
  });

  it('cuts out cloth carried in with a mug, and keeps a sole that ends on the floor', () => {
    // A magenta object (the click) with dark cloth behind it and, right of it, a wood-coloured piece. The room around
    // the piece is the same wood (0.95 of its outline is seamless), or dark below it (0.64 is).
    const pick = (floor: number) => {
      const px = photo(w, h, (x, y) => {
        const t = 12 * rnd();
        if (inside(x, y) && x < 120) return [255, 0, 255];
        if (!inside(x, y) && (x < 120 || y >= floor)) return [16 + t, 16 + t, 16 + t];
        return [142 + t, 102 + t, 72 + t];
      });
      const mask = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inside(x, y)) mask[y * w + x] = 255;
      const check = checkMarkAgainstPhoto(mask, px, w, h, { x: 80, y: 95 });
      return { verdict: check.verdict, piece: mask[100 * w + 160], object: mask[95 * w + 80] };
    };
    expect(pick(h)).toEqual({ verdict: 'object', piece: 0, object: 255 });
    expect(pick(140)).toEqual({ verdict: 'object', piece: 255, object: 255 });
  });
});
