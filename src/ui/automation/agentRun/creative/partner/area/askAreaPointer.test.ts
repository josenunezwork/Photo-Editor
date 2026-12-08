import { describe, expect, it } from 'vitest';
import { describeAskPointedRemovalV1, isAskPointableRemovalV1, readAskPointedRemovalV1, stripAskPointerNoteV1 } from './askAreaPointer';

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
