import { describe, expect, it } from 'vitest';
import { segmentBusySceneSubject } from './busySceneCutout';
import { joinObjectParts, type ObjectPartsGrid, type PartDecision } from './pointObjectParts';

type Rgb = readonly [number, number, number];

function scene(width = 300, height = 220, background: Rgb = [150, 120, 90]) {
  const data = new Uint8Array(width * height * 4);
  const paint = (inside: (x: number, y: number) => boolean, rgb: Rgb) => {
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (!inside(x, y)) continue;
        const p = (y * width + x) * 4;
        data[p] = rgb[0];
        data[p + 1] = rgb[1];
        data[p + 2] = rgb[2];
        data[p + 3] = 255;
      }
    }
  };
  paint(() => true, background);
  const pick = (x: number, y: number) => {
    const result = segmentBusySceneSubject({ width, height, data }, null, { point: { x: x / width, y: y / height } });
    if (result?.status !== 'cutout') throw new Error('no outline');
    return (px: number, py: number) => result.alpha[py * width + px]! >= 128;
  };
  return { paint, pick };
}

const WHITE: Rgb = [236, 236, 232];
const BLUE: Rgb = [70, 120, 200];
const BRASS: Rgb = [176, 132, 52];

describe('joinObjectParts through the point segmenter', () => {
  it('joins a part in another colour that the clicked part wraps (an insert, a sole, a lit rim)', () => {
    // The backdrop is closer in colour to the white body than the dark insert is, as carpet is to a shoe's upper.
    const s = scene(300, 220, [176, 170, 160]);
    // A white body with a notch in its lower edge, and a dark blue insert filling the notch.
    s.paint((x, y) => x >= 90 && x < 210 && y >= 50 && y < 170, WHITE);
    s.paint((x, y) => x >= 120 && x < 180 && y >= 110 && y < 170, [40, 60, 140]);
    const at = s.pick(110, 80);
    expect(at(110, 80)).toBe(true);
    expect(at(150, 140)).toBe(true);
    expect(at(40, 190)).toBe(false);
  });

  it('joins a crisp arm that meets the clicked part at a narrow joint', () => {
    const s = scene(300, 220, [214, 196, 170]);
    s.paint((x, y) => (x - 190) ** 2 + (y - 80) ** 2 <= 34 ** 2, WHITE);
    // A brass arm leaving the shade at one point and running down-left, clear of the frame.
    s.paint((x, y) => x >= 100 && x < 160 && y >= 77 && y < 85, BRASS);
    s.paint((x, y) => x >= 100 && x < 108 && y >= 77 && y < 180, BRASS);
    const at = s.pick(195, 70);
    expect(at(195, 70)).toBe(true);
    expect(at(130, 81)).toBe(true);
    expect(at(104, 160)).toBe(true);
    expect(at(60, 40)).toBe(false);
  });

  it('leaves out a neighbour that shares only the clicked object\'s silhouette (a box behind a shoe)', () => {
    const s = scene();
    s.paint((x, y) => x >= 150 && x < 260 && y >= 30 && y < 110, BLUE);
    s.paint((x, y) => x >= 70 && x < 200 && y >= 100 && y < 170, WHITE);
    const at = s.pick(120, 140);
    expect(at(120, 140)).toBe(true);
    expect(at(230, 60)).toBe(false);
  });

  it('leaves out a product of about the same size touching the clicked one (two boxes side by side on a shelf)', () => {
    const s = scene(240, 180, [255, 255, 255]);
    s.paint((x, y) => y >= 34 && y < 150 && x >= 44 && x < 108, [212, 46, 40]);
    s.paint((x, y) => y >= 34 && y < 150 && x >= 108 && x < 172, [36, 140, 218]);
    const at = s.pick(76, 92);
    expect(at(76, 92)).toBe(true);
    expect(at(140, 92)).toBe(false);
  });

  it('leaves out a separate thing across a gap (a spoon beside a mug)', () => {
    const s = scene();
    s.paint((x, y) => x >= 80 && x < 170 && y >= 60 && y < 170, WHITE);
    s.paint((x, y) => x >= 180 && x < 250 && y >= 150 && y < 160, BRASS);
    const at = s.pick(120, 110);
    expect(at(120, 110)).toBe(true);
    expect(at(220, 155)).toBe(false);
  });
});

describe('joinObjectParts on a grid', () => {
  /** A flat-colour grid whose gradient is the Lab step across two pixels, like the segmenter's working grid. */
  function grid(w: number, h: number, colour: (x: number, y: number) => number): ObjectPartsGrid {
    const sL = new Float32Array(w * h), sA = new Float32Array(w * h), sB = new Float32Array(w * h), grad = new Float32Array(w * h);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) sL[y * w + x] = colour(x, y);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const gx = sL[y * w + Math.min(w - 1, x + 1)]! - sL[y * w + Math.max(0, x - 1)]!;
        const gy = sL[Math.min(h - 1, y + 1) * w + x]! - sL[Math.max(0, y - 1) * w + x]!;
        grad[y * w + x] = Math.hypot(gx, gy);
      }
    }
    return { w, h, sL, sA, sB, grad };
  }

  it('returns the clicked part itself when no neighbour qualifies', () => {
    const w = 60, h = 40;
    const g = grid(w, h, (x, y) => (x >= 20 && x < 40 && y >= 10 && y < 30 ? 90 : 40));
    const part = new Uint8Array(w * h);
    for (let y = 10; y < 30; y += 1) part.fill(1, y * w + 20, y * w + 40);
    const decisions: PartDecision[] = [];
    expect(joinObjectParts(part, g, d => decisions.push(d))).toBe(part);
    expect(decisions.map(d => d.reason)).toEqual(['frame']);
  });

  it('does not join a crisp neighbour that only shares the part\'s silhouette (long seam, not wrapped)', () => {
    const w = 80, h = 50;
    const g = grid(w, h, (x, y) => {
      if (x >= 10 && x < 40 && y >= 25 && y < 42) return 95;
      // Smaller than the part (0.57x) so the seam share, not the size cap, is what refuses it.
      if (x >= 25 && x < 42 && y >= 8 && y < 25) return 60;
      return 30;
    });
    const part = new Uint8Array(w * h);
    for (let y = 25; y < 42; y += 1) part.fill(1, y * w + 10, y * w + 40);
    const decisions: PartDecision[] = [];
    expect(joinObjectParts(part, g, d => decisions.push(d))).toBe(part);
    expect(decisions.map(d => d.reason)).toContain('long-seam');
  });

  it('measures the seam on the one-pixel outline and refuses an equal-size touching neighbour by size', () => {
    const w = 80, h = 50;
    const g = grid(w, h, (x, y) => {
      if (x >= 10 && x < 30 && y >= 10 && y < 40) return 90;
      if (x >= 30 && x < 50 && y >= 10 && y < 40) return 60;
      return 30;
    });
    const part = new Uint8Array(w * h);
    for (let y = 10; y < 40; y += 1) part.fill(1, y * w + 10, y * w + 30);
    const decisions: PartDecision[] = [];
    expect(joinObjectParts(part, g, d => decisions.push(d))).toBe(part);
    const neighbour = decisions.find(d => d.pixels === 600)!;
    // The neighbour meets the part along its 30-pixel left column: a true share of 30 / 96, not the 2x a seed band reads.
    expect(neighbour.seam).toBe(30);
    expect(neighbour.outlinePx).toBe(96);
    expect(neighbour.reason).toBe('too-large');
  });

  it('does not count a smaller neighbour sharing one side as wrapped (true share 0.3, read as 0.6 by a two-pixel band)', () => {
    const w = 80, h = 50;
    const g = grid(w, h, (x, y) => {
      if (x >= 10 && x < 30 && y >= 10 && y < 40) return 90;
      if (x >= 30 && x < 45 && y >= 10 && y < 30) return 60;
      return 30;
    });
    const part = new Uint8Array(w * h);
    for (let y = 10; y < 40; y += 1) part.fill(1, y * w + 10, y * w + 30);
    const decisions: PartDecision[] = [];
    expect(joinObjectParts(part, g, d => decisions.push(d))).toBe(part);
    const neighbour = decisions.find(d => d.pixels === 300)!;
    expect(neighbour.seam).toBe(20);
    expect(neighbour.reason).toBe('long-seam');
  });

  it('does not join a soft-edged patch at a narrow joint (out-of-focus background)', () => {
    const w = 80, h = 50;
    // Part: bright block. Neighbour: a ramp that fades into the background, touching the part at one corner.
    const g = grid(w, h, (x, y) => {
      if (x >= 10 && x < 30 && y >= 10 && y < 30) return 95;
      if (x >= 30 && x < 70 && y >= 26 && y < 36) return 40 + Math.max(0, 18 - Math.abs(y - 31) * 4);
      return 40;
    });
    const part = new Uint8Array(w * h);
    for (let y = 10; y < 30; y += 1) part.fill(1, y * w + 10, y * w + 30);
    expect(joinObjectParts(part, g)).toBe(part);
  });
});
