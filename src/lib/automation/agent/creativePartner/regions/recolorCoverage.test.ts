import { describe, expect, it } from 'vitest';
import { markedPaintCoverage } from './recolorCoverage';

const size = 160;
type Rgb = readonly [number, number, number];

/** A photo with a little grain, so no two neighbouring pixels are the same. */
function photo(paint: (x: number, y: number) => Rgb) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const grain = ((x * 7 + y * 13) % 9) - 4;
    data.set([...paint(x, y).map(v => Math.max(0, Math.min(255, v + grain))), 255], (y * size + x) * 4);
  }
  return { width: size, height: size, data };
}
const mark = (inside: (x: number, y: number) => boolean) => Uint8Array.from({ length: size * size }, (_, i) => inside(i % size, Math.floor(i / size)) ? 255 : 0);
const YELLOW: Rgb = [196, 154, 70], WEAVE: Rgb = [146, 136, 122];
const cover = (sample: ReturnType<typeof photo>, subject: Uint8Array) => {
  const alpha = markedPaintCoverage(sample, subject, () => 0, 156, 170)!;
  return (x: number, y: number) => alpha[y * size + x]!;
};

describe('paint coverage of a marked thing', () => {
  it('takes along the piping the mark missed, and stops softly where the thing ends', () => {
    // A cushion from 40 to 120; the mark starts 4 pixels late on its left side, and its edge is one pixel, a third of it cushion.
    const mixed = YELLOW.map((v, c) => Math.round(WEAVE[c]! + (v - WEAVE[c]!) / 3)) as unknown as Rgb;
    const alpha = cover(photo((x, y) => y < 40 || y >= 120 || x < 39 || x >= 120 ? WEAVE : x === 39 ? mixed : YELLOW), mark((x, y) => x >= 44 && x < 120 && y >= 40 && y < 120));
    for (let y = 50; y < 110; y++) {
      expect(alpha(41, y), `piping at ${y}`).toBeGreaterThan(240);
      expect(alpha(39, y), `edge at ${y}`).toBeGreaterThan(40);
      expect(alpha(39, y), `edge at ${y}`).toBeLessThan(240);
      expect(alpha(35, y), `backdrop at ${y}`).toBe(0);
    }
  });

  it('paints a rim that catches the light, and leaves a glow in the backdrop beside it', () => {
    // Sunlit hem, two pixels wide and as pale as the backdrop is warm, just outside the mark; below, a soft glow runs into it.
    const HEM: Rgb = [250, 240, 214], WARM: Rgb = [150, 128, 100];
    const glow = (x: number, y: number): Rgb => WARM.map(v => Math.round(v * (1 + 0.5 * Math.max(0, 1 - Math.hypot(x - 28, y - 100) / 12)))) as unknown as Rgb;
    const alpha = cover(photo((x, y) => x < 38 || x >= 120 || y < 30 || y >= 130 ? glow(x, y) : x < 40 ? HEM : YELLOW), mark((x, y) => x >= 40 && x < 120 && y >= 30 && y < 130));
    for (let y = 40; y < 120; y++) {
      for (const x of [38, 39]) expect(alpha(x, y), `hem ${x},${y}`).toBeGreaterThan(200);
      for (let x = 20; x < 37; x++) expect(alpha(x, y), `backdrop ${x},${y}`).toBeLessThan(20);
    }
  });

  it('leaves a neighbour of the same colour that the mark stops at', () => {
    const alpha = cover(photo((x, y) => y < 40 || y >= 120 || x < 40 ? WEAVE : YELLOW), mark((x, y) => x >= 40 && x < 90 && y >= 40 && y < 120));
    for (let y = 50; y < 110; y++) for (let x = 90; x < size; x++) expect(alpha(x, y), `${x},${y}`).toBe(0);
    expect(alpha(70, 80)).toBe(255);
  });

  it('fades a glint out of the paint and leaves a large neutral part alone', () => {
    // A white sole along the bottom of the thing, and a small light spot on its upper part.
    const alpha = cover(photo((x, y) => x < 30 || x >= 130 || y < 30 || y >= 130 ? WEAVE : y >= 100 ? [226, 226, 226] : Math.hypot(x - 80, y - 60) < 3 ? [250, 250, 250] : YELLOW),
      mark((x, y) => x >= 30 && x < 130 && y >= 30 && y < 130));
    expect(alpha(80, 60)).toBeLessThan(30);
    expect(alpha(80, 80)).toBe(255);
    expect(alpha(80, 115)).toBe(0);
  });

  it('paints the shaded folds and the pale flecks of a cloth whole', () => {
    // Sage cloth: one half in shade, where threads differ by a few steps only, the other with pale flecks as bright as the cloth gets.
    const SAGE: Rgb = [168, 178, 146];
    const alpha = cover(photo((x, y) => x < 30 || x >= 130 || y < 30 || y >= 130 ? [214, 210, 208]
      : x < 80 ? (x + y) % 3 ? [58, 66, 48] : [62, 68, 53]
      : Math.hypot(x % 16 - 8, y % 16 - 8) < 3 ? [206, 206, 204] : SAGE), mark((x, y) => x >= 30 && x < 130 && y >= 30 && y < 130));
    for (let y = 36; y < 124; y++) for (let x = 36; x < 124; x++) expect(alpha(x, y), `${x},${y}`).toBe(255);
  });
});
