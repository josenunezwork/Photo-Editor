import { describe, expect, it } from 'vitest';
import { askPointedObjectOutlineV1, askRemovalSeedV1, describeAskPointedRemovalV1, isAskPointableRemovalV1, readAskPointedRemovalV1, stripAskPointerNoteV1 } from './askAreaPointer';
import { noteAskAreaPointPick } from './askAreaHideCover';

const W = 300;
const H = 200;

function stroke(from: [number, number], to: [number, number], radius = 4): Float32Array {
  const mask = new Float32Array(W * H);
  const steps = Math.max(Math.abs(to[0] - from[0]), Math.abs(to[1] - from[1]));
  for (let s = 0; s <= steps; s += 1) {
    const cx = from[0] + (to[0] - from[0]) * s / steps, cy = from[1] + (to[1] - from[1]) * s / steps;
    for (let y = Math.floor(cy - radius); y <= cy + radius; y += 1) {
      for (let x = Math.floor(cx - radius); x <= cx + radius; x += 1) {
        if (x >= 0 && y >= 0 && x < W && y < H && (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2) mask[y * W + x] = 1;
      }
    }
  }
  return mask;
}

const brushed = (mask: Float32Array) => ({ source: 'ask' as const, featheredMask: mask });

describe('a rough Ask mark beside a removal request', () => {
  it('points at the object instead of becoming the edit area', () => {
    // The take that failed on camera: a stroke across part of a coiled cable and “remove this”.
    const pointer = readAskPointedRemovalV1('remove this', brushed(stroke([60, 50], [240, 120])), W, H);
    expect(pointer).not.toBeNull();
    expect(pointer!.path.length).toBeGreaterThanOrEqual(3);
    expect(pointer!.path[0]!.x).toBeLessThan(pointer!.path.at(-1)!.x);
    expect(pointer!.path[0]!.y).toBeLessThan(pointer!.path.at(-1)!.y);
    for (const point of pointer!.path) {
      expect(point.x).toBeGreaterThanOrEqual(18);
      expect(point.x).toBeLessThanOrEqual(82);
    }
  });

  it('keeps the noun the person typed', () => {
    const mask = stroke([60, 50], [240, 120]);
    const pointer = readAskPointedRemovalV1('Remove this cable.', brushed(mask), W, H)!;
    const goal = describeAskPointedRemovalV1('Remove this cable.', pointer);
    expect(goal.startsWith('Remove this cable. (Where:')).toBe(true);
    expect(goal).toContain('remove the whole object with its shadow');
    expect(goal).toContain('Do not bound the edit to the mark');
  });

  it('describes a point once and does not stack notes on a retried request', () => {
    const pointer = { path: [{ x: 40, y: 60 }] };
    const once = describeAskPointedRemovalV1('remove it', pointer);
    expect(once).toContain('it is at 40% across 60% down');
    expect(describeAskPointedRemovalV1(once, pointer)).toBe(once);
    expect(stripAskPointerNoteV1(once)).toBe('remove it.');
    expect(isAskPointableRemovalV1(once)).toBe(true);
  });

  it('keeps a small round dab over one small thing as the area', () => {
    // A tight deliberate mark over a speck, with no thing named, still removes just what it covers.
    expect(readAskPointedRemovalV1('remove this', brushed(stroke([150, 100], [152, 101], 5)), W, H)).toBeNull();
    // A named thing is pointed at even with a small dab.
    expect(readAskPointedRemovalV1('remove this spoon', brushed(stroke([150, 100], [152, 101], 5)), W, H)).not.toBeNull();
  });

  it.each([
    'remove this area', 'remove the marked area', 'remove this part', 'remove the dust', 'remove this scratch',
    'remove this logo', 'erase the text here', 'remove these specks',
  ])('keeps the mark as the area for %j', words => {
    expect(readAskPointedRemovalV1(words, brushed(stroke([60, 50], [240, 120])), W, H)).toBeNull();
  });

  it.each([
    'make this red', 'remove this and brighten the photo', 'remove this, keep the shadow', 'blur this',
  ])('leaves other requests alone: %j', words => {
    expect(readAskPointedRemovalV1(words, brushed(stroke([60, 50], [240, 120])), W, H)).toBeNull();
  });

  it('leaves an editor selection and a missing mark as they were', () => {
    const mask = stroke([60, 50], [240, 120]);
    expect(readAskPointedRemovalV1('remove this', { source: 'selection', featheredMask: mask }, W, H)).toBeNull();
    expect(readAskPointedRemovalV1('remove this', { source: 'ask', featheredMask: null }, W, H)).toBeNull();
    expect(readAskPointedRemovalV1('remove this', brushed(new Float32Array(W * H)), W, H)).toBeNull();
    expect(readAskPointedRemovalV1('remove this', brushed(mask), W + 1, H)).toBeNull();
  });
});

describe('the device outline handed to the engine as the removal target', () => {
  it('keeps the outline and drops small stray pieces', () => {
    const cable = stroke([60, 50], [240, 120]);
    // A stray fragment the selector added on a neighbour (a buckle beside a cable): far under a tenth of the cable.
    const stray = stroke([20, 180], [22, 181], 3);
    const outline = cable.map((v, i) => Math.max(v, stray[i]!));
    const seed = askRemovalSeedV1(outline, W, H)!;
    expect(seed).toMatchObject({ width: W, height: H });
    expect(seed.alpha[Math.round(85) * W + 150]).toBe(255);
    expect(seed.alpha[180 * W + 21]).toBe(0);
    let kept = 0, inCable = 0;
    for (let i = 0; i < cable.length; i++) { if (seed.alpha[i]) kept++; if (cable[i]! >= 0.5) inCable++; }
    expect(kept).toBe(inCable);
  });

  it('keeps two large pieces of one object split by a crossing', () => {
    const a = stroke([30, 40], [120, 60]), b = stroke([160, 120], [260, 150]);
    const seed = askRemovalSeedV1(a.map((v, i) => Math.max(v, b[i]!)), W, H)!;
    expect(seed.alpha[50 * W + 75]).toBe(255);
    expect(seed.alpha[135 * W + 210]).toBe(255);
  });

  it('shrinks a large photo to at most 1024 px on its long edge', () => {
    const w = 4000, h = 3000;
    const mask = new Float32Array(w * h);
    for (let y = 1000; y < 2000; y++) mask.fill(1, y * w + 1500, y * w + 2500);
    const seed = askRemovalSeedV1(mask, w, h)!;
    expect(Math.max(seed.width, seed.height)).toBeLessThanOrEqual(1024);
    expect(seed.width / seed.height).toBeCloseTo(w / h, 1);
    expect(seed.alpha[Math.floor(seed.height / 2) * seed.width + Math.floor(seed.width / 2)]).toBe(255);
    expect(seed.alpha[0]).toBe(0);
  });

  it('gives nothing for an empty, mis-sized or near-whole-photo outline', () => {
    expect(askRemovalSeedV1(new Float32Array(W * H), W, H)).toBeNull();
    expect(askRemovalSeedV1(new Float32Array(W * H), W + 1, H)).toBeNull();
    expect(askRemovalSeedV1(new Float32Array(W * H).fill(1), W, H)).toBeNull();
  });

  it('takes a Point pick as the outline, and never a plain stroke', async () => {
    const signal = new AbortController().signal;
    const pick = noteAskAreaPointPick(stroke([60, 50], [240, 120]));
    expect(await askPointedObjectOutlineV1(pick, signal)).toBe(pick);
    // A stroke that the Brush selector never resolved (or a fallback disc) is the person's mark, not the object.
    expect(await askPointedObjectOutlineV1(stroke([60, 50], [240, 120]), signal)).toBeNull();
  });
});
