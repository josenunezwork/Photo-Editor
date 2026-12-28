// `photos:check --straighten` turns the right way by the measured angle, and a photo that could not be read never passes.
import { describe, expect, it } from 'vitest';
import { answerPhoto, findTwice } from './photoCheck';
import { measurePixels } from './photoCheckMeasure';
import { turnPhoto } from './photoStraighten';

/** A pale wall with a dark shelf and a door, leaning by `degrees` (positive clockwise). */
function wall(degrees: number) {
  const width = 900, height = 640, data = new Uint8Array(width * height * 4).fill(255), lean = degrees * Math.PI / 180, c = Math.cos(lean), s = Math.sin(lean);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    let sum = 0;
    for (const oy of [0.25, 0.75]) for (const ox of [0.25, 0.75]) {
      const dx = x + ox - width / 2, dy = y + oy - height / 2, u = c * dx + s * dy, v = -s * dx + c * dy;
      sum += v > 130 ? 90 : u > 80 && u < 260 && v > -200 ? 130 : 215;
    }
    data.fill(sum / 4, (y * width + x) * 4, (y * width + x) * 4 + 3);
  }
  return { width, height, data };
}

describe('photos:check', () => {
  it.each([3, -2])('straightens a photo that leans %s degrees to within 0.2', (degrees) => {
    const lean = measurePixels(wall(degrees)).lean;
    expect(lean.sure).toBe(true);
    expect(Math.abs(lean.degrees! - degrees)).toBeLessThan(0.2);
    expect(Math.abs(measurePixels(turnPhoto(wall(degrees), -lean.degrees!)).lean.degrees!)).toBeLessThan(0.2);
  });

  it('keeps the color of a half-clear edge when it turns', () => {
    const data = new Uint8Array(64 * 64 * 4);
    for (let i = 0; i < 64 * 64; i += 1) data.set(i % 64 < 32 ? [200, 40, 30, 255] : [0, 0, 0, 0], i * 4);
    const turned = turnPhoto({ width: 64, height: 64, data }, 5).data;
    for (let i = 0; i < turned.length; i += 4) if (turned[i + 3]! > 8) expect(Math.abs(turned[i]! - 200)).toBeLessThan(3);
  });

  it('never lets a file pass that it could not read', () => {
    expect(answerPhoto({ unread: 'decode-failed: invalid JPEG data' }, 1000).answer).toBe('not as it is');
    expect(answerPhoto({ unread: 'too-large' }, 1000).answer).toBe('look');
  });

  it('keeps one of two equal files', () => {
    expect([...findTwice([{ photo: 'b.jpg', sha256: 'x' }, { photo: 'a.jpg', sha256: 'x' }, { photo: 'c.jpg', sha256: 'y' }])]).toEqual([['b.jpg', 'a.jpg']]);
  });
});
