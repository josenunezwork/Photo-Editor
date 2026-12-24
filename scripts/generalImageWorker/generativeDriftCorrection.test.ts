import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { detectPaidPatchKind, PAID_PATCH_KINDS, type PaidPatchKind } from '@/lib/automation/generalImage/paidPatchPrompt';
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
/** About normal with deviation 1: twelve uniform draws. */
function bell(x: number, y: number, channel: number): number {
  let sum = -6;
  for (let draw = 0; draw < 12; draw++) sum += hash(x, y, 10 + channel * 12 + draw);
  return sum;
}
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
function scene(backdrop: Paint, object: Rgb | null, gains: Rgb = TYPICAL, noise = 0, lift = 0): Scene {
  const source = new Uint8Array(WIDTH * HEIGHT * 4).fill(255), wanted = source.slice(), reply = source.slice(), mask = new Uint8Array(source.length);
  for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) {
    const at = (y * WIDTH + x) * 4, around = backdrop(x, y);
    for (let c = 0; c < 3; c++) {
      source[at + c] = byte(around[c]!);
      wanted[at + c] = object && inObject(x, y) ? byte(object[c]! + grain(x, y, 3)) : source[at + c]!;
      reply[at + c] = byte(toByte(toLinear(wanted[at + c]!) * gains[c]! + lift) + (noise ? bell(x, y, c) * noise : 0));
    }
    if (inMask(x, y)) mask.fill(255, at, at + 4);
  }
  return { source, wanted, reply, mask };
}
const drift = (s: Scene, newContent = true) => correctGenerativeDrift(s.source, s.reply, s.mask, WIDTH, HEIGHT, { apply: true, ringOnly: true, ...GENERATIVE_DRIFT_RING_LIMITS, newContent });
const compose = (s: Scene, prompt: string, patchKind?: PaidPatchKind) => composePaidCarrierResult({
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
    const composed = compose(s, 'Add a box.', 'add-integrate');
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
    const s = scene(backdrop, object, STRONGER), out = drift(s, kind === 'add');
    expect(out.measurements.driftSkipCode).toBe(DRIFT_SKIP_CODE.applied);
    const composed = kind === 'remove' ? compose(s, 'Remove the box.', 'remove') : compose(s, 'Add a box.', 'add-integrate');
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

// The curve is for new content only. Everything else, and any request without a kind, is the code before this rule.
describe('requests that paint nothing new', () => {
  it.each([
    ['remove', '0e441bc3ead85365'],
    ['clean-plate', '0e441bc3ead85365'],
    ['surgical-repair', 'f52d9ff21a44ed0b'],
    ['composite-relight', '75a43b53e37da2bc'],
    ['paste-harmonize', '75a43b53e37da2bc'],
    [undefined, '847d1ba7b64d78d1'],
  ] as const)('%s keeps every byte on plain backdrops, with a clean or a noisy reply', (kind, pinned) => {
    const plates = [0, 2, 6].flatMap(noise => [
      scene(dark, null, [1, 1, 1], noise, 0.02), scene(white, BLACK, TYPICAL, noise), scene(graded, BLACK, TYPICAL, noise),
    ]);
    const all = createHash('sha256');
    for (const s of plates) all.update(compose(s, 'Add a black box on the white background.', kind));
    expect(all.digest('hex').slice(0, 16)).toBe(pinned);
  }, 30_000);

  it('never takes the kind from how a request is worded', () => {
    for (const prompt of ['Add a black box on the white background.', 'Extend the background to the left.', 'Integrate a black clasp naturally onto the surface.']) {
      expect(detectPaidPatchKind(prompt)).toBeUndefined();
    }
  });

  it('applies the curve to the two kinds that paint new content and to no other', () => {
    const s = scene(white, BLACK), changed = PAID_PATCH_KINDS.filter(kind => worst(shift(compose(s, 'Add a box.', kind), s.wanted)) <= 1);
    expect(changed).toEqual(['add-integrate', 'outpaint-frame']);
  });
});

// ADR 0228: a removal keeps a fill that already matched, judged on the full correction. Dark wood in a plain bright wall.
describe('a removal on dark wood in a plain bright wall', () => {
  const box: Rgb = [200, 30, 30];
  const inWood = (x: number, y: number) => Math.abs(x - 300) <= 70 && Math.abs(y - 225) <= 60;
  const inBox = (x: number, y: number) => Math.abs(x - 300) <= 25 && Math.abs(y - 225) <= 20;
  function removal(wallShift: number, woodShift: number, wood: Rgb, wall: number) {
    const source = new Uint8Array(WIDTH * HEIGHT * 4).fill(255), wanted = source.slice(), reply = source.slice(), mask = new Uint8Array(source.length), core = new Uint8Array(WIDTH * HEIGHT);
    for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) {
      const at = (y * WIDTH + x) * 4;
      for (let c = 0; c < 3; c++) {
        wanted[at + c] = inWood(x, y) ? wood[c]! : wall;
        source[at + c] = inBox(x, y) ? box[c]! : wanted[at + c]!;
        reply[at + c] = wanted[at + c]! + (inWood(x, y) ? woodShift : wallShift);
      }
      if (inMask(x, y)) mask.fill(255, at, at + 4);
      if (inBox(x, y)) core[y * WIDTH + x] = 255;
    }
    const { pixels, measurements } = composePaidCarrierResult({
      frame: reply, source, mask, width: WIDTH, height: HEIGHT, target: { source, mask, width: WIDTH, height: HEIGHT }, focus: null, fullFrame: true,
      gateMode: 'off', targetRects: null, regionalPatch: true, patchKind: 'remove', prompt: 'Remove the red box.', softZone: { core },
    });
    return { code: measurements.driftSkipCode, off: worst(shift(pixels, wanted)) };
  }
  it('keeps a fill that already matched the wood', () => {
    const { code, off } = removal(-7, 0, [110, 80, 60], 210);
    expect.soft(code).toBe(DRIFT_SKIP_CODE.zoneWorse);
    expect.soft(off).toBeLessThan(1.5);
  });
  it('is not refused after payment', () => {
    expect(() => removal(-6, -6, [70, 48, 36], 238)).not.toThrow();
  });
});
