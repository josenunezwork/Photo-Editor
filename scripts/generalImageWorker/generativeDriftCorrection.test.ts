import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { composePaidCarrierResult } from './composePaidCarrierResult';
import { correctGenerativeDrift, DRIFT_SKIP_CODE, GENERATIVE_DRIFT_RING_LIMITS } from './generativeDriftCorrection';

// Drawn scenes only. An object is added in the middle of a backdrop, and the reply drifts as exposure and white balance
// do: one linear-light gain per channel over everything, the new object included.
type Rgb = readonly [number, number, number];
type Paint = (x: number, y: number) => Rgb;
const WIDTH = 600, HEIGHT = 450, TYPICAL: Rgb = [0.985, 0.985, 0.965], STRONGER: Rgb = [0.95, 0.96, 0.92];
const BLACK: Rgb = [34, 36, 40], NAVY: Rgb = [28, 44, 86], RED: Rgb = [178, 48, 44], OFF_WHITE: Rgb = [240, 240, 238];
const byte = (value: number) => Math.max(0, Math.min(255, Math.round(value)));
const toLinear = (value: number) => value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4;
const toByte = (value: number) => byte(255 * (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055));
function hash(x: number, y: number, salt: number): number {
  let n = Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263) ^ Math.imul(salt + 1, 1274126177);
  n = Math.imul(n ^ n >>> 13, 1103515245);
  return ((n ^ n >>> 16) >>> 0) / 4294967296;
}
const grain = (x: number, y: number, amount: number) => amount * (hash(x, y, 0) + hash(x, y, 2) - 1);
const inObject = (x: number, y: number) => Math.abs(x - 300) <= 45 && Math.abs(y - 225) <= 35;
const inMask = (x: number, y: number) => Math.abs(x - 300) <= 85 && Math.abs(y - 225) <= 75;
const inCore = (x: number, y: number) => Math.abs(x - 300) <= 35 && Math.abs(y - 225) <= 25;

const white: Paint = () => [255, 255, 255];
const graded: Paint = (x, y) => { const v = 236 - 40 * y / HEIGHT + grain(x, y, 3); return [v, v, v]; };
const dark: Paint = (x, y) => { const v = 44 + grain(x, y, 4); return [v, v, v + 2]; };
// Integer ramps, so the pinned digests do not depend on Math.sin.
const wave = (value: number, period: number) => Math.abs(value % (2 * period) - period) / period;
const busy: Paint = (x, y) => { const v = 40 + 160 * wave(x, 40) * wave(y, 50) + grain(x, y, 5); return [v + 10, v, v - 10]; };
// A flat dark product covering about 3% of the ring: the ring itself shows how dark tones drifted.
const besideDark: Paint = (x, y) => { const v = x >= 120 && x < 150 && y >= 175 && y < 275 ? 50 : 255; return [v, v, v]; };

interface Scene { readonly source: Uint8Array; readonly wanted: Uint8Array; readonly reply: Uint8Array; readonly mask: Uint8Array }
function scene(backdrop: Paint, object: Rgb | null, gains: Rgb = TYPICAL): Scene {
  const source = new Uint8Array(WIDTH * HEIGHT * 4).fill(255), wanted = source.slice(), reply = source.slice(), mask = new Uint8Array(source.length);
  for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) {
    const at = (y * WIDTH + x) * 4, around = backdrop(x, y);
    for (let c = 0; c < 3; c++) {
      source[at + c] = byte(around[c]!);
      wanted[at + c] = object && inObject(x, y) ? byte(object[c]! + grain(x, y, 3)) : source[at + c]!;
      reply[at + c] = toByte(toLinear(wanted[at + c]!) * gains[c]!);
    }
    if (inMask(x, y)) mask.fill(255, at, at + 4);
  }
  return { source, wanted, reply, mask };
}
const drift = (s: Scene) => correctGenerativeDrift(s.source, s.reply, s.mask, WIDTH, HEIGHT, { apply: true, ringOnly: true, ...GENERATIVE_DRIFT_RING_LIMITS });
const compose = (s: Scene, prompt: string, patchKind?: 'remove') => composePaidCarrierResult({
  frame: s.reply.slice(), source: s.source, mask: s.mask, width: WIDTH, height: HEIGHT,
  target: { source: s.source, mask: s.mask, width: WIDTH, height: HEIGHT },
  focus: null, fullFrame: true, gateMode: 'off', targetRects: null, prompt, ...(patchKind ? { patchKind } : {}),
}).pixels;
/** Mean signed error per channel over the middle of the object, in levels of 255. */
function shift(pixels: Uint8Array, wanted: Uint8Array): number[] {
  const sum = [0, 0, 0];
  let count = 0;
  for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) if (inCore(x, y)) {
    for (let c = 0; c < 3; c++) sum[c]! += pixels[(y * WIDTH + x) * 4 + c]! - wanted[(y * WIDTH + x) * 4 + c]!;
    count++;
  }
  return sum.map(total => Math.round(total / count * 10) / 10);
}
const worst = (values: readonly number[]) => Math.max(...values.map(Math.abs));
const digest = (pixels: Uint8Array) => createHash('sha256').update(pixels).digest('hex').slice(0, 16);

describe('a colour the plain ring never showed', () => {
  it.each([
    ['black on white', white, BLACK, TYPICAL, DRIFT_SKIP_CODE.applied, 1],
    ['navy on white', white, NAVY, TYPICAL, DRIFT_SKIP_CODE.applied, 1],
    ['red on white', white, RED, TYPICAL, DRIFT_SKIP_CODE.applied, 1],
    ['black on a graded backdrop', graded, BLACK, TYPICAL, DRIFT_SKIP_CODE.applied, 1],
    ['black on white, larger drift through the uniform-ring offset', white, BLACK, [0.93, 0.94, 0.88] as Rgb, DRIFT_SKIP_CODE.localShift, 1],
  ] as const)('%s keeps its colour', (_, backdrop, object, gains, code, bound) => {
    const s = scene(backdrop, object, gains), out = drift(s);
    expect(out.measurements.driftSkipCode).toBe(code);
    expect(worst(shift(out.pixels, s.wanted)), `drift step ${shift(out.pixels, s.wanted).join(' / ')}`).toBeLessThanOrEqual(bound);
    const composed = compose(s, 'Add a box.');
    expect(worst(shift(composed, s.wanted)), `composed ${shift(composed, s.wanted).join(' / ')}`).toBeLessThanOrEqual(bound);
  });

  it('keeps pure white around the object pure white', () => {
    const s = scene(white, BLACK), { pixels } = drift(s);
    let off = 0;
    for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) if (inMask(x, y) && !inObject(x, y)) {
      for (let c = 0; c < 3; c++) if (pixels[(y * WIDTH + x) * 4 + c] !== 255) off++;
    }
    expect(off).toBe(0);
  });

  it('never reverses two tones or steps where the ring runs out', () => {
    // The masked area of the reply holds every byte value once per row of the ramp.
    const s = scene(graded, null);
    for (let y = 151; y < 300; y++) for (let x = 215; x < 385; x++) s.reply.fill(((y - 151) * 170 + x - 215) % 256, (y * WIDTH + x) * 4, (y * WIDTH + x) * 4 + 3);
    const { pixels, measurements } = drift(s), curve = new Map<number, number>();
    expect(measurements.driftSkipCode).toBe(DRIFT_SKIP_CODE.applied);
    for (let y = 151; y < 300; y++) for (let x = 215; x < 385; x++) curve.set(s.reply[(y * WIDTH + x) * 4]!, pixels[(y * WIDTH + x) * 4]!);
    expect(curve.size).toBe(256);
    expect(curve.get(0)).toBe(0);
    for (let value = 1; value < 256; value++) {
      const step = curve.get(value)! - curve.get(value - 1)!;
      expect(step).toBeGreaterThanOrEqual(0);
      expect(step).toBeLessThanOrEqual(3);
    }
  });
});

// Digests recorded from the code before this rule: these scenes must not move by one byte.
describe('what stays exactly as it was', () => {
  it.each([
    ['black on a busy surface', busy, BLACK, 'add', '6a5dd210e74ebfaa 494f7830d0321c6c'],
    ['white on a busy surface', busy, OFF_WHITE, 'add', 'e5bb078fc867c87f 65713d86ebc76c8e'],
    ['black on white beside a dark product', besideDark, BLACK, 'add', 'db227eac4300707a a548532bc783f177'],
    ['a removal on a busy surface', busy, null, 'remove', '192f258eb793494d fec668f01c135b71'],
  ] as const)('%s', (_, backdrop, object, kind, pinned) => {
    const s = scene(backdrop, object, STRONGER), out = drift(s);
    expect(out.measurements.driftSkipCode).toBe(DRIFT_SKIP_CODE.applied);
    const composed = kind === 'remove' ? compose(s, 'Remove the box.', 'remove') : compose(s, 'Add a box.');
    expect(`${digest(out.pixels)} ${digest(composed)}`).toBe(pinned);
  });

  it('a white object on a dark surface', () => {
    const s = scene(dark, OFF_WHITE, [1.06, 1.06, 1.1]), { pixels, measurements } = drift(s);
    expect(measurements.driftSkipCode).toBe(DRIFT_SKIP_CODE.applied);
    const object = new Uint8Array(71 * 51 * 4);
    for (let y = 0; y < 51; y++) object.set(pixels.subarray(((y + 200) * WIDTH + 265) * 4, ((y + 200) * WIDTH + 336) * 4), y * 71 * 4);
    expect(digest(object)).toBe('b01c158d6b9dae3c');
  });

  it('a removal on a plain backdrop still lands on the backdrop', () => {
    const s = scene(graded, null), composed = compose(s, 'Remove the box.', 'remove');
    expect(worst(shift(composed, s.source))).toBeLessThanOrEqual(0.5);
  });
});
