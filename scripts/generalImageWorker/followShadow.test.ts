import { describe, expect, it } from 'vitest';
import { removalFollowPlane } from '@/lib/automation/generalImage/paidMarkFootprint';
import { blendZoneEdgeMembrane, composePaidCarrierResult } from './composePaidCarrierResult';
import { FOLLOW_STOP, followLiftedShadow } from './followShadow';
import { measureReplyDrift } from './replyDrift';

// Synthetic only. A target (core) whose write zone stops inside its own cast shadow, and a reply that lifted the whole
// shadow. The zone must follow that shadow and nothing else: these are the neighbours that could be mistaken for it.
const W = 320, H = 240, N = W * H;
const CORE = { x: 130, y: 90, w: 40, h: 40 }, ZONE = { x: 110, y: 70, w: 80, h: 80 };
type Tone = (x: number, y: number) => number | readonly [number, number, number];
const inside = (r: { x: number; y: number; w: number; h: number }, x: number, y: number) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
const noise = (x: number, y: number, seed: number) => { const n = Math.sin(x * 12.9898 + y * 78.233 + seed * 37.719) * 43758.5453; return (n - Math.floor(n) - 0.5) * 3; };
const raster = (tone: Tone, seed: number) => {
  const data = new Uint8Array(N * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const t = tone(x, y), rgb = typeof t === 'number' ? [t, t, t] : t;
    data.set([...rgb.map(v => Math.max(0, Math.min(255, Math.round(v + noise(x, y, seed))))), 255], (y * W + x) * 4);
  }
  return data;
};
const plane = (test: (x: number, y: number) => boolean) => Uint8Array.from({ length: N }, (_, i) => test(i % W, Math.floor(i / W)) ? 255 : 0);
const plain = () => 170;
/** Board texture: sharp lines a shadow runs across. */
const boards = (x: number, y: number) => 150 + (Math.floor(y / 9) % 2 ? 14 : 0) + (x % 37 < 2 ? -26 : 0);
/** Shadow light kept (1 = none) falling from the target to the right, fading out 45 px past the zone. */
const shadow = (x: number, y: number) => y < 85 || y > 135 || x < CORE.x + CORE.w ? 1
  : 1 - 0.35 * Math.max(0, 1 - (x - 170) / 65) * Math.min(1, (y - 84) / 12, (136 - y) / 12);

function run(options: { surface?: (x: number, y: number) => number; source?: Tone; reply?: Tone; protect?: (x: number, y: number) => boolean } = {}) {
  const surface = options.surface ?? plain;
  const source = raster((x, y) => options.source?.(x, y) ?? (inside(CORE, x, y) ? 235 : surface(x, y) * shadow(x, y)), 1);
  const generated = raster((x, y) => options.reply?.(x, y) ?? surface(x, y), 2);
  const protectedPixels = plane(options.protect ?? (() => false));
  const zone = plane((x, y) => inside(ZONE, x, y) && !options.protect?.(x, y)), core = plane((x, y) => inside(CORE, x, y));
  const roi = { x: 0, y: 0, width: W, height: H };
  // The app's allowance at four times its reach, so this small scene measures the rule and not the limit.
  const follow = removalFollowPlane(zone, protectedPixels, roi).map((value, i) => value || (!zone[i] && !protectedPixels[i] ? 255 : 0));
  const followed = followLiftedShadow({ source, generated, zone, follow, protectedPixels, width: W, height: H });
  const mask = new Uint8Array(N * 4);
  for (let i = 0; i < N; i++) if (zone[i]) mask.fill(255, i * 4, i * 4 + 4);
  const compose = (withFollow: boolean, soft = true, people: readonly Uint8Array[] = []) => composePaidCarrierResult({ followShadows: true, source, frame: generated.slice(), mask, width: W, height: H,
    target: { source, mask, width: W, height: H }, focus: null, fullFrame: true, gateMode: 'off', targetRects: null, regionalPatch: true,
    patchKind: 'remove', prompt: 'Remove it.', ...(soft ? { softZone: { core, protectedPixels } } : {}),
    ...(people.length ? { taskRegions: { width: W, height: H, products: [], people, props: [], recolor: false, oracle: false } } : {}), ...(withFollow ? { follow } : {}) });
  const count = (test: (x: number, y: number) => boolean) => followed.followed ? followed.followed.reduce((n, v, i) => n + (v && test(i % W, Math.floor(i / W)) ? 1 : 0), 0) : 0;
  const changed = (pixels: Uint8Array, test: (x: number, y: number) => boolean) => {
    let n = 0;
    for (let i = 0; i < N; i++) if (test(i % W, Math.floor(i / W)) && [0, 1, 2, 3].some(c => pixels[i * 4 + c] !== source[i * 4 + c])) n++;
    return n;
  };
  return { source, generated, zone, follow, followed, count, compose, changed };
}
/** Mean remaining shadow just outside and just inside the zone's old edge at x = 190. */
const meanTone = (pixels: Uint8Array, x0: number, x1: number) => {
  let sum = 0, n = 0;
  for (let y = 100; y < 120; y++) for (let x = x0; x < x1; x++) { sum += pixels[(y * W + x) * 4]!; n++; }
  return sum / n;
};

describe('a removal zone follows the shadow the reply lifted', () => {
  it.each([['plain', plain], ['boards', boards]] as const)('on a %s surface: the shadow goes whole, with no dark block inside the zone', (_name, surface) => {
    const scene = run({ surface });
    expect(scene.count((x, y) => shadow(x, y) < 0.93)).toBeGreaterThan(700);
    expect(scene.count((x, y) => shadow(x, y) === 1 && (y < 78 || y > 142 || x > 248)), 'clean surface is not followed').toBe(0);
    const clean = raster(surface, 2), cut = scene.compose(false), whole = scene.compose(true);
    // Without following, the source's shadow survives outside the zone and the membrane drags it inward.
    expect(meanTone(clean, 190, 200) - meanTone(cut.pixels, 190, 200)).toBeGreaterThan(20);
    expect(meanTone(clean, 180, 190) - meanTone(cut.pixels, 180, 190)).toBeGreaterThan(8);
    expect(Math.abs(meanTone(clean, 190, 200) - meanTone(whole.pixels, 190, 200))).toBeLessThan(4);
    expect(Math.abs(meanTone(clean, 180, 190) - meanTone(whole.pixels, 180, 190))).toBeLessThan(4);
    expect(whole.measurements.followedShadowPixels).toBe(scene.followed.pixels);
  }, 30_000);

  it('a shadow that continues under a product is followed up to it and never onto it', () => {
    const product = (x: number, y: number) => inside({ x: 205, y: 60, w: 12, h: 110 }, x, y);
    const scene = run({ protect: product, source: (x, y) => inside(CORE, x, y) ? 235 : (product(x, y) ? 120 : 170) * shadow(x, y),
      reply: (x, y) => product(x, y) ? 120 : 170 });
    expect(scene.count((x, y) => x < 205 && shadow(x, y) < 0.9)).toBeGreaterThan(300);
    expect(scene.count(product)).toBe(0);
    expect(scene.changed(scene.compose(true).pixels, product)).toBe(0);
    // An allowance that covers the product by mistake changes nothing: protection wins.
    const wide = followLiftedShadow({ source: scene.source, generated: scene.generated, zone: scene.zone,
      follow: new Uint8Array(N).fill(255), protectedPixels: plane(product), width: W, height: H });
    expect(wide.followed!.some((value, i) => value && product(i % W, Math.floor(i / W)))).toBe(false);
  }, 30_000);

  it('a neighbour keeps its own shadow where the two shadows meet', () => {
    // The other object's shadow comes from the right and meets the target's; the reply kept it.
    const other = (x: number, y: number) => y < 85 || y > 135 || x < 215 ? 1 : 1 - 0.4 * Math.min(1, (x - 214) / 25);
    const scene = run({ source: (x, y) => inside(CORE, x, y) ? 235 : 170 * shadow(x, y) * other(x, y), reply: (x, y) => 170 * other(x, y) });
    expect(scene.count((x, y) => x < 210 && shadow(x, y) < 0.9)).toBeGreaterThan(300);
    expect(scene.count(x => x > 248)).toBe(0);
    const whole = scene.compose(true);
    expect(scene.changed(whole.pixels, x => x > 255)).toBe(0);
  }, 30_000);

  it('a dark object beside the target that the reply repainted is not taken for shadow, grey on grey', () => {
    const box = (x: number, y: number) => inside({ x: 196, y: 80, w: 50, h: 60 }, x, y);
    const scene = run({ source: (x, y) => inside(CORE, x, y) ? 235 : box(x, y) ? 62 : 170 * shadow(x, y) });
    expect(scene.count((x, y) => inside({ x: 200, y: 84, w: 42, h: 52 }, x, y))).toBe(0);
    const tinted = run({ source: (x, y) => inside(CORE, x, y) ? 235 : box(x, y) ? [150, 60, 40] : 170 * shadow(x, y) });
    expect(tinted.count((x, y) => inside({ x: 200, y: 84, w: 42, h: 52 }, x, y))).toBe(0);
  }, 30_000);

  it('a reply that relit the whole picture, or lifted nothing, moves no zone edge', () => {
    expect(run({ reply: () => 188 }).followed, 'the surround rose too').toEqual({ followed: null, pixels: 0, relit: null, stopped: FOLLOW_STOP.relit });
    expect(run({ reply: (x, y) => 170 * shadow(x, y) }).followed.stopped, 'the shadow was kept').toBe(FOLLOW_STOP.nothingChanged);
    const darker = run({ source: (x, y) => inside(CORE, x, y) ? 235 : 170, reply: (x, y) => 170 * shadow(x, y) });
    expect(darker.followed.followed, 'a new shadow is not a lifted one').toBeNull();
  });

  it('a hard-edged shadow on grain is followed to its tip; one that light alone cannot explain is not', () => {
    // A spoon's shadow: an even dark blade with a sharp rim, running out of the zone onto wood.
    const blade = (x: number, y: number) => x >= 170 && x < 236 && Math.abs(y - 110) < 16 * (236 - x) / 66 + 4;
    const wood = (x: number, y: number) => 150 + 12 * Math.sin(y / 1.6 + Math.sin(x / 19)) + (y % 23 < 2 ? -20 : 0);
    const spoon = (light: readonly [number, number, number]): Tone => (x, y) => inside(CORE, x, y) ? 235
      : light.map(v => wood(x, y) * (blade(x, y) ? v : 1)) as unknown as readonly [number, number, number];
    const scene = run({ surface: wood, source: spoon([0.5, 0.5, 0.5]) });
    const outside = plane((x, y) => blade(x, y) && x >= 192).reduce((n, v) => n + (v ? 1 : 0), 0);
    expect(scene.count((x, y) => blade(x, y) && x >= 192)).toBeGreaterThan(0.95 * outside);
    expect(scene.count((x, y) => Math.abs(y - 110) > 32)).toBe(0);
    // Sunlight taken away leaves bluer light: still one light.
    expect(run({ surface: wood, source: spoon([0.47, 0.5, 0.53]) }).count(x => x >= 192)).toBeGreaterThan(0.9 * outside);
    expect(run({ surface: wood, source: spoon([0.35, 0.6, 0.7]) }).followed.stopped, 'a tinted thing is not a shadow').toBe(FOLLOW_STOP.tinted);
    // The same darkness with another surface in it is a dark object, though its tone and colour fit a shadow exactly.
    const other = (x: number, y: number) => 150 + 16 * Math.sin(x / 1.7 + Math.sin(y / 13));
    expect(run({ surface: wood, source: (x, y) => inside(CORE, x, y) ? 235 : blade(x, y) ? other(x, y) * 0.5 : wood(x, y) }).followed.stopped, 'another texture').toBe(FOLLOW_STOP.otherSurface);
  }, 30_000);

  it('leaves a region alone when it got darker too, changed by two lights, was too dark to read, or does not touch the zone', () => {
    const wood = (x: number, y: number) => 150 + 12 * Math.sin(y / 1.6 + Math.sin(x / 19)), band = (x: number, y: number) => Math.abs(y - 110) < 18;
    const reply = (light: (x: number, y: number) => readonly [number, number, number] | null): Tone => (x, y) => {
      const lit = light(x, y);
      return inside(CORE, x, y) ? 235 : lit ? lit.map(v => wood(x, y) * v) as unknown as readonly [number, number, number] : wood(x, y);
    };
    const even = (v: number) => [v, v, v] as const, followed = (light: Parameters<typeof reply>[0]) => run({ surface: wood, source: reply(light) }).followed.stopped;
    const shade = (x: number, y: number, to = 240) => x >= 170 && x < to && band(x, y);
    expect(followed((x, y) => shade(x, y) ? even(0.5) : null), 'the same shadow, plain').toBeNull();
    expect(followed((x, y) => shade(x, y, 225) ? even(0.6) : x >= 225 && x < 245 && band(x, y) ? even(1.4) : null), 'part of it got darker').toBe(FOLLOW_STOP.darker);
    expect(followed((x, y) => !shade(x, y) ? null : x < 215 ? [0.4, 0.5, 0.62] : [0.62, 0.5, 0.4]), 'warm light here, cool light there').toBe(FOLLOW_STOP.mixedLight);
    expect(followed((x, y) => shade(x, y) ? even(0.25) : null), 'too dark to read its colour').toBe(FOLLOW_STOP.tooDark);
    expect(followed((x, y) => x >= 205 && x < 250 && band(x, y) ? even(0.5) : null), 'another shadow, apart from the zone').toBe(FOLLOW_STOP.nothingChanged);
  }, 30_000);

  it('a shadow that runs into a repainted object is left alone with it, not followed up to a guess', () => {
    const box = (x: number, y: number) => inside({ x: 212, y: 70, w: 40, h: 80 }, x, y);
    expect(run({ source: (x, y) => inside(CORE, x, y) ? 235 : box(x, y) ? [120, 70, 60] : 170 * shadow(x, y) }).count(box)).toBe(0);
  });

  it('is byte-identical to today without an allowance, and when there is nothing to follow', () => {
    const still = run({ source: (x, y) => inside(CORE, x, y) ? 235 : 170 });
    expect(still.compose(true).pixels).toEqual(still.compose(false).pixels);
  }, 30_000);
});

describe('a reply whose colours drifted', () => {
  // A reply comes back a few levels off, unevenly and by channel. The decision must not depend on it, either way.
  const DRIFTS = [[0, 0, 0], [-0.5, -1.5, -3], [3, 1, -2], [-3, -3, -3], [2.5, 3, 3]] as const;
  const wood = (x: number, y: number) => 150 + 12 * Math.sin(y / 1.6 + Math.sin(x / 19)) + (y % 23 < 2 ? -20 : 0);
  const blade = (x: number, y: number) => x >= 170 && x < 236 && Math.abs(y - 110) < 26;
  const drifted = (tone: (x: number, y: number) => number, by: readonly [number, number, number]): Tone => (x, y) =>
    by.map(v => tone(x, y) + v + 1.2 * Math.sin(x / 70 + v) * Math.cos(y / 60)) as unknown as readonly [number, number, number];
  const lit = (light: number, surface = wood) => (x: number, y: number) => inside(CORE, x, y) ? 235 : blade(x, y) ? surface(x, y) * light : wood(x, y);

  it.each(DRIFTS)('follows the same shadow at %d %d %d', (...by) => {
    const scene = run({ source: lit(0.5), reply: drifted(wood, by) });
    expect(scene.count((x, y) => blade(x, y) && x >= 192)).toBeGreaterThan(0.95 * 44 * 51);
    expect(scene.count((_x, y) => Math.abs(y - 110) > 34), 'ground that only drifted').toBe(0);
  }, 30_000);

  it.each(DRIFTS)('still refuses a neighbour that got darker, was repainted, or was erased at %d %d %d', (...by) => {
    const stopped = (source: Tone, reply: (x: number, y: number) => number = wood) => run({ source, reply: drifted(reply, by) }).followed.stopped;
    const plainSource: Tone = (x, y) => inside(CORE, x, y) ? 235 : wood(x, y), box = (x: number, y: number) => x >= 196 && x < 250 && Math.abs(y - 110) < 30;
    expect(stopped(plainSource, (x, y) => wood(x, y) * (blade(x, y) ? 0.9 : 1)), 'darker').not.toBeNull();
    expect(stopped(lit(0.6), (x, y) => wood(x, y) * (x >= 225 && x < 236 && blade(x, y) ? 0.5 : 1)), 'half lifted, half darkened').not.toBeNull();
    expect(stopped((x, y) => box(x, y) ? [150, 60, 40] : plainSource(x, y)), 'a coloured box').not.toBeNull();
    const weave = (x: number, y: number) => 150 + 30 * Math.sin(x / 1.7) * Math.sin(y / 1.9);
    expect(stopped(lit(0.5, weave)), 'a dark thing with its own weave').toBe(FOLLOW_STOP.otherSurface);
    expect(stopped(lit(0.5, () => 150)), 'a smooth dark thing on grain').toBe(FOLLOW_STOP.otherSurface);
  }, 30_000);

  it('follows a shadow whose ground the model drew anew with the same kind of grain, and not with another kind', () => {
    const grain = (x: number, y: number) => 150 + 12 * Math.sin((y + 5) / 1.6 + Math.sin((x + 40) / 13) * 2);
    const again = (to: (x: number, y: number) => number) => run({ surface: (x, y) => 150 + 12 * Math.sin(y / 1.6 + Math.sin(x / 19)),
      source: (x, y) => inside(CORE, x, y) ? 235 : (150 + 12 * Math.sin(y / 1.6 + Math.sin(x / 19))) * (wide(x, y) ? 0.5 : 1),
      reply: (x, y) => wide(x, y) ? to(x, y) : 150 + 12 * Math.sin(y / 1.6 + Math.sin(x / 19)) }).followed;
    const wide = (x: number, y: number) => x >= 170 && x < 270 && Math.abs(y - 110) < 50;
    expect(again(grain).pixels, 'redrawn grain').toBeGreaterThan(5000);
    expect(again(() => 150).stopped, 'smeared flat').toBe(FOLLOW_STOP.otherSurface);
    expect(again((x, y) => 150 + 40 * Math.sin(y / 1.6 + x / 3)).stopped, 'much rougher').toBe(FOLLOW_STOP.otherSurface);
  }, 30_000);

  it('measures the drift outside the zone only, and does not take a wide faint shadow for it', () => {
    const source = raster((x, y) => x > 180 ? 130 : 140 + (y % 9), 1), reply = raster((x, y) => [138 + y % 9, 142 + y % 9, x > 180 ? 140 : 140 + y % 9], 1);
    const zone = plane((x, y) => inside(ZONE, x, y)), drift = measureReplyDrift({ source: raster(() => 140, 1), generated: raster((x, y) => inside(ZONE, x, y) ? 20 : [138, 142, 140], 1), zone, width: W, height: H });
    expect(drift.overall.map(v => Math.round(v))).toEqual([-2, 2, 0]);
    expect(Math.round(drift.planes[0]![110 * W + 150]!), 'carried across the zone').toBe(-2);
    const faint = measureReplyDrift({ source, generated: reply, zone, width: W, height: H });
    expect(Math.max(...faint.planes[2]!.map(Math.abs)), 'lifted by 10 on the right').toBeLessThanOrEqual(3.5);
  });
});

describe('a small thing in the shadow that the reply erased', () => {
  // A wide shadow on plain ground with a thing in it; the reply is bare ground. Nobody asked for the thing to go.
  const lit = (x: number, y: number) => x >= 170 && x < 290 && Math.abs(y - 110) < 50;
  const scene = (light: number, thing: (x: number, y: number) => number) => run({ protect: () => false, reply: () => 170,
    source: (x, y) => inside(CORE, x, y) ? 235 : 170 * (lit(x, y) ? light : 1) * thing(x, y) });
  const strokes = (x0: number, ink: number) => (x: number, y: number) => x >= x0 && x < x0 + 24 && Math.abs(y - 110) < 8 && (x - x0) % 6 < 2 ? ink : 1;
  /** Brightness of the strokes against the gaps between them, as a natural log. */
  const contrast = (pixels: Uint8Array, x0: number) => {
    const sums = [0, 0], counts = [0, 0];
    for (let y = 104; y < 116; y++) for (let x = x0; x < x0 + 24; x++) { const n = (x - x0) % 6 < 2 ? 0 : (x - x0) % 6 === 4 ? 1 : -1; if (n >= 0) { sums[n]! += pixels[(y * W + x) * 4]!; counts[n]!++; } }
    return Math.log(sums[0]! / counts[0]! / (sums[1]! / counts[1]!));
  };

  it('stays, faint as it is, while the shadow around it goes', () => {
    const faint = scene(0.6, strokes(225, 0.9)), out = faint.followed.relit!;
    expect(faint.followed.pixels, 'the shadow is followed').toBeGreaterThan(5000);
    expect(contrast(faint.source, 225)).toBeLessThan(-0.08);
    expect(contrast(out, 225) / contrast(faint.source, 225)).toBeGreaterThan(0.6);
    expect(Math.abs(meanTone(out, 260, 270) - 170), 'the ground is lit again').toBeLessThan(3);
  }, 30_000);

  it('stays at the edge of a shallow shadow too', () => {
    const edge = scene(0.85, strokes(264, 0.9)), out = edge.compose(true).pixels;
    expect(edge.followed.pixels).toBeGreaterThan(5000);
    expect(contrast(out, 264) / contrast(edge.source, 264)).toBeGreaterThan(0.6);
  }, 30_000);

  it.each([['dark print', 0.35], ['a pale label', 1.9]] as const)('keeps the whole shadow when it is %s', (_name, ink) => {
    expect(scene(0.6, strokes(225, ink)).followed).toMatchObject({ followed: null, relit: null, stopped: FOLLOW_STOP.changedSpot });
  }, 30_000);
});

describe('no small thing is lost to following', () => {
  const lit = (x: number, y: number) => x >= 170 && x < 290 && Math.abs(y - 110) < 50;
  const scene = (light: number, thing: (x: number, y: number) => number) => run({ reply: () => 170,
    source: (x, y) => inside(CORE, x, y) ? 235 : 170 * (lit(x, y) ? light : 1) * thing(x, y) });
  const at = (p: Uint8Array, x: number, y: number) => Math.log(p[(y * W + x) * 4]!);

  it.each([0.85, 0.7, 0.65, 0.6, 0.5])('faint print at the tip of a shadow of depth %d stays, every stroke', light => {
    const edge = scene(light, (x, y) => x >= 230 && x < 254 && y >= 58 && y < 70 && (x - 230) % 6 < 2 ? 0.9 : 1), out = edge.followed.relit!;
    const stroke = (p: Uint8Array, x0: number) => { let a = 0; for (let y = 58; y < 70; y++) for (const x of [x0, x0 + 1]) a += at(p, x, y) - at(p, x + 3, y); return a; };
    expect(edge.followed.pixels, 'the shadow is followed').toBeGreaterThan(5000);
    for (const x of [230, 236, 242, 248]) expect(stroke(out, x) / stroke(edge.source, x), `stroke at ${x}`).toBeGreaterThan(0.75);
  }, 30_000);

  it.each([['pale', 1.18, 0.7], ['dark', 0.87, 0.7], ['pale', 1.18, 0.6]] as const)('a soft %s mark (%d) deep in a shadow of depth %d stays', (_name, ink, light) => {
    const spot = scene(light, (x, y) => x >= 225 && x < 243 && Math.abs(y - 110) < 9 ? ink : 1), out = spot.followed.relit!;
    const contrast = (p: Uint8Array) => { let a = 0; for (let y = 104; y < 116; y++) for (let x = 228; x < 240; x++) a += at(p, x, y) - at(p, x, y - 26); return a; };
    expect(spot.followed.pixels).toBeGreaterThan(5000);
    expect(contrast(out) / contrast(spot.source)).toBeGreaterThan(0.75);
  }, 30_000);

  it.each([['two lights', [0.4, 0.5, 0.62], [0.62, 0.5, 0.4]], ['a tint', [0.58, 0.58, 0.35], [0.58, 0.58, 0.35]]] as const)('a black channel under a drift does not switch the light rules off: %s', (_name, left, right) => {
    const band = (x: number, y: number) => x >= 170 && x < 240 && Math.abs(y - 110) < 18, patch = (x: number, y: number) => x >= 210 && x < 222 && y >= 104 && y < 116;
    const found = run({ source: (x, y) => inside(CORE, x, y) ? 235 : band(x, y) ? (x < 215 ? left : right).map(v => 170 * v) as unknown as readonly [number, number, number] : 170,
      reply: (x, y) => patch(x, y) ? [255, 255, 0] : [170, 170, 174] }).followed;
    expect([FOLLOW_STOP.tinted, FOLLOW_STOP.mixedLight]).toContain(found.stopped);
  }, 30_000);
});

describe('a composed reply whose colours drifted', () => {
  // The composition takes the drift out inside its checked area before the follower runs, and nowhere else.
  it.each([-7, -5, 5, 7])('follows no clean ground at %d', by => {
    const clean = run({ source: (x, y) => inside(CORE, x, y) ? 235 : 170, reply: () => 170 + by });
    expect((clean.compose(true).measurements as Record<string, number>).followedShadowPixels).toBe(0);
  }, 30_000);

  it.each([-6, -5, 5, 6].flatMap(by => [[by, true], [by, false]] as const))('lights the shadow to the ground around it at %d, soft zone %s', (by, soft) => {
    const scene = run({ reply: () => 170 + by }), out = scene.compose(true, soft);
    expect((out.measurements as Record<string, number>).followedShadowPixels).toBeGreaterThan(700);
    expect(Math.abs(meanTone(out.pixels, 200, 220) - 170)).toBeLessThan(4);
  }, 30_000);

  it('follows the shadow on boards at 5', () => {
    const followed = (by: number) => (run({ surface: boards, reply: (x, y) => boards(x, y) + by }).compose(true).measurements as Record<string, number>).followedShadowPixels!;
    expect(followed(5)).toBeGreaterThan(0.8 * followed(0));
    expect(followed(0)).toBeGreaterThan(700);
  }, 30_000);

  // The composition leaves the drift in on a person, also inside its checked area: that drift is not a lifted shadow.
  it.each([5, 6, 7, -6].flatMap(by => [[by, 1], [by, 4]] as const))('writes nothing on a person beside the shadow at %d, %d bytes a pixel', (by, stride) => {
    const on = (x: number, y: number) => x >= 190 && x < 198 && y >= 75 && y < 145, person = plane(on);
    const scene = run({ source: (x, y) => inside(CORE, x, y) ? 235 : 170 * (x < 190 ? shadow(x, y) : 1), reply: () => 170 + by });
    const out = scene.compose(true, true, [stride === 1 ? person : Uint8Array.from({ length: N * 4 }, (_, p) => person[p >> 2]!)]);
    expect([(out.measurements as Record<string, number>).followedShadowPixels, scene.changed(out.pixels, on)]).toEqual([0, 0]);
  }, 30_000);

  it.each([0, 5])('follows the shadow up to a person it falls on and leaves the person as in the photo, at %d', by => {
    const on = (x: number, y: number) => x >= 206 && x < 214 && y >= 75 && y < 145, scene = run({ reply: () => 170 + by });
    const out = scene.compose(true, true, [plane(on)]);
    expect((out.measurements as Record<string, number>).followedShadowPixels).toBeGreaterThan(400);
    expect(scene.changed(out.pixels, on)).toBe(0);
  }, 30_000);

  it.each([['plain', plain], ['boards', boards]] as const)('writes nothing past the zone on a person at its edge, no shadow, %s at 7', (_name, surface) => {
    const scene = run({ source: (x, y) => inside(CORE, x, y) ? 235 : surface(x, y), reply: (x, y) => surface(x, y) + 7 });
    const on = (x: number, y: number) => x >= 180 && x < 198 && y >= 75 && y < 145, out = scene.compose(true, true, [plane(on)]);
    expect([(out.measurements as Record<string, number>).followedShadowPixels, scene.changed(out.pixels, (x, y) => on(x, y) && x >= 190)]).toEqual([0, 0]);
  }, 30_000);
});

describe('what the receipt says about following', () => {
  it('names the count when a shadow was followed and the rule when none was', () => {
    const followed = run().compose(true).measurements as Record<string, number>;
    expect(followed.followedShadowPixels).toBeGreaterThan(700);
    expect(followed.followedShadowStop).toBeUndefined();
    const kept = run({ source: (x, y) => inside(CORE, x, y) ? 235 : 170 });
    expect(kept.compose(true).measurements).toMatchObject({ followedShadowPixels: 0, followedShadowStop: FOLLOW_STOP.nothingChanged });
    expect(kept.compose(false).measurements, 'nothing was asked for').not.toHaveProperty('followedShadowPixels');
  }, 30_000);
});

describe('removalFollowPlane', () => {
  it('is bounded, and never covers the zone or protection', () => {
    const zone = plane((x, y) => inside(ZONE, x, y)), protect = plane((x, y) => inside({ x: 192, y: 0, w: 6, h: H }, x, y));
    const at = (p: Uint8Array, x: number, y: number) => p[y * W + x]!;
    const allowance = removalFollowPlane(zone, protect, { width: W, height: H }), reach = 128 * W / 1024;
    expect([at(allowance, 150, 110), at(allowance, 194, 110), at(allowance, 110 - reach - 2, 110)]).toEqual([0, 0, 0]);
    expect([at(allowance, 105, 110), at(allowance, 110 - reach + 2, 110)]).toEqual([255, 255]);
  });
});

describe('blendZoneEdgeMembrane', () => {
  it('samples no step where a followed shadow ends, so scattered write pixels there draw no rectangles', () => {
    // Two lone write pixels past the zone, on grain: each differs from its neighbour by texture alone.
    const source = raster(boards, 1), generated = source.slice(), zone = plane((x, y) => inside(ZONE, x, y));
    const lone = [100 * W + 230, 120 * W + 238], settled = new Uint8Array(N);
    for (const i of lone) { zone[i] = 255; settled[i] = 1; generated.fill(90, i * 4, i * 4 + 3); }
    const only = plane(() => false); for (const i of lone) only[i] = 255;
    expect(blendZoneEdgeMembrane(source, generated, only, W, H, 12).edgeSamples).toBeGreaterThan(0);
    expect(blendZoneEdgeMembrane(source, generated, only, W, H, 12, settled)).toEqual({ pixels: generated, edgeSamples: 0 });
    expect(blendZoneEdgeMembrane(source, generated, zone, W, H, 12, settled).edgeSamples, 'the zone keeps its own').toBeGreaterThan(100);
  });

  it('is told which pixels were followed when a removal is composed', () => {
    const scene = run({ surface: boards }), edges = (follow: boolean) => (scene.compose(follow).measurements as Record<string, number>).zoneEdgeMembraneSamples!;
    expect(scene.followed.followed).not.toBeNull();
    expect(edges(true)).toBeLessThan(edges(false));
  });

  it('fades a correction out where the samples run out instead of stopping at their window', () => {
    // A zone 20 levels too bright, whose right half of the top edge is settled: the left half is corrected, then nothing.
    const flat = raster(() => 120, 0), bright = raster(() => 140, 0), zone = plane((x, y) => y >= 60 && y < 200), settled = new Uint8Array(N);
    for (let i = 0; i < N; i++) settled[i] = i % W >= 150 ? 1 : 0;
    const { pixels } = blendZoneEdgeMembrane(flat, bright, zone, W, H, 24, settled), at = (x: number) => pixels[(60 * W + x) * 4]!;
    expect(Math.abs(at(100) - 120), 'meets the photo').toBeLessThanOrEqual(2);
    expect(Math.abs(at(190) - 140), 'left alone').toBeLessThanOrEqual(2);
    let step = 0; for (let x = 101; x < 190; x++) step = Math.max(step, Math.abs(at(x) - at(x - 1)));
    expect(step).toBeLessThanOrEqual(4);
  });
});
