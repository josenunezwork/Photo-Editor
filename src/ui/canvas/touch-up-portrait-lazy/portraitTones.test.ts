import { describe, expect, it } from 'vitest';

import { findSpots, maskOfSpot, readMarks } from './portraitSpots';
import { lookAtSkin, shineOf, tiredEyes, type PhotoPixels } from './portraitTones';
import { matchPatchLightSlope } from './touchUpLayers';
import { planSpeckPatches } from '@/lib/specks/speckPatches';

const SIZE = 320, MIDDLE = SIZE / 2;

/** A round face on clear ground, with a pale shine in its middle, a red spot to the left and a brown mole to the right. */
function face(): { readonly photo: PhotoPixels; readonly coverage: Float32Array } {
  const data = new Uint8Array(SIZE * SIZE * 4), coverage = new Float32Array(SIZE * SIZE);
  for (let y = 0, i = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1, i += 1) {
    if (Math.hypot(x - MIDDLE, y - MIDDLE) > 120) continue;
    const isAt = (cx: number) => Math.hypot(x - cx, y - 200) < 4, shine = 60 * Math.exp(-(((x - MIDDLE) / 18) ** 2 + ((y - 120) / 18) ** 2));
    const [r, g, b] = isAt(110) ? [196, 100, 92] : isAt(210) ? [120, 82, 60] : [200 + shine * 0.7, 152 + shine, 128 + shine];
    data.set([r, g, b, 255], i * 4);
    coverage[i] = 1;
  }
  return { photo: { width: SIZE, height: SIZE, data }, coverage };
}

describe('Touch Up Portrait', () => {
  const { coverage, photo } = face();
  const look = lookAtSkin(photo, { coverage, face: 220, height: SIZE, width: SIZE })!;

  it('takes shine down and leaves the clear ground of a cut-out clear', () => {
    const { most, picture: { columns, data, x, y } } = shineOf(look);
    expect(most).toBeGreaterThan(0.1);
    const covered = Array.from({ length: data.length / 4 }, (_, i) => i).filter((i) => data[i * 4 + 3]);
    expect(covered.length).toBeGreaterThan(100);
    // At this size one pixel of the picture is one of the photo.
    expect(look.step).toBe(1);
    expect(covered.filter((i) => photo.data[((y + Math.floor(i / columns)) * SIZE + x + (i % columns)) * 4 + 3] !== 255)).toEqual([]);
  });

  it.each([
    ['dark skin', [72, 48, 36] as const, [124, 102, 94] as const],
    ['deep dark skin', [58, 38, 28] as const, [110, 92, 84] as const],
  ])('takes forehead shine down on %s without any lightness floor cliff', (_, base, glare) => {
    const data = new Uint8Array(SIZE * SIZE * 4), cov = new Float32Array(SIZE * SIZE);
    for (let y = 0, i = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1, i += 1) {
      if (Math.hypot(x - MIDDLE, y - MIDDLE) > 120) continue;
      const s = Math.exp(-(((x - MIDDLE) / 18) ** 2 + ((y - 120) / 14) ** 2));
      data.set([base[0] + (glare[0] - base[0]) * s, base[1] + (glare[1] - base[1]) * s, base[2] + (glare[2] - base[2]) * s, 255], i * 4);
      cov[i] = 1;
    }
    const darkLook = lookAtSkin({ width: SIZE, height: SIZE, data }, { coverage: cov, face: 220, height: SIZE, width: SIZE })!;
    const { most, picture: { columns, data: pic, x, y } } = shineOf(darkLook);
    expect(most).toBeGreaterThan(0.15);
    const atPeak = pic[((120 - y) * columns + (MIDDLE - x)) * 4]!;
    expect(atPeak).toBeLessThan(235);
  });

  it('leaves a cheekbone its sheen beside an eye, and takes the same light away in the middle of the skin', () => {
    const goes = (atX: number) => {
      const data = new Uint8Array(SIZE * SIZE * 4), cov = new Float32Array(SIZE * SIZE);
      for (let y = 0, i = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1, i += 1) {
        if (Math.hypot(x - MIDDLE, y - MIDDLE) > 140) continue;
        const isEye = Math.hypot((x - 212) / 1.8, y - 160) < 12, s = 70 * Math.exp(-(((x - atX) / 16) ** 2 + ((y - 188) / 13) ** 2));
        data.set(isEye ? [30, 22, 20, 255] : [170 + s * 0.7, 122 + s, 100 + s, 255], i * 4);
        cov[i] = isEye ? 0 : 1;
      }
      const { picture: { columns, data: pic, x, y } } = shineOf(lookAtSkin({ width: SIZE, height: SIZE, data }, { coverage: cov, face: 240, height: SIZE, width: SIZE })!), at = ((188 - y) * columns + atX - x) * 4;
      return pic[at + 3] ? 255 - pic[at + 1]! : 0;
    };
    expect(goes(130)).toBeGreaterThan(25);
    expect(goes(212)).toBeLessThan(goes(130) * 0.6);
  });

  it('marks a red spot by itself, and leaves a mole to the person', () => {
    const spots = findSpots(readMarks(look));
    expect(spots).toHaveLength(1);
    expect(Math.hypot(spots[0]!.x - 110, spots[0]!.y - 200)).toBeLessThan(4);
  });

  it('finds a red spot on dark skin even with a stray pore dip nearby while ignoring a red mark beside non-skin', () => {
    const data = new Uint8Array(SIZE * SIZE * 4), cov = new Float32Array(SIZE * SIZE);
    for (let y = 0, i = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1, i += 1) {
      if (Math.hypot(x - MIDDLE, y - MIDDLE) > 120) continue;
      // Contiguous non-skin gap beside (206, 160) like a nostril/lip edge; true red pimple inside skin at (120, 160).
      if (Math.hypot(x - 216, y - 160) < 7) { data.set([30, 22, 18, 255], i * 4); continue; }
      const isPimple = Math.hypot(x - 120, y - 160) < 3.5, isEdge = Math.hypot(x - 206, y - 160) < 3.5;
      data.set(isPimple || isEdge ? [116, 48, 38, 255] : [86, 56, 42, 255], i * 4);
      cov[i] = x === 127 && y === 160 ? 0.2 : 1;
    }
    const darkLook = lookAtSkin({ width: SIZE, height: SIZE, data }, { coverage: cov, face: 220, height: SIZE, width: SIZE })!;
    const spots = findSpots(readMarks(darkLook));
    expect(spots).toHaveLength(1);
    expect(Math.hypot(spots[0]!.x - 120, spots[0]!.y - 160)).toBeLessThan(4);
  });

  it('lifts dark under-eye rings even where skin cover dipped under the line, while leaving black lashes untouched', () => {
    const data = new Uint8Array(SIZE * SIZE * 4), cov = new Float32Array(SIZE * SIZE);
    for (let y = 0, i = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1, i += 1) {
      if (Math.hypot(x - MIDDLE, y - MIDDLE) > 120) continue;
      const isLash = y >= 134 && y <= 138 && x >= 125 && x <= 195;
      const isRing = Math.abs(y - 150) < 5 && x >= 130 && x <= 190;
      data.set(isLash ? [12, 10, 10, 255] : isRing ? [76, 48, 40, 255] : [115, 78, 60, 255], i * 4);
      cov[i] = isLash || isRing ? 0 : 1;
    }
    const eyeLook = lookAtSkin({ width: SIZE, height: SIZE, data }, { coverage: cov, face: 220, height: SIZE, width: SIZE })!;
    const shade = tiredEyes(eyeLook, [[{ x: 132, y: 150 }, { x: 160, y: 152 }, { x: 188, y: 150 }]]);
    expect(shade).not.toBeNull();
    const at = (x: number, y: number) => shade!.data[((y - shade!.y) * shade!.columns + x - shade!.x) * 4]!;
    expect(at(160, 150)).toBeLessThan(220);
    expect(at(160, 136)).toBe(255);
  });

  it('never writes onto transparent cut-out pixels, outside an active selection, or onto an adjacent brown iris', () => {
    // 1. Half-selected transparent cut-out with warm matted RGB (alpha = 0, coverage = 0) on the left half.
    const cutData = new Uint8Array(SIZE * SIZE * 4), cutCov = new Float32Array(SIZE * SIZE);
    for (let y = 0, i = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1, i += 1) {
      const isRing = Math.abs(y - 150) < 5 && x >= 120 && x <= 210;
      const rgb = isRing ? [76, 48, 40] : [115, 78, 60];
      const inRight = x >= MIDDLE && Math.hypot(x - MIDDLE, y - MIDDLE) <= 120;
      cutData.set([rgb[0]!, rgb[1]!, rgb[2]!, inRight ? 255 : 0], i * 4);
      cutCov[i] = inRight ? (isRing ? 0 : 1) : 0;
    }
    const cutLook = lookAtSkin({ width: SIZE, height: SIZE, data: cutData }, { coverage: cutCov, face: 220, height: SIZE, width: SIZE })!;
    const cutShade = tiredEyes(cutLook, [[{ x: 125, y: 150 }, { x: 160, y: 150 }, { x: 205, y: 150 }]]);
    expect(cutShade).not.toBeNull();
    let transparentWrites = 0;
    for (let v = 0; v < cutShade!.rows; v += 1) for (let u = 0; u < cutShade!.columns; u += 1) {
      const a = cutShade!.data[(v * cutShade!.columns + u) * 4 + 3]!;
      const px = cutShade!.x + u, py = cutShade!.y + v;
      if (a > 0 && cutData[(py * SIZE + px) * 4 + 3]! < 255) transparentWrites += 1;
    }
    expect(transparentWrites).toBe(0);

    // 2. Opaque face with an active selection covering only the right half (x >= MIDDLE).
    const selData = new Uint8Array(SIZE * SIZE * 4), selCov = new Float32Array(SIZE * SIZE), selMask = new Float32Array(SIZE * SIZE);
    for (let y = 0, i = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1, i += 1) {
      if (Math.hypot(x - MIDDLE, y - MIDDLE) > 120) continue;
      const isRing = Math.abs(y - 150) < 5 && x >= 120 && x <= 210;
      selData.set(isRing ? [76, 48, 40, 255] : [115, 78, 60, 255], i * 4);
      const inSel = x >= MIDDLE ? 1 : 0;
      selMask[i] = inSel;
      selCov[i] = inSel && !isRing ? 1 : 0;
    }
    // Check both with explicit `selected` mask (as readPortrait passes) and with only coverage zeroed outside selection.
    for (const passSelected of [selMask, undefined] as const) {
      const selLook = lookAtSkin({ width: SIZE, height: SIZE, data: selData }, { coverage: selCov, face: 220, height: SIZE, width: SIZE, ...(passSelected ? { selected: passSelected } : {}) })!;
      const selShade = tiredEyes(selLook, [[{ x: 125, y: 150 }, { x: 160, y: 150 }, { x: 205, y: 150 }]]);
      expect(selShade).not.toBeNull();
      let outsideSelWrites = 0;
      for (let v = 0; v < selShade!.rows; v += 1) for (let u = 0; u < selShade!.columns; u += 1) {
        const a = selShade!.data[(v * selShade!.columns + u) * 4 + 3]!;
        if (a > 0 && selShade!.x + u < MIDDLE) outsideSelWrites += 1;
      }
      expect(outsideSelWrites).toBe(0);
    }

    // 3. Adjacent brown iris (RGB [78, 46, 32], coverage = 0) 8 px above the drawn under-eye line.
    const irisData = new Uint8Array(SIZE * SIZE * 4), irisCov = new Float32Array(SIZE * SIZE);
    for (let y = 0, i = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1, i += 1) {
      if (Math.hypot(x - MIDDLE, y - MIDDLE) > 120) continue;
      const isIris = Math.hypot(x - 160, y - 142) <= 4;
      const isRing = Math.abs(y - 150) < 3 && x >= 130 && x <= 190;
      irisData.set(isIris ? [78, 46, 32, 255] : isRing ? [84, 54, 44, 255] : [130, 92, 74, 255], i * 4);
      irisCov[i] = isIris ? 0 : 1;
    }
    const irisLook = lookAtSkin({ width: SIZE, height: SIZE, data: irisData }, { coverage: irisCov, face: 220, height: SIZE, width: SIZE })!;
    const irisShade = tiredEyes(irisLook, [[{ x: 132, y: 150 }, { x: 160, y: 150 }, { x: 188, y: 150 }]]);
    expect(irisShade).not.toBeNull();
    const irisAt = ((142 - irisShade!.y) * irisShade!.columns + (160 - irisShade!.x)) * 4;
    expect(irisShade!.data[irisAt + 3]).toBe(0);
    expect(irisShade!.data[irisAt]).toBe(255);

    // 4. Feathered selection (selected = 0.5) scales linearly without squaring, and enclosed eye sclera stays strictly zero.
    const feathData = new Uint8Array(SIZE * SIZE * 4), feathCov = new Float32Array(SIZE * SIZE), feathSel = new Float32Array(SIZE * SIZE);
    for (let y = 0, i = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1, i += 1) {
      if (Math.hypot(x - MIDDLE, y - MIDDLE) > 120) continue;
      const isLashRing = Math.abs(Math.hypot(x - 160, y - 140) - 6) < 2.2;
      const isSclera = Math.hypot(x - 160, y - 140) < 3.5;
      const isRing = Math.abs(y - 151) < 4 && x >= 130 && x <= 190;
      feathData.set(isLashRing ? [18, 14, 12, 255] : isSclera ? [225, 222, 220, 255] : isRing ? [76, 48, 40, 255] : [115, 78, 60, 255], i * 4);
      const sel = x >= 160 ? 1 : 0.5;
      feathSel[i] = sel;
      feathCov[i] = (isLashRing || isRing ? 0 : 1) * sel;
    }
    const feathLook = lookAtSkin({ width: SIZE, height: SIZE, data: feathData }, { coverage: feathCov, face: 220, height: SIZE, width: SIZE, selected: feathSel })!;
    const feathShade = tiredEyes(feathLook, [[{ x: 132, y: 151 }, { x: 160, y: 151 }, { x: 188, y: 151 }]]);
    expect(feathShade).not.toBeNull();
    const scleraAt = ((140 - feathShade!.y) * feathShade!.columns + (160 - feathShade!.x)) * 4;
    expect(feathShade!.data[scleraAt + 3]).toBe(0);
    // Recovered pixel at x=145 (selected=0.5) should get about half the lift of x=175 (selected=1.0), not a quarter.
    const liftAt = (px: number) => 255 - feathShade!.data[((151 - feathShade!.y) * feathShade!.columns + (px - feathShade!.x)) * 4]!;
    expect(liftAt(145)).toBeGreaterThan(liftAt(175) * 0.45);
  });

  it('lifts a slightly warm under-eye ring cleanly without turning green, while restraining a much warmer dark lid', () => {
    const liftFor = (ringRgb: readonly [number, number, number]) => {
      const data = new Uint8Array(SIZE * SIZE * 4), cov = new Float32Array(SIZE * SIZE);
      for (let y = 0, i = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1, i += 1) {
        if (Math.hypot(x - MIDDLE, y - MIDDLE) > 120) continue;
        const isRing = Math.abs(y - 150) < 4 && x >= 130 && x <= 190;
        data.set(isRing ? [...ringRgb, 255] : [185, 132, 92, 255], i * 4);
        cov[i] = 1;
      }
      const warmLook = lookAtSkin({ width: SIZE, height: SIZE, data }, { coverage: cov, face: 220, height: SIZE, width: SIZE })!;
      const shade = tiredEyes(warmLook, [[{ x: 132, y: 150 }, { x: 160, y: 150 }, { x: 188, y: 150 }]]);
      expect(shade).not.toBeNull();
      const at = ((150 - shade!.y) * shade!.columns + (160 - shade!.x)) * 4;
      return [shade!.data[at]!, shade!.data[at + 1]!] as const;
    };
    const [ringR, ringG] = liftFor([116, 80, 56]);
    const [lidR] = liftFor([124, 72, 36]);
    expect(ringR).toBeLessThan(205);
    expect(ringG).toBeGreaterThanOrEqual(ringR - 4);
    expect(lidR).toBeGreaterThan(ringR + 10);
  });

  it('finds a borderline inflamed spot on dark skin even with a single noisy center pixel while ignoring a bright warm pore', () => {
    const data = new Uint8Array(SIZE * SIZE * 4), cov = new Float32Array(SIZE * SIZE);
    for (let y = 0, i = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1, i += 1) {
      if (Math.hypot(x - MIDDLE, y - MIDDLE) > 120) continue;
      const isPimple = Math.hypot(x - 120, y - 160) < 3.5;
      const isBrightWarm = Math.hypot(x - 200, y - 160) < 3.5;
      data.set(isPimple ? [112, 52, 42, 255] : isBrightWarm ? [136, 98, 72, 255] : [102, 72, 54, 255], i * 4);
      cov[i] = 1;
    }
    // Specular single-pixel glint right at the pimple center should not defeat smoothed bloodJumpOf.
    data.set([160, 140, 130, 255], (160 * SIZE + 120) * 4);
    const darkLook = lookAtSkin({ width: SIZE, height: SIZE, data }, { coverage: cov, face: 220, height: SIZE, width: SIZE })!;
    const spots = findSpots(readMarks(darkLook));
    expect(spots).toHaveLength(1);
    expect(Math.hypot(spots[0]!.x - 120, spots[0]!.y - 160)).toBeLessThan(4);
  });

  it('matchPatchLightSlope ignores adjacent dark brows and red lips while preserving flat skin', () => {
    const w = 120, h = 120;
    const spot = { id: 's', x: 60, y: 60, radius: 9 };
    const mask = maskOfSpot(spot, w, h);
    const [plan] = planSpeckPatches([mask], w, h);
    expect(plan).toBeDefined();
    const { h: rh, w: rw } = plan!.rect, { h: sh, w: sw, x: sx, y: sy } = plan!.surround;
    const filled = new Uint8Array(rw * rh * 4);
    for (let i = 0; i < rw * rh; i += 1) filled.set([200, 155, 130, 255], i * 4);

    for (const [label, neighbor] of [
      ['dark brow above', (x: number, y: number): readonly [number, number, number] => (y < 50 ? [30, 22, 18] : [200, 155, 130])],
      ['red lips below', (x: number, y: number): readonly [number, number, number] => (y > 70 ? [175, 70, 68] : [200, 155, 130])],
    ] as const) {
      const surround = new Uint8Array(sw * sh * 4);
      for (let v = 0; v < sh; v += 1) for (let u = 0; u < sw; u += 1) {
        const rgb = neighbor(sx + u, sy + v);
        surround.set([rgb[0], rgb[1], rgb[2], 255], (v * sw + u) * 4);
      }
      const out = matchPatchLightSlope(filled, surround, plan!, [mask]);
      const mid = (Math.floor(rh / 2) * rw + Math.floor(rw / 2)) * 4;
      expect([out[mid], out[mid + 1], out[mid + 2]], label).toEqual([200, 155, 130]);
    }
  });
});
