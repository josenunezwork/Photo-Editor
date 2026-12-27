import { describe, expect, it } from 'vitest';

import { detectSurfaceAtPress } from './detectSurface';
import { buildSurfaceLightMaps } from './surfaceLight';
import { projectTrimmedQuadToSourceQuad, trimTransparentArtwork, warpArtworkToCylinder, type RgbaBuffer } from './surfaceMath';

function makePhoto(width: number, height: number, paint: (x: number, y: number) => readonly [number, number, number]): RgbaBuffer {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const [r, g, b] = paint(x, y), p = (y * width + x) * 4;
    data[p] = r; data[p + 1] = g; data[p + 2] = b; data[p + 3] = 255;
  }
  return { width, height, data };
}

describe('Put on a Surface core invariants', () => {
  it('extracts neutral shadow shading without tinting from a colored surface, and strips interior artwork when planarFrameOnly is true', () => {
    const photo = makePhoto(120, 80, (x) => (x < 60 ? [185, 42, 42] : [75, 18, 18]));
    const mask = new Uint8Array(120 * 80).fill(255);
    const maps = buildSurfaceLightMaps(photo, mask, { x: 40, y: 40 }, 100, { isCylinder: false, planarFrameOnly: false });
    const litOff = (40 * 120 + 25) * 4, darkOff = (40 * 120 + 95) * 4;
    // Neutral grayscale: R == G == B everywhere, darker on the shadowed half.
    expect(maps.lightRgba[litOff]).toBe(maps.lightRgba[litOff + 1]);
    expect(maps.lightRgba[litOff]).toBe(maps.lightRgba[litOff + 2]);
    expect(maps.lightRgba[darkOff]).toBe(maps.lightRgba[darkOff + 1]);
    expect(maps.lightRgba[darkOff]!).toBeLessThan(maps.lightRgba[litOff]! - 50);

    // Multi-color framed painting with planarFrameOnly avoids ghosting the dark interior stroke.
    const framed = makePhoto(120, 80, (x, y) => (x > 45 && x < 75 && y > 25 && y < 55 ? [20, 20, 20] : [200, 190, 175]));
    const planar = buildSurfaceLightMaps(framed, mask, { x: 60, y: 40 }, 100, { isCylinder: false, planarFrameOnly: true });
    expect(planar.lightRgba[(40 * 120 + 60) * 4]!).toBeGreaterThan(220);
  });

  it('detects a shaded cylinder, clips wrapped ink cleanly at the cylinder edges, and detects four straight frame edges without misclassifying them as round', () => {
    const cylPhoto = makePhoto(200, 200, (x, y) => {
      const dx = x - 100;
      if (Math.abs(dx) <= 44 && y >= 34 && y <= 166) {
        const nz = Math.sqrt(Math.max(0, 1 - (dx / 44) ** 2));
        const shade = 0.22 + 0.78 * Math.max(0, nz * 0.85 - (dx / 44) * 0.45);
        return [Math.round(50 * shade), Math.round(135 * shade), Math.round(95 * shade)];
      }
      return [225, 222, 215];
    });
    const hit = detectSurfaceAtPress(cylPhoto, { x: 100, y: 100 }, 2, false);
    expect(hit.mode).toBe('cylinder');
    expect(hit.cylinder).not.toBeNull();
    const logo = makePhoto(60, 30, () => [255, 255, 255]);
    const warped = warpArtworkToCylinder(logo, hit.cylinder!, { cx: 0.5, cy: 0.5, scale: 1.5 }, 200, 200, 0);
    expect(warped).not.toBeNull();
    // Pixels outside the cylinder silhouette must stay transparent.
    expect(warped!.bounds.x).toBeGreaterThanOrEqual(52);
    expect(warped!.bounds.x + warped!.bounds.w).toBeLessThanOrEqual(148);

    // Sharp multi-color rectangular poster on a uniform wall: detected as 4 straight edges, not round.
    const posterPhoto = makePhoto(220, 180, (x, y) => (x >= 45 && x <= 175 && y >= 35 && y <= 135
      ? [((x * 3) % 120) + 70, ((y * 5) % 110) + 50, 95] : [235, 232, 226]));
    const frameHit = detectSurfaceAtPress(posterPhoto, { x: 110, y: 85 }, 1.3, true);
    expect(frameHit.mode).toBe('quad');
    expect(frameHit.snappedEdges).toBe(true);
    expect(Math.abs(frameHit.corners[0].x - 45)).toBeLessThanOrEqual(3);
    expect(Math.abs(frameHit.corners[2].x - 175)).toBeLessThanOrEqual(3);
  });

  it('projects trimmed transparent margins back to the full source quad so live text layers keep exact placement', () => {
    const data = new Uint8Array(100 * 60 * 4);
    for (let y = 15; y < 45; y += 1) for (let x = 20; x < 80; x += 1) {
      const p = (y * 100 + x) * 4;
      data[p] = 255; data[p + 1] = 255; data[p + 2] = 255; data[p + 3] = 255;
    }
    const { crop, isOpaqueRect } = trimTransparentArtwork({ width: 100, height: 60, data }, 0);
    expect(isOpaqueRect).toBe(false);
    expect(crop).toEqual({ cropX: 20, cropY: 15, trimmedWidth: 60, trimmedHeight: 30, originalWidth: 100, originalHeight: 60 });
    const projected = projectTrimmedQuadToSourceQuad(crop, [{ x: 100, y: 200 }, { x: 220, y: 200 }, { x: 220, y: 260 }, { x: 100, y: 260 }]);
    expect(projected).not.toBeNull();
    expect(projected![0]).toEqual({ x: 60, y: 170 });
    expect(projected![2]).toEqual({ x: 260, y: 290 });
  });
});
