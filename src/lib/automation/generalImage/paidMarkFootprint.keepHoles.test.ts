import { describe, expect, it } from 'vitest';
import { buildRemovalZone, PAID_KEEP_HOLE_FRAME_FRACTION } from './paidMarkFootprint';

// A kept object's segmenter mask leaves holes where things sit on it (crumbs on a plate). Those holes are part of what
// the person asked to keep: the paid zone's halo and relight band must never reach into them (live check 16, mug).
const W = 200, H = 120;
const rect = (x0: number, y0: number, w: number, h: number, mask = new Uint8Array(W * H)) => {
  for (let y = y0; y < y0 + h; y++) mask.fill(255, y * W + x0, y * W + x0 + w);
  return mask;
};
const clear = (mask: Uint8Array, x0: number, y0: number, w: number, h: number) => {
  for (let y = y0; y < y0 + h; y++) mask.fill(0, y * W + x0, y * W + x0 + w);
  return mask;
};
const count = (mask: Uint8Array, test: (i: number) => boolean) => mask.reduce((n, v, i) => n + (v && test(i) ? 1 : 0), 0);
/** Pixels of a frame mask inside `region`, read through the zone's ROI-local crop. */
function zonePixelsIn(zone: NonNullable<ReturnType<typeof buildRemovalZone>>, key: 'zone' | 'protect', region: Uint8Array) {
  let n = 0;
  const { roi } = zone;
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
    if (zone[key][y * roi.width + x] && region[(roi.y + y) * W + roi.x + x]) n++;
  }
  return n;
}

describe('paid removal zone: holes inside kept objects', () => {
  // A plate (kept) whose mask has a 4x4 hole where a crumb lies on it, 6 px from the crumbs being removed on the table.
  const plate = clear(rect(20, 20, 60, 40), 40, 50, 4, 4);
  const plateHole = rect(40, 50, 4, 4);
  const tableCrumbs = rect(40, 66, 3, 3);

  it('red on main: the halo and relight band reach into the hole of a kept object', () => {
    const zone = buildRemovalZone({ width: W, height: H, core: tableCrumbs, plaques: plate, relightPer1024Px: 100 })!;
    expect(zonePixelsIn(zone, 'zone', plateHole), 'no write inside the kept plate').toBe(0);
    expect(zonePixelsIn(zone, 'protect', plateHole), 'the soft zone keeps the hole').toBe(16);
  });

  it('a hole the frame edge closes (a crumb the photo cuts) is kept too', () => {
    const edgePlate = clear(rect(0, 20, 60, 40), 0, 50, 3, 4);
    const hole = rect(0, 50, 3, 4);
    const zone = buildRemovalZone({ width: W, height: H, core: rect(5, 66, 3, 3), plaques: edgePlate, relightPer1024Px: 100 })!;
    expect(zonePixelsIn(zone, 'zone', hole)).toBe(0);
  });

  it('a target inside a protected hole (a sticker on a kept bag) stays writable, byte-identical to before', () => {
    const bag = clear(rect(20, 20, 60, 40), 40, 35, 6, 6);
    const sticker = rect(40, 35, 6, 6);
    const zone = buildRemovalZone({ width: W, height: H, core: sticker, plaques: bag })!;
    expect(zonePixelsIn(zone, 'zone', sticker)).toBe(36);
    expect(count(sticker, () => true)).toBe(36);
  });

  it('an opening larger than a crumb (the table seen through a mug handle) is not filled', () => {
    const limit = Math.floor(PAID_KEEP_HOLE_FRAME_FRACTION * W * H);
    const side = Math.ceil(Math.sqrt(limit)) + 2;
    const mug = clear(rect(20, 10, side + 20, side + 20), 30, 20, side, side);
    const opening = rect(30, 20, side, side);
    const zone = buildRemovalZone({ width: W, height: H, core: rect(32, 22, 3, 3), plaques: mug })!;
    const before = buildRemovalZone({ width: W, height: H, core: rect(32, 22, 3, 3), plaques: mug, keepHoleFrameFraction: 0 })!;
    expect(zonePixelsIn(zone, 'zone', opening)).toBeGreaterThan(9);
    expect(zone.zone).toEqual(before.zone);
    expect(zone.protect).toEqual(before.protect);
  });

  it('with no holes in protection the zone is byte-identical to the unfilled build', () => {
    const solidPlate = rect(20, 20, 60, 40);
    const a = buildRemovalZone({ width: W, height: H, core: tableCrumbs, plaques: solidPlate, relightPer1024Px: 100 })!;
    const b = buildRemovalZone({ width: W, height: H, core: tableCrumbs, plaques: solidPlate, relightPer1024Px: 100, keepHoleFrameFraction: 0 })!;
    expect(a).toEqual(b);
  });
});
