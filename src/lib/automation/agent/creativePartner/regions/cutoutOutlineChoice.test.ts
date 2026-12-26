import { describe, expect, it } from 'vitest';
import { chooseCutoutOutline } from './cutoutOutlineChoice';

function makePhoto(
  width: number,
  height: number,
  bg: readonly [number, number, number],
  draw: (x: number, y: number) => readonly [number, number, number] | null,
): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const px = draw(x, y) ?? bg;
      const at = (y * width + x) * 4;
      rgba[at] = px[0];
      rgba[at + 1] = px[1];
      rgba[at + 2] = px[2];
      rgba[at + 3] = 255;
    }
  }
  return rgba;
}

describe('chooseCutoutOutline', () => {
  it('keeps the finder soft edge where both outlines agree within a few pixels', () => {
    const w = 120, h = 120;
    const rgba = makePhoto(w, h, [248, 248, 248], (x, y) => {
      const d = Math.hypot(x - 60, y - 60);
      return d <= 32 ? [185, 72, 56] : null;
    });
    const finder = new Uint8Array(w * h);
    const wall = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const d = Math.hypot(x - 60, y - 60);
        // Finder has a smooth 2px anti-aliased edge; wall is a hard binary step.
        finder[y * w + x] = d <= 31 ? 255 : d >= 33 ? 0 : Math.round(((33 - d) / 2) * 255);
        wall[y * w + x] = d <= 32 ? 255 : 0;
      }
    }

    const result = chooseCutoutOutline({ width: w, height: h, rgba, finderAlpha: finder, rawFinderAlpha: finder, wallAlpha: wall });
    // Soft semi-transparent rim pixels from the finder must survive (not be overwritten with hard 0/255).
    let softRim = 0;
    for (let i = 0; i < result.alpha.length; i += 1) {
      if (result.alpha[i]! > 20 && result.alpha[i]! < 235) softRim += 1;
    }
    expect(softRim).toBeGreaterThan(40);
  });

  it('keeps a white shoe sole that the finder kept and the wall way called wall', () => {
    const w = 160, h = 140;
    const rgba = makePhoto(w, h, [250, 250, 250], (x, y) => {
      if (x >= 35 && x < 125 && y >= 35 && y < 85) return [214, 96, 78]; // coral upper
      if (x >= 35 && x < 125 && y >= 85 && y < 105) return [242, 242, 240]; // white sole on white wall
      return null;
    });
    const finder = new Uint8Array(w * h);
    const wall = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const upper = x >= 35 && x < 125 && y >= 35 && y < 85;
        const sole = x >= 35 && x < 125 && y >= 85 && y < 105;
        finder[y * w + x] = upper || sole ? 255 : 0;
        // Classical wall way misclassified the white sole as wall.
        wall[y * w + x] = upper ? 255 : 0;
      }
    }

    const result = chooseCutoutOutline({ width: w, height: h, rgba, finderAlpha: finder, rawFinderAlpha: finder, wallAlpha: wall });
    // Sole center stays solid foreground.
    expect(result.alpha[95 * w + 80]).toBeGreaterThanOrEqual(240);
    // Wall stays background.
    expect(result.alpha[10 * w + 10]).toBe(0);
  });

  it('recovers a pale white upper rim that the wall way kept and the finder dropped', () => {
    const w = 160, h = 160;
    const rgba = makePhoto(w, h, [252, 252, 252], (x, y) => {
      // Top pale rim (dropped by finder) + lower body (kept by finder), both visibly distinct from 252 wall.
      if (x >= 50 && x < 110 && y >= 30 && y < 55) return [236, 236, 236];
      if (x >= 45 && x < 115 && y >= 55 && y < 130) return [218, 214, 210];
      return null;
    });
    const finder = new Uint8Array(w * h);
    const wall = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const rim = x >= 50 && x < 110 && y >= 30 && y < 55;
        const body = x >= 45 && x < 115 && y >= 55 && y < 130;
        finder[y * w + x] = body ? 255 : 0;
        wall[y * w + x] = rim || body ? 255 : 0;
      }
    }

    const result = chooseCutoutOutline({ width: w, height: h, rgba, finderAlpha: finder, rawFinderAlpha: finder, wallAlpha: wall });
    expect(result.modified).toBe(true);
    // Recovered upper pale rim stays solid inside.
    expect(result.alpha[42 * w + 80]).toBeGreaterThanOrEqual(200);
    // Backdrop outside remains clear.
    expect(result.alpha[10 * w + 10]).toBe(0);
  });

  it('rejects a soft cast floor shadow that the wall way kept below the product', () => {
    const w = 160, h = 160;
    const rgba = makePhoto(w, h, [242, 242, 240], (x, y) => {
      if (x >= 50 && x < 110 && y >= 30 && y < 105) return [170, 95, 72]; // mug body
      // Soft neutral cast floor shadow spreading beneath the mug.
      const dx = (x - 85) / 48;
      const dy = (y - 115) / 14;
      const r2 = dx * dx + dy * dy;
      if (r2 < 1) {
        const shade = (1 - r2) * 0.22;
        return [Math.round(242 * (1 - shade)), Math.round(242 * (1 - shade)), Math.round(240 * (1 - shade))];
      }
      return null;
    });
    const finder = new Uint8Array(w * h);
    const wall = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const body = x >= 50 && x < 110 && y >= 30 && y < 105;
        const dx = (x - 85) / 44;
        const dy = (y - 115) / 12;
        const inShadow = dx * dx + dy * dy < 1;
        finder[y * w + x] = body ? 255 : 0;
        wall[y * w + x] = body || inShadow ? 255 : 0;
      }
    }

    const result = chooseCutoutOutline({ width: w, height: h, rgba, finderAlpha: finder, rawFinderAlpha: finder, wallAlpha: wall });
    // Soft cast shadow beneath the foot must NOT be added to the subject outline.
    expect(result.alpha[116 * w + 95]).toBe(0);
    // Product interior stays solid.
    expect(result.alpha[70 * w + 80]).toBe(255);
  });

  it('re-opens a backdrop opening over-filled after finish when raw finder and wall agree it is open', () => {
    const w = 140, h = 140;
    const rgba = makePhoto(w, h, [238, 238, 238], (x, y) => {
      const outer = Math.hypot(x - 70, y - 70) <= 45;
      const hole = Math.hypot(x - 70, y - 70) <= 18;
      return outer && !hole ? [35, 38, 42] : null;
    });
    const rawFinder = new Uint8Array(w * h);
    const wall = new Uint8Array(w * h);
    const overfilled = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const outer = Math.hypot(x - 70, y - 70) <= 45;
        const hole = Math.hypot(x - 70, y - 70) <= 18;
        rawFinder[y * w + x] = outer && !hole ? 255 : 0;
        wall[y * w + x] = outer && !hole ? 255 : 0;
        overfilled[y * w + x] = outer ? 255 : 0;
      }
    }

    const result = chooseCutoutOutline({ width: w, height: h, rgba, finderAlpha: overfilled, rawFinderAlpha: rawFinder, wallAlpha: wall });
    expect(result.modified).toBe(true);
    // Interior opening returns to transparent backdrop.
    expect(result.alpha[70 * w + 70]).toBeLessThan(32);
    // Dark ring stays solid.
    expect(result.alpha[70 * w + 102]).toBeGreaterThanOrEqual(240);
  });

  it('leaves an enclosed mug handle opening open when finder opened it and border-flood wall kept it solid', () => {
    const w = 140, h = 140;
    const rgba = makePhoto(w, h, [242, 232, 222], (x, y) => {
      const body = x >= 25 && x < 85 && y >= 30 && y < 110;
      const handleOuter = Math.hypot((x - 85) / 28, (y - 70) / 30) <= 1 && x >= 82;
      const handleHole = Math.hypot((x - 86) / 16, (y - 70) / 18) <= 1 && x >= 85;
      if (handleHole) return [235, 214, 197]; // warm terracotta bounce light inside handle hole
      if (body || handleOuter) return [168, 92, 64];
      return null;
    });
    const finder = new Uint8Array(w * h);
    const wall = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const body = x >= 25 && x < 85 && y >= 30 && y < 110;
        const handleOuter = Math.hypot((x - 85) / 28, (y - 70) / 30) <= 1 && x >= 82;
        const handleHole = Math.hypot((x - 86) / 16, (y - 70) / 18) <= 1 && x >= 85;
        finder[y * w + x] = (body || handleOuter) && !handleHole ? 255 : 0;
        // Classical border flood-fill cannot reach inside the closed handle loop.
        wall[y * w + x] = body || handleOuter ? 255 : 0;
      }
    }

    const result = chooseCutoutOutline({ width: w, height: h, rgba, finderAlpha: finder, rawFinderAlpha: finder, wallAlpha: wall });
    // Handle hole stays transparent!
    expect(result.alpha[70 * w + 94]).toBe(0);
    // Mug body stays solid.
    expect(result.alpha[70 * w + 55]).toBe(255);
  });

  it('leaves portrait and person-marked outlines untouched', () => {
    const w = 64, h = 64;
    const rgba = new Uint8Array(w * h * 4).fill(240);
    const finder = new Uint8Array(w * h);
    finder.fill(255, 16 * w, 48 * w);
    const wall = new Uint8Array(w * h).fill(255);

    expect(chooseCutoutOutline({ width: w, height: h, rgba, finderAlpha: finder, wallAlpha: wall, hasFace: true }).modified).toBe(false);
    expect(chooseCutoutOutline({ width: w, height: h, rgba, finderAlpha: finder, wallAlpha: wall, guidedByRegion: true }).modified).toBe(false);
  });
});
