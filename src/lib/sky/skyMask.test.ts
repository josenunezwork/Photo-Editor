import { describe, expect, it, vi } from 'vitest';

import { createNewAdjustmentNode } from '@/engine/ops/registry';
import { createBlankDocument, type Document } from '@/model/Document';
import { createRasterLayer, findLayerById } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';

import { computeSkyMask, type SkyMaskResult } from './skyMask';
import {
  admitSkyMoodKeep,
  alpha8ToFloatMask,
  buildSkyMoodPlan,
  createSkyMoodLayerIds,
  keptSkyMood,
  landMask8,
} from './skyMood';
import { SKY_MOOD_OPTIONS, type SkyMoodId } from './skyMoods';

function setPixel(rgba: Uint8Array, w: number, x: number, y: number, r: number, g: number, b: number): void {
  const o = (y * w + x) * 4;
  rgba[o] = Math.max(0, Math.min(255, Math.round(r)));
  rgba[o + 1] = Math.max(0, Math.min(255, Math.round(g)));
  rgba[o + 2] = Math.max(0, Math.min(255, Math.round(b)));
  rgba[o + 3] = 255;
}

function measureIoU(alpha8: Uint8Array, truth: Uint8Array): { iou: number; fp: number; fn: number } {
  let inter = 0;
  let union = 0;
  let fp = 0;
  let fn = 0;
  for (let i = 0; i < truth.length; i += 1) {
    const pred = alpha8[i]! >= 128;
    const gt = truth[i]! === 1;
    if (pred && gt) inter += 1;
    if (pred || gt) union += 1;
    if (pred && !gt) fp += 1;
    if (!pred && gt) fn += 1;
  }
  return { iou: union > 0 ? inter / union : 1, fp, fn };
}

describe('computeSkyMask on drawn scenes with known edges', () => {
  it('separates sky cleanly from mountains, roof, thin mast, and sky-mirroring water', () => {
    const w = 180;
    const h = 120;
    const rgba = new Uint8Array(w * h * 4);
    const truth = new Uint8Array(w * h);
    const horizon = 64;

    const skyColor = (y: number): [number, number, number] => {
      const t = Math.min(1, y / horizon);
      return [110 + 95 * t, 155 + 55 * t, 222 + 12 * t];
    };

    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        if (y < horizon) {
          const [r, g, b] = skyColor(y);
          setPixel(rgba, w, x, y, r, g, b);
          truth[y * w + x] = 1;
        } else if (y < horizon + 4) {
          // Dark shoreline bank separating sky from water.
          setPixel(rgba, w, x, y, 42, 46, 38);
        } else {
          // Water mirroring the exact sky gradient with subtle horizontal ripples.
          const mirroredY = Math.max(0, horizon - 1 - (y - (horizon + 4)));
          const [r, g, b] = skyColor(mirroredY);
          const ripple = ((y % 2 === 0 ? 1 : -1) * 9) + Math.sin(x * 0.4 + y * 1.1) * 5;
          setPixel(rgba, w, x, y, r * 0.88 + ripple, g * 0.90 + ripple, b * 0.92 + ripple);
        }
      }
    }

    // Sloped dark roof on the left (x = 12..54).
    for (let x = 12; x <= 54; x += 1) {
      const roofTop = 36 + Math.abs(x - 33) * 0.7;
      for (let y = Math.floor(roofTop); y < horizon; y += 1) {
        setPixel(rgba, w, x, y, 52, 46, 44);
        truth[y * w + x] = 0;
      }
    }

    // Rocky mountain with a bright snow patch on the right (x = 110..172).
    for (let x = 110; x <= 172; x += 1) {
      const peak = 22 + Math.abs(x - 142) * 1.15;
      for (let y = Math.floor(peak); y < horizon; y += 1) {
        const isSnow = y > peak + 10 && y < peak + 22 && Math.abs(x - 142) < 10;
        const grain = ((x * 13 + y * 29) % 15) - 7;
        if (isSnow) setPixel(rgba, w, x, y, 224 + grain, 226 + grain, 232 + grain);
        else setPixel(rgba, w, x, y, 88 + grain, 84 + grain, 82 + grain);
        truth[y * w + x] = 0;
      }
    }

    // Thin 2-px dark vertical mast jutting up into sky at x = 84..85.
    for (let y = 14; y < horizon; y += 1) {
      for (let x = 84; x <= 85; x += 1) {
        setPixel(rgba, w, x, y, 36, 38, 42);
        truth[y * w + x] = 0;
      }
    }

    const result = computeSkyMask(rgba, w, h);
    expect(result.hasSky).toBe(true);
    const { iou } = measureIoU(result.alpha8, truth);
    expect(iou).toBeGreaterThan(0.95);

    // Water below the shoreline must never be selected.
    let waterSelected = 0;
    let waterTotal = 0;
    for (let y = horizon + 6; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        waterTotal += 1;
        if (result.alpha8[y * w + x]! >= 64) waterSelected += 1;
      }
    }
    expect(waterSelected / waterTotal).toBeLessThan(0.005);

    // Thin mast stays foreground (excluded from sky).
    let mastSkySum = 0;
    let mastCount = 0;
    for (let y = 18; y < horizon - 4; y += 1) {
      for (let x = 84; x <= 85; x += 1) {
        mastSkySum += result.alpha8[y * w + x]!;
        mastCount += 1;
      }
    }
    expect(mastSkySum / (255 * mastCount)).toBeLessThan(0.25);
  });

  it('takes the clouds with the sky and leaves a white house out', () => {
    const w = 280;
    const h = 190;
    const horizon = 140;
    const rgba = new Uint8Array(w * h * 4);
    const cloudPixels: number[] = [];
    const housePixels: number[] = [];
    // One cloud runs out of the photo at the top, the other floats alone.
    const inCloud = (x: number, y: number) => ([[60, 6, 34], [205, 48, 26]] as const).some(([cx, cy, size]) => {
      const angle = Math.atan2((y - cy) * 1.7, x - cx);
      return Math.hypot(x - cx, (y - cy) * 1.7) < size * (1 + 0.24 * Math.sin(5 * angle + 1) + 0.16 * Math.sin(12 * angle) + 0.1 * Math.sin(23 * angle));
    });
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const grain = ((x * 7 + y * 13) % 5) - 2;
        const isHouse = x >= 96 && x < 158 && y >= 88 && y < horizon + 10;
        if (isHouse) {
          setPixel(rgba, w, x, y, 240 + grain, 240 + grain, 236 + grain);
          housePixels.push(y * w + x);
        } else if (y >= horizon) {
          setPixel(rgba, w, x, y, 74 + grain * 6, 98 + grain * 6, 52 + grain * 4);
        } else if (inCloud(x, y)) {
          setPixel(rgba, w, x, y, 238 + grain, 240 + grain, 244 + grain);
          cloudPixels.push(y * w + x);
        } else {
          const t = y / horizon;
          setPixel(rgba, w, x, y, 88 + 82 * t + grain, 138 + 62 * t + grain, 204 + 24 * t + grain);
        }
      }
    }
    const result = computeSkyMask(rgba, w, h);
    expect(result.hasSky).toBe(true);
    const share = (pixels: readonly number[]) => pixels.filter((i) => result.alpha8[i]! >= 128).length / pixels.length;
    expect(share(cloudPixels)).toBeGreaterThan(0.95);
    expect(share(housePixels)).toBeLessThan(0.02);
  });

  it('ends at a slightly tilted sea of almost the same color', () => {
    const w = 280;
    const h = 190;
    const rgba = new Uint8Array(w * h * 4);
    const truth = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const horizon = 92 + (x - w / 2) * 0.026;
        if (y < horizon) {
          const t = y / 92;
          setPixel(rgba, w, x, y, 150 + 44 * t, 182 + 30 * t, 214 + 14 * t);
          truth[y * w + x] = 1;
        } else {
          const wave = Math.sin(x * 0.31 + y * 1.7) * 6 + Math.sin(x * 0.13 - y * 0.9) * 5;
          setPixel(rgba, w, x, y, 160 + wave, 184 + wave, 200 + wave);
        }
      }
    }
    const result = computeSkyMask(rgba, w, h);
    expect(result.hasSky).toBe(true);
    expect(measureIoU(result.alpha8, truth).iou).toBeGreaterThan(0.97);
  });

  it('includes sky holes between backlit leaves while keeping dark foliage out', () => {
    const w = 160;
    const h = 120;
    const rgba = new Uint8Array(w * h * 4);
    const holePixels: number[] = [];

    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        if (y < 68) {
          setPixel(rgba, w, x, y, 130 + y * 0.8, 172 + y * 0.5, 226);
        } else {
          setPixel(rgba, w, x, y, 56, 70, 44);
        }
      }
    }

    // Dark foliage canopy extending into sky on right half, with enclosed sky holes.
    for (let y = 26; y < 74; y += 1) {
      for (let x = 86; x < 152; x += 1) {
        const dx = (x - 119) / 33;
        const dy = (y - 54) / 28;
        if (dx * dx + dy * dy <= 1) {
          setPixel(rgba, w, x, y, 28, 44, 24);
        }
      }
    }
    // Two enclosed sky pockets between leaves inside the canopy.
    for (const [cx, cy] of [[106, 44], [128, 42]] as const) {
      for (let y = cy - 3; y <= cy + 3; y += 1) {
        for (let x = cx - 3; x <= cx + 3; x += 1) {
          if ((x - cx) ** 2 + (y - cy) ** 2 <= 9) {
            setPixel(rgba, w, x, y, 130 + y * 0.8, 172 + y * 0.5, 226);
            holePixels.push(y * w + x);
          }
        }
      }
    }

    const result = computeSkyMask(rgba, w, h);
    expect(result.hasSky).toBe(true);
    let recovered = 0;
    for (const idx of holePixels) {
      if (result.alpha8[idx]! >= 128) recovered += 1;
    }
    expect(recovered / holePixels.length).toBeGreaterThan(0.75);
  });

  it('leaves no light seam around a dark tree once the sky is darker', () => {
    const w = 480, h = 320;
    // How much of each pixel the leaves cover: a crown of many small round leaves with gaps, above dark ground.
    const cover = new Float32Array(w * h);
    let seed = 7;
    const next = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let leaf = 0; leaf < 620; leaf += 1) {
      const angle = next() * Math.PI * 2, far = Math.sqrt(next());
      const cx = 240 + Math.cos(angle) * far * 95, cy = 140 + Math.sin(angle) * far * 80, radius = 2.5 + next() * 3;
      for (let y = Math.floor(cy - radius - 1); y <= cy + radius + 1; y += 1) for (let x = Math.floor(cx - radius - 1); x <= cx + radius + 1; x += 1) {
        const i = y * w + x;
        cover[i] = Math.max(cover[i]!, Math.min(1, Math.max(0, radius + 0.5 - Math.hypot(x - cx, y - cy))));
      }
    }
    for (let i = 250 * w; i < w * h; i += 1) cover[i] = 1;
    const sky = [236, 228, 214], tree = [28, 34, 24];
    const rgba = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i += 1) {
      const [r, g, b] = sky.map((value, c) => value * (1 - cover[i]!) + tree[c]! * cover[i]!);
      setPixel(rgba, w, i % w, Math.floor(i / w), r!, g!, b!);
    }

    const { alpha8 } = computeSkyMask(rgba, w, h);
    let tooLight = 0, open = 0, missed = 0;
    for (let i = 0; i < w * 250; i += 1) {
      const share = alpha8[i]! / 255;
      const now = rgba[i * 4]! * (1 - share * 0.75);
      const right = sky[0]! * 0.25 * (1 - cover[i]!) + tree[0]! * cover[i]!;
      if (now > right + 25) tooLight += 1;
      if (cover[i] === 0) { open += 1; if (share < 0.5) missed += 1; }
    }
    expect(tooLight).toBeLessThan(w * h * 0.003);
    expect(missed).toBeLessThan(open * 0.003);
  });

  it('produces a soft fringe-free hair edge and excludes a pale shirt', () => {
    const w = 160;
    const h = 120;
    const rgba = new Uint8Array(w * h * 4);
    const horizon = 72;

    // Pale bright overcast sky with gentle Rayleigh top-to-horizon shift.
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        if (y < horizon) {
          const t = y / horizon;
          setPixel(rgba, w, x, y, 212 + 18 * t, 218 + 13 * t, 228 + 3 * t);
        } else {
          const wave = ((x + y * 3) % 7) * 3;
          setPixel(rgba, w, x, y, 128 + wave, 134 + wave, 132 + wave);
        }
      }
    }

    // Person centered at x=80: soft hair circle + pale off-white shirt below shoulders.
    const solidPerson = new Float32Array(256 * 256);
    const hair = new Float32Array(256 * 256);
    const preprocess = { resizedWidth: 256, resizedHeight: 192, padLeft: 0, padTop: 32 };
    const shirtPixels: number[] = [];

    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const dHead = Math.hypot(x - 80, y - 42);
        const mx = Math.min(255, Math.floor((x + 0.5) * 256 / w));
        const my = Math.min(255, Math.floor(32 + (y + 0.5) * 192 / h));
        if (dHead < 17) {
          // Soft 3-px feathered hair boundary.
          const fg = Math.min(1, Math.max(0, (17 - dHead) / 3));
          const o = (y * w + x) * 4;
          const sr = rgba[o]!;
          const sg = rgba[o + 1]!;
          const sb = rgba[o + 2]!;
          setPixel(rgba, w, x, y, sr * (1 - fg) + 52 * fg, sg * (1 - fg) + 38 * fg, sb * (1 - fg) + 30 * fg);
          if (fg > 0.2 && fg < 0.95) hair[my * 256 + mx] = 0.8;
          else if (fg >= 0.95) solidPerson[my * 256 + mx] = 0.9;
        } else if (y >= 56 && Math.abs(x - 80) <= 22) {
          // Pale white shirt touching the sky around the shoulders!
          setPixel(rgba, w, x, y, 232, 231, 229);
          solidPerson[my * 256 + mx] = 0.95;
          if (y < horizon) shirtPixels.push(y * w + x);
        }
      }
    }

    const result = computeSkyMask(rgba, w, h, {
      solidPersonConfidence: solidPerson,
      hairConfidence: hair,
      preprocess,
    });
    expect(result.hasSky).toBe(true);

    // Pale shirt must not be selected as sky.
    let shirtLeaked = 0;
    for (const idx of shirtPixels) {
      if (result.alpha8[idx]! >= 64) shirtLeaked += 1;
    }
    expect(shirtLeaked / Math.max(1, shirtPixels.length)).toBeLessThan(0.02);

    // Soft transition pixels exist along the hair boundary (not a jagged binary halo).
    let softCount = 0;
    for (let y = 22; y <= 60; y += 1) {
      for (let x = 60; x <= 100; x += 1) {
        const a = result.alpha8[y * w + x]!;
        if (a > 12 && a < 243) softCount += 1;
      }
    }
    expect(softCount).toBeGreaterThan(10);
  });

  it('reports no sky on a white indoor wall, warm wall, and uniform studio backdrop', () => {
    const w = 160;
    const h = 120;

    // 1. White indoor wall with slanted floor baseboard & slight downward shadow falloff.
    const whiteWall = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const baseboard = 62 + Math.round((x / w) * 14);
        if (y < baseboard) {
          const v = 234 - Math.round((y / baseboard) * 10);
          setPixel(whiteWall, w, x, y, v, v, v);
        } else {
          setPixel(whiteWall, w, x, y, 168, 134, 98);
        }
      }
    }
    const wallRes = computeSkyMask(whiteWall, w, h);
    expect(wallRes.hasSky).toBe(false);
    expect(wallRes.alpha8.every((v) => v === 0)).toBe(true);

    // 2. Uniform blue studio backdrop (top and bottom share smooth blue).
    const studio = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const inObj = Math.hypot(x - 80, y - 64) < 24;
        if (inObj) setPixel(studio, w, x, y, 220, 140, 60);
        else setPixel(studio, w, x, y, 66, 110, 138);
      }
    }
    expect(computeSkyMask(studio, w, h).hasSky).toBe(false);

    // 3. Warm terracotta indoor portrait wall.
    const terracotta = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        setPixel(terracotta, w, x, y, 174, 112, 82);
      }
    }
    expect(computeSkyMask(terracotta, w, h).hasSky).toBe(false);
  });

  it('reaches smooth golden-peach horizon glow above dark pines without stopping in mid-air', () => {
    const w = 180;
    const h = 120;
    const rgba = new Uint8Array(w * h * 4);
    const horizon = 70;
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const treeTop = horizon - Math.round(Math.max(0, Math.sin(x * 0.35) * 6));
        if (y < treeTop) {
          // Cool alpine blue zenith warming smoothly to luminous peach [250, 208, 184] right above trees.
          const t = y / horizon;
          setPixel(rgba, w, x, y, 128 + 122 * t, 166 + 42 * t, 224 - 40 * t);
        } else {
          const grain = ((x * 7 + y * 13) % 11) - 5;
          setPixel(rgba, w, x, y, 42 + grain, 44 + grain, 34 + grain);
        }
      }
    }
    const res = computeSkyMask(rgba, w, h);
    expect(res.hasSky).toBe(true);
    let peachTotal = 0;
    let peachSelected = 0;
    for (let y = horizon - 14; y < horizon - 6; y += 1) {
      for (let x = 10; x < w - 10; x += 1) {
        peachTotal += 1;
        if (res.alpha8[y * w + x]! >= 128) peachSelected += 1;
      }
    }
    expect(peachSelected / peachTotal).toBeGreaterThan(0.92);
  });

  it('detects overcast gray and golden-hour sunset skies and responds monotonically to strictness', () => {
    const w = 180;
    const h = 120;
    const buildLandscape = (skyAt: (y: number, hor: number) => [number, number, number]) => {
      const rgba = new Uint8Array(w * h * 4);
      const hor = 64;
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const ridge = hor - Math.round(Math.sin(x * 0.25) * 4);
          if (y < ridge) {
            const [r, g, b] = skyAt(y, hor);
            setPixel(rgba, w, x, y, r, g, b);
          } else {
            const grain = ((x * 11 + y * 19) % 13) - 6;
            setPixel(rgba, w, x, y, 36 + grain, 44 + grain, 32 + grain);
          }
        }
      }
      return rgba;
    };

    const overcast = computeSkyMask(
      buildLandscape((y, hor) => {
        const v = 168 + (y / hor) * 22;
        return [v, v + 1, v + 2];
      }),
      w,
      h,
    );
    expect(overcast.hasSky).toBe(true);
    expect(overcast.coverage).toBeGreaterThan(0.45);

    const sunset = computeSkyMask(
      buildLandscape((y, hor) => {
        const t = y / hor;
        return [210 + 35 * t, 155 + 30 * t, 110 + 10 * t];
      }),
      w,
      h,
    );
    expect(sunset.hasSky).toBe(true);
    expect(sunset.coverage).toBeGreaterThan(0.45);

    // Hazy gradient transitioning down toward darker mist: higher strictness selects noticeably less.
    const hazy = buildLandscape((y, hor) => {
      const t = y / hor;
      if (t < 0.72) return [126 + 40 * t, 168 + 24 * t, 224 - 18 * t];
      const u = (t - 0.72) / 0.28;
      return [155 - 62 * u, 185 - 70 * u, 211 - 76 * u];
    });
    const loose = computeSkyMask(hazy, w, h, { strictness: 0.35 });
    const tight = computeSkyMask(hazy, w, h, { strictness: 0.80 });
    expect(loose.hasSky).toBe(true);
    expect(tight.hasSky).toBe(true);
    expect(loose.coverage - tight.coverage).toBeGreaterThan(0.03);
  });

  it('grows night sky through a noisy slow lamp glow, fades softly at the lamp, and keeps walls sharp', () => {
    const w = 220;
    const h = 140;
    const rgba = new Uint8Array(w * h * 4);
    const leftWallX = 48;
    const rightWallX = 180;
    const lampX = 176;
    const lampY = 8;

    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        if (x < leftWallX) {
          // Sharp concrete building on the left with lit office window.
          const isWin = x >= 14 && x <= 34 && y >= 50 && y <= 76;
          if (isWin) setPixel(rgba, w, x, y, 210, 212, 198);
          else setPixel(rgba, w, x, y, 68, 63, 66);
        } else if (x >= rightWallX && y >= 42) {
          // Sharp dark building wall below the street lamp on the right.
          setPixel(rgba, w, x, y, 28, 26, 26);
        } else if (y >= 102) {
          // Dark buildings and wet lit street at the bottom of the canyon.
          const isLight = (x >= 92 && x <= 98 || x >= 128 && x <= 134) && y >= 110 && y <= 118;
          const wet = ((x * 7 + y * 13) % 19) * 3;
          if (isLight) setPixel(rgba, w, x, y, 245, 220, 150);
          else setPixel(rgba, w, x, y, 52 + wet, 42 + wet * 0.8, 36 + wet * 0.6);
        } else {
          // Rainy night sky with grain/rain noise + smooth radial warm street lamp glow.
          const dist = Math.hypot(x - lampX, y - lampY);
          const glow = Math.exp(-(dist * dist) / (2 * 34 * 34));
          const core = Math.exp(-(dist * dist) / (2 * 9 * 9));
          const grain = (((x * 37 + y * 17) % 9) - 4) + (x % 11 === 0 && y % 5 < 3 ? 6 : 0);
          const r = 36 + glow * 85 + core * 130 + grain;
          const g = 35 + glow * 68 + core * 115 + grain;
          const b = 35 + glow * 45 + core * 90 + grain;
          setPixel(rgba, w, x, y, r, g, b);
        }
      }
    }

    const res = computeSkyMask(rgba, w, h);
    expect(res.hasSky).toBe(true);

    // Mid-glow rainy sky (clearly warmed by lamp, well left of the hot core) must stay selected (not cut out).
    let midGlowSum = 0;
    let midGlowN = 0;
    for (let y = 36; y <= 66; y += 1) {
      for (let x = 115; x <= 140; x += 1) {
        midGlowSum += res.alpha8[y * w + x]!;
        midGlowN += 1;
      }
    }
    expect(midGlowSum / (255 * midGlowN)).toBeGreaterThan(0.75);

    // Hot burnt-out lamp core fades smoothly down instead of tinting the bulb.
    expect(res.alpha8[lampY * w + lampX]!).toBeLessThan(64);

    // Transition through the glow from sky toward lamp must have no single-pixel cliff.
    let maxStep = 0;
    for (let x = 100; x < 174; x += 1) {
      const step = Math.abs(res.alpha8[28 * w + x + 1]! - res.alpha8[28 * w + x]!);
      if (step > maxStep) maxStep = step;
    }
    expect(maxStep).toBeLessThan(28);

    // Left concrete building wall and right building wall remain cleanly excluded.
    let leftWallBleed = 0;
    let leftWallN = 0;
    for (let y = 10; y < 95; y += 1) {
      for (let x = 10; x < leftWallX - 4; x += 1) {
        leftWallN += 1;
        if (res.alpha8[y * w + x]! >= 64) leftWallBleed += 1;
      }
    }
    expect(leftWallBleed / leftWallN).toBeLessThan(0.01);

    let rightWallBleed = 0;
    let rightWallN = 0;
    for (let y = 50; y < 98; y += 1) {
      for (let x = rightWallX + 4; x < w - 2; x += 1) {
        rightWallN += 1;
        if (res.alpha8[y * w + x]! >= 64) rightWallBleed += 1;
      }
    }
    expect(rightWallBleed / rightWallN).toBeLessThan(0.01);
  });

  it('softens a non-edge misty sky border widely while keeping a sharp mountain edge crisp', () => {
    const w = 220;
    const h = 140;
    const rgba = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        if (x < 96) {
          // Left half: crisp dark mountain ridge at y = 70.
          if (y < 70) setPixel(rgba, w, x, y, 128, 170, 224);
          else setPixel(rgba, w, x, y, 42, 46, 42);
        } else {
          // Right half: very slow vertical mist gradient fading smoothly from blue sky to dark fog (no edge).
          const t = Math.max(0, Math.min(1, (y - 30) / 86));
          setPixel(rgba, w, x, y, 128 - 96 * t, 170 - 134 * t, 224 - 186 * t);
        }
      }
    }

    const res = computeSkyMask(rgba, w, h);
    expect(res.hasSky).toBe(true);

    // Sharp mountain border on left stays crisp (transition from >220 to <35 in <= 4 px).
    let sharpSpan = 0;
    for (let y = 50; y < 90; y += 1) {
      const a = res.alpha8[y * w + 48]!;
      if (a > 35 && a < 220) sharpSpan += 1;
    }
    expect(sharpSpan).toBeLessThanOrEqual(4);

    // Featureless mist border on right softens widely (intermediate alpha spans >= 10 px, ~4.5%+ of long side).
    let softSpan = 0;
    for (let y = 10; y < h - 10; y += 1) {
      const a = res.alpha8[y * w + 165]!;
      if (a > 20 && a < 235) softSpan += 1;
    }
    expect(softSpan).toBeGreaterThanOrEqual(10);
  });
});

describe('Sky moods', () => {
  /** A photo with sky in its upper half. */
  const photoWithSky = (w: number, h: number) => {
    const photo = createRasterLayer({ id: 'photo-1', name: 'Photo', width: w, height: h });
    const alpha8 = new Uint8Array(w * h).fill(255, 0, w * (h >> 1));
    const sky: SkyMaskResult = {
      hasSky: true,
      alpha8,
      skyMeanRgb: [160, 185, 220],
      horizonMeanRgb: [205, 210, 220],
      coverage: 0.5,
      horizonY: 0.5,
      skyTopY: 0,
      horizonProfile: new Float32Array(256).fill(0.5),
    };
    const base: Document = { ...createBlankDocument(w, h, 'Sky Test'), layers: [photo], activeLayerId: photo.id };
    return { base, sky, land8: landMask8(alpha8) };
  };
  const plan75 = ({ base, sky, land8 }: ReturnType<typeof photoWithSky>, mood: SkyMoodId = 'evening') =>
    buildSkyMoodPlan({ document: base, mood, strength: 0.75, landLight: 0.45, sky, land8, ids: createSkyMoodLayerIds('test-sky') });

  it('puts a sky and a land layer in one group, and one Undo takes everything back', () => {
    const photo = photoWithSky(32, 24);
    const { base, sky, land8 } = photo;
    expect(sky.alpha8.every((v, i) => v + land8[i]! === 255)).toBe(true);

    const plan = plan75(photo);
    const group = findLayerById(plan.after.layers, plan.groupId);
    expect(group).toMatchObject({ type: 'group', blendMode: 'pass-through', hasMask: false, collapsed: false });
    expect(plan.after.activeLayerId).toBe(plan.skyLayerId);
    const children = plan.after.layers.filter((layer) => layer.parentId === plan.groupId);
    expect(children).toHaveLength(2);
    for (const child of children) {
      expect(child).toMatchObject({ type: 'adjustment', hasMask: true, maskEnabled: true });
    }

    const createdMasks = new Set<string>();
    const bridge = {
      createMask: vi.fn((layer: { id: string }) => { createdMasks.add(layer.id); }),
      uploadMaskTopDown: vi.fn(),
      uploadMask: vi.fn(),
      disposeLayer: vi.fn((id: string) => { createdMasks.delete(id); }),
    } as unknown as LayerResourceBridge;

    useEditorStore.getState().setDocument(base);
    useEditorStore.setState({ resourceBridge: bridge });

    const redo = () => {
      for (const mask of plan.masks) {
        const layer = findLayerById(plan.after.layers, mask.layerId)!;
        bridge.createMask(layer, 1);
        bridge.uploadMaskTopDown!(layer.id, mask.width, mask.height, alpha8ToFloatMask(mask.alpha8));
      }
    };
    const undo = () => {
      for (const mask of [...plan.masks].reverse()) bridge.disposeLayer(mask.layerId);
    };

    redo();
    const witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(
      plan.historyLabel,
      base,
      plan.after,
      redo,
      undo,
      [],
      plan.masks.reduce((sum, m) => sum + m.alpha8.byteLength, 0),
    );
    expect(witness).not.toBeNull();
    expect(useEditorStore.getState().document!.layers).toHaveLength(base.layers.length + 3);
    expect(createdMasks.size).toBe(2);

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers).toHaveLength(base.layers.length);
    expect(createdMasks.size).toBe(0);

    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document!.layers).toHaveLength(base.layers.length + 3);
    expect(createdMasks.size).toBe(2);

    // A mood on top of other groups does not land in the one whose layer is chosen.
    const second = plan75({ ...photo, base: plan.after }, 'golden');
    expect(findLayerById(second.after.layers, second.groupId)?.parentId).toBeNull();
  });

  it('changes the mood that was kept instead of laying a second one on it, as long as that one shows', () => {
    const { base, sky, land8 } = photoWithSky(32, 24);
    const input = { sky, land8, strength: 0.5, landLight: 0, ids: createSkyMoodLayerIds() };
    const first = buildSkyMoodPlan({ ...input, document: base, mood: 'evening' }).after;
    // Then a person worked on: another adjustment for the sky, and a layer on top.
    const own = createNewAdjustmentNode('curves');
    const text = createRasterLayer({ id: 'text-1', name: 'Text', width: 8, height: 8 });
    const worked: Document = {
      ...first,
      layers: [...first.layers.map((layer) => (layer.id === input.ids.skyLayerId ? { ...layer, effects: [...layer.effects, own] } : layer)), text],
    };

    const kept = keptSkyMood(worked)!;
    expect(kept.under.layers).toEqual(base.layers);
    expect(kept.choice).toEqual({ mood: 'evening', strength: 0.5, landLight: 0 });

    const next = buildSkyMoodPlan({ ...input, document: worked, mood: 'golden', landLight: 1, kept });
    expect(next.masks).toEqual([]);
    expect(next.after.layers.map((layer) => layer.id)).toEqual(worked.layers.map((layer) => layer.id));
    expect(findLayerById(next.after.layers, kept.groupId)!.name).not.toBe(findLayerById(first.layers, kept.groupId)!.name);
    const types = (document: Document) => findLayerById(document.layers, input.ids.skyLayerId)!.effects.map((node) => node.type);
    expect(types(next.after)).toEqual(types(worked));
    expect(keptSkyMood(next.after)!.choice).toEqual({ mood: 'golden', strength: 0.5, landLight: 1 });

    // Opening a file renews the ids of its layers.
    const renewed = (id: string) => `new-${id}`;
    const opened = next.after.layers.map((layer) => ({
      ...layer, id: renewed(layer.id), parentId: layer.parentId && renewed(layer.parentId), effects: [...layer.effects],
    }));
    expect(keptSkyMood({ ...next.after, layers: opened })).toMatchObject({ groupId: renewed(kept.groupId), choice: { mood: 'golden' } });

    const hidden = worked.layers.map((layer) => (layer.id === kept.groupId ? { ...layer, visible: false } : layer));
    expect(keptSkyMood({ ...worked, layers: hidden })).toBeNull();

    // A legacy renamed Sky group without a choice-encoded horizon id still falls back to evening.
    const legacy = first.layers.map((layer) => ({
      ...layer,
      name: layer.id === kept.groupId ? 'Custom Sky Group' : layer.name,
      effects: layer.effects.map((node) => (node.area ? { ...node, area: { ...node.area, id: 'horizon-legacy' } } : node)),
    }));
    expect(keptSkyMood({ ...first, layers: legacy })?.choice.mood).toBe('evening');
  });

  it('recovers chosen sky sliders after reopening without the in-memory choice cache', () => {
    const { base, sky, land8 } = photoWithSky(32, 24);
    const plan = buildSkyMoodPlan({
      document: base, sky, land8, mood: 'golden', strength: 0.35, landLight: 0.8, ids: createSkyMoodLayerIds(),
    });
    // Simulate reopening in a fresh session: renewed layer ids and a fresh area id suffix absent from the in-memory cache.
    const reopened: Document = {
      ...plan.after,
      layers: plan.after.layers.map((layer) => ({
        ...layer,
        id: `reopened-${layer.id}`,
        parentId: layer.parentId ? `reopened-${layer.parentId}` : null,
        effects: layer.effects.map((node) => (node.area
          ? { ...node, area: { ...node.area, id: `${node.area.id}-reopened` } }
          : node)),
      })),
    };
    expect(keptSkyMood(reopened)?.choice).toEqual({ mood: 'golden', strength: 0.35, landLight: 0.8 });

    // Preview slider drags reuse a single horizon area instead of allocating a new mask per step.
    const previewA = buildSkyMoodPlan({ document: base, mood: 'golden', strength: 0.2, landLight: 0.3, sky, land8, ids: createSkyMoodLayerIds('p'), preview: true });
    const previewB = buildSkyMoodPlan({ document: base, mood: 'evening', strength: 0.9, landLight: 0.7, sky, land8, ids: createSkyMoodLayerIds('p'), preview: true });
    const areaOf = (doc: Document) => doc.layers.flatMap((layer) => layer.effects).find((node) => node.area)?.area;
    expect(areaOf(previewA.after)).toBe(areaOf(previewB.after));
  });

  it('fits on a 24-megapixel photo in the browser, and says so before it takes memory when a photo is too large', () => {
    const admits = (w: number, h: number) => {
      const photo = photoWithSky(w, h);
      return admitSkyMoodKeep({ beforeDocument: photo.base, plan: plan75(photo), historyBytes: 0 }).admitted;
    };
    expect(admits(6000, 4000)).toBe(true);
    // 18 bytes a pixel of 1 GiB: 8 for the photo, 4 for each of the two masks, 1 for each mask that Undo keeps.
    expect(admits(10000, 7000)).toBe(false);
  });

  it.each([[0, 0, 0], [255, 255, 255], [255, 120, 0]] as const)('gives numbers the adjustments can use for a sky of %i, %i, %i', (...color) => {
    const photo = photoWithSky(32, 24);
    for (const { id } of SKY_MOOD_OPTIONS) {
      const plan = plan75({ ...photo, sky: { ...photo.sky, skyMeanRgb: color, horizonMeanRgb: color } }, id);
      for (const node of plan.after.layers.flatMap((layer) => layer.effects)) {
        for (const [name, value] of Object.entries(node.params)) {
          if (typeof value === 'number') expect(value, `${id} ${node.type} ${name}`).toSatisfy(Number.isFinite);
        }
      }
    }
  });
});
