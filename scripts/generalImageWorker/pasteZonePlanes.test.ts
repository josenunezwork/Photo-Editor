import { describe, expect, it } from 'vitest';
import { buildRemovalZone } from '@/lib/automation/generalImage/paidMarkFootprint';
import { encodePasteZone, PASTE_ZONE, PASTE_ZONE_SHADOW } from '@/lib/automation/generalImage/pasteZone';
import { geminiHardMaskPlane } from './geminiHardMask';
import { tightPasteZone } from './pasteZonePlanes';

type Rgb = readonly [number, number, number];
/** The colour a pixel of the piece shows, given the surface under it (its tone there, its grain) and the piece's cover, 0 to 1. */
type Paint = (surface: Rgb, grain: number, cover: number, x: number) => Rgb;
const SIDE = 1200, RADIUS = 34, CENTRE_Y = 570, TARGET_RIGHT = 700;
const each = (paint: (c: 0 | 1 | 2) => number): Rgb => [paint(0), paint(1), paint(2)];

/** Light falling on the surface: its tone and its grain, times a gain. */
const lit = (gain: Rgb): Paint => (surface, grain, cover) => each(c => (surface[c] + grain) * (1 + cover * (gain[c] - 1)));
/** An object standing in front of the surface, in its own colour, with its own print (levels) and the camera's grain. */
const standing = (colour: Rgb, print: (x: number) => number = () => 0): Paint => (surface, grain, cover, x) => each(c => (1 - cover) * surface[c] + cover * (colour[c] + print(x)) + grain);

/**
 * A target with a measured shadow on an even surface and one round piece to its right, `gap` px away, whose border is `rim`
 * px wide. Says which mask is used and how much of the piece lies under it and under the older, wide one.
 */
function scene(paint: Paint | null, gap: number, rim: number) {
  const source = new Uint8Array(SIDE * SIDE * 4), core = new Uint8Array(SIDE * SIDE), castShadow = new Uint8Array(SIDE * SIDE), piece = new Uint8Array(SIDE * SIDE);
  let seed = 777;
  const noise = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % 7 - 3; };
  for (let y = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++) {
    const i = y * SIDE + x, grain = noise(), light = 165 + 15 * x / SIDE, on = x >= 500 && x < TARGET_RIGHT && y >= 500 && y < 640;
    const shade = 0.4 * Math.max(0, Math.min(1, 0.5 - Math.max(505 - x, x - 694, 600 - y, y - 660) / 10));
    const cover = paint ? Math.max(0, Math.min(1, 0.5 - (Math.hypot(x - TARGET_RIGHT - gap - RADIUS, y - CENTRE_Y) - RADIUS) / rim)) : 0;
    const surface: Rgb = [light, light - 10, light - 25];
    const seen = on ? [200, 40, 50] : (paint && cover ? paint(surface, grain, cover, x) : each(c => surface[c] + grain)).map(value => Math.round(value * (1 - shade)));
    source.set([...seen, 255], i * 4);
    if (on) core[i] = 1;
    else if (shade > 0.01) castShadow[i] = 1;
    else if (cover > 0.25) piece[i] = 1;
  }
  const { roi, zone, shadow } = buildRemovalZone({ width: SIDE, height: SIDE, core, castShadow, solidProduct: null, plaques: null, people: null, relightPer1024Px: 100 })!;
  const mask = new Uint8Array(source.length), labels = new Uint8Array(SIDE * SIDE);
  for (let y = roi.y; y < roi.y + roi.height; y++) for (let x = roi.x; x < roi.x + roi.width; x++) {
    const i = y * SIDE + x, at = (y - roi.y) * roi.width + x - roi.x;
    if (zone[at]) mask.fill(255, i * 4, i * 4 + 4);
    labels[i] = (core[i] ? PASTE_ZONE.target : 0) | (!zone[at] ? 0 : shadow?.[at] ? PASTE_ZONE_SHADOW : PASTE_ZONE.write);
  }
  const window = { x: 0, y: 0, width: SIDE, height: SIDE };
  const planes = tightPasteZone(encodePasteZone(labels, SIDE, SIDE)!, source, mask, window);
  const wide = geminiHardMaskPlane(source, mask, SIDE, SIDE, null, true).rgba, sent = planes ? geminiHardMaskPlane(source, mask, SIDE, SIDE, planes, true).rgba : wide;
  const under = (rgba: Uint8Array) => piece.reduce((sum, on, i) => sum + (on && rgba[i * 4] ? 1 : 0), 0);
  return { source, tight: planes !== null, sent: under(sent), wide: under(wide) };
}

describe('a piece lying apart from a removed object that has a measured shadow', () => {
  it('uses the tight mask on a grainy surface with nothing else on it', () => {
    expect(scene(null, 0, 1).tight).toBe(true);
  }, 60_000);

  it.each([
    ['pale', standing([208, 196, 178])], ['tinted', standing([204, 158, 140])], ['printed', standing([208, 196, 178], x => x % 12 < 6 ? 8 : -8)],
  ] as const)('leaves a %s neighbour with a hard edge out of the mask at 25 and 40 px', (_name, paint) => {
    for (const gap of [25, 40]) {
      const { tight, sent, wide } = scene(paint, gap, 2);
      expect(wide).toBeGreaterThan(250);
      expect({ tight, sent }).toEqual({ tight: true, sent: 0 });
    }
  }, 60_000);

  it('uses the older mask for a dark piece in the same place', () => {
    const { tight, sent, wide } = scene(lit([0.85, 0.85, 0.85]), 25, 20);
    expect(wide).toBeGreaterThan(250);
    expect({ tight, sent }).toEqual({ tight: false, sent: wide });
  }, 60_000);

  // The known limit: light the object threw is left behind, because the photo shows the same thing as for a neighbour.
  // A rule that widens the mask for the light also puts the out-of-focus neighbour under it (docs/adr, pq-apart-patch).
  it.each([
    ['pale light', [1.18, 1.18, 1.18]], ['a red glow', [1.18, 0.97, 0.95]],
  ] as const)('cannot tell %s from an out-of-focus neighbour of that colour, and leaves both out', (_name, gain) => {
    const at = 165 + 15 * (TARGET_RIGHT + 35 + RADIUS) / SIDE, colour = each(c => (at - [0, 10, 25][c]!) * gain[c]);
    const light = scene(lit(gain), 35, 20), neighbour = scene(standing(colour), 35, 20);
    let apart = 0;
    for (let i = 0; i < light.source.length; i++) apart = Math.max(apart, Math.abs(light.source[i]! - neighbour.source[i]!));
    expect(apart).toBeLessThanOrEqual(3); // no more than the surface's own grain
    expect(light.wide).toBeGreaterThan(500);
    expect({ light: [light.tight, light.sent], neighbour: [neighbour.tight, neighbour.sent] }).toEqual({ light: [true, 0], neighbour: [true, 0] });
  }, 60_000);
});
