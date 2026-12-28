import { describe, expect, it } from 'vitest';

import { homographyFromRect, invertHomography, applyHomography } from '@/lib/homography';
import type { Point } from '@/model/types';

import { cleanWarpedPage, detectPageMode } from './pageClean';
import {
  denormalizeCorners,
  detectPageCorners,
  estimatePageShape,
  warpPagePerspective,
  type PageCorners,
} from './pageGeometry';
import type { RgbaImage } from './rgbaImage';

/** Deterministic PRNG so virtual-camera measurements are 100% repeatable. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Projects a 3D rectangle of `(physW, physH)` via a pinhole camera onto `(camW × camH)`. */
function projectPageCorners(opts: {
  readonly camW: number;
  readonly camH: number;
  readonly focal: number;
  readonly physW: number;
  readonly physH: number;
  readonly pitchDeg: number;
  readonly yawDeg: number;
  readonly rollDeg: number;
  readonly tx?: number;
  readonly ty?: number;
  readonly tz: number;
}): readonly [Point, Point, Point, Point] {
  const { camW, camH, focal, physW, physH, pitchDeg, yawDeg, rollDeg, tx = 0, ty = 0, tz } = opts;
  const rx = (pitchDeg * Math.PI) / 180;
  const ry = (yawDeg * Math.PI) / 180;
  const rz = (rollDeg * Math.PI) / 180;
  const [cx, sx] = [Math.cos(rx), Math.sin(rx)];
  const [cy, sy] = [Math.cos(ry), Math.sin(ry)];
  const [cz, sz] = [Math.cos(rz), Math.sin(rz)];

  const halfW = physW * 0.5;
  const halfH = physH * 0.5;
  const local: readonly [number, number][] = [
    [-halfW, -halfH],
    [halfW, -halfH],
    [halfW, halfH],
    [-halfW, halfH],
  ];

  const projected = local.map(([x0, y0]) => {
    // Roll (Z), Pitch (X), Yaw (Y)
    const x1 = x0 * cz - y0 * sz;
    const y1 = x0 * sz + y0 * cz;
    const z1 = 0;

    const x2 = x1;
    const y2 = y1 * cx - z1 * sx;
    const z2 = y1 * sx + z1 * cx;

    const x3 = x2 * cy + z2 * sy + tx;
    const y3 = y2 + ty;
    const z3 = -x2 * sy + z2 * cy + tz;

    return {
      x: camW * 0.5 + (focal * x3) / z3,
      y: camH * 0.5 + (focal * y3) / z3,
    };
  });

  return [projected[0]!, projected[1]!, projected[2]!, projected[3]!];
}

function makeBlankPage(width: number, height: number, fill: readonly [number, number, number] = [245, 243, 238]): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = fill[0];
    data[i * 4 + 1] = fill[1];
    data[i * 4 + 2] = fill[2];
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

function drawRect(
  img: RgbaImage,
  x0: number,
  y0: number,
  w: number,
  h: number,
  color: readonly [number, number, number],
  alpha = 1,
): void {
  const xStart = Math.max(0, Math.floor(x0));
  const yStart = Math.max(0, Math.floor(y0));
  const xEnd = Math.min(img.width, Math.ceil(x0 + w));
  const yEnd = Math.min(img.height, Math.ceil(y0 + h));
  for (let y = yStart; y < yEnd; y += 1) {
    for (let x = xStart; x < xEnd; x += 1) {
      const i = (y * img.width + x) * 4;
      img.data[i] = img.data[i]! * (1 - alpha) + color[0] * alpha;
      img.data[i + 1] = img.data[i + 1]! * (1 - alpha) + color[1] * alpha;
      img.data[i + 2] = img.data[i + 2]! * (1 - alpha) + color[2] * alpha;
    }
  }
}

/** Draws crisp simulated text lines with thin strokes (width `strokePx`) and optional faint backside show-through. */
function drawTextBlock(
  img: RgbaImage,
  x0: number,
  y0: number,
  width: number,
  lines: number,
  lineHeight: number,
  strokePx: number,
  color: readonly [number, number, number],
  alpha = 1,
): void {
  const glyphW = Math.max(4, Math.round(lineHeight * 0.55));
  const glyphH = Math.max(5, Math.round(lineHeight * 0.68));
  for (let line = 0; line < lines; line += 1) {
    const gy = y0 + line * lineHeight;
    for (let gx = x0; gx < x0 + width - glyphW; gx += glyphW + Math.max(2, Math.round(strokePx * 1.4))) {
      // Alternate glyph-like strokes (H, E, L, O shapes) with thin `strokePx` bars.
      const kind = ((Math.round(gx) + line * 7) >>> 0) % 4;
      drawRect(img, gx, gy, strokePx, glyphH, color, alpha);
      if (kind === 0) {
        drawRect(img, gx + glyphW - strokePx, gy, strokePx, glyphH, color, alpha);
        drawRect(img, gx, gy + Math.round(glyphH * 0.45), glyphW, strokePx, color, alpha);
      } else if (kind === 1) {
        drawRect(img, gx, gy, glyphW, strokePx, color, alpha);
        drawRect(img, gx, gy + Math.round(glyphH * 0.45), glyphW * 0.85, strokePx, color, alpha);
        drawRect(img, gx, gy + glyphH - strokePx, glyphW, strokePx, color, alpha);
      } else if (kind === 2) {
        drawRect(img, gx, gy + glyphH - strokePx, glyphW, strokePx, color, alpha);
      } else {
        drawRect(img, gx, gy, glyphW, strokePx, color, alpha);
        drawRect(img, gx + glyphW - strokePx, gy, strokePx, glyphH, color, alpha);
        drawRect(img, gx, gy + glyphH - strokePx, glyphW, strokePx, color, alpha);
      }
    }
  }
}

/** Virtual camera: renders `page` onto a wooden or light desk with angle, yellow uneven light, hand shadow, and sensor noise. */
function photographPage(
  page: RgbaImage,
  cornersPx: readonly [Point, Point, Point, Point],
  camW: number,
  camH: number,
  opts: {
    readonly handShadow?: boolean;
    readonly shadowWidth?: number;
    readonly deskColor?: readonly [number, number, number];
    readonly yellowLight?: boolean;
    readonly noiseSigma?: number;
    readonly showThrough?: boolean;
    readonly seed?: number;
  } = {},
): RgbaImage {
  const { handShadow = true, shadowWidth = 0.14, deskColor, yellowLight = true, noiseSigma = 3.5, showThrough = false, seed = 42 } = opts;
  const rand = mulberry32(seed);
  const out = new Uint8ClampedArray(camW * camH * 4);
  const H = homographyFromRect(page.width, page.height, cornersPx);
  const invH = H ? invertHomography(H) : null;
  if (!invH) throw new Error('Invalid test quad');

  for (let y = 0; y < camH; y += 1) {
    const ny = y / camH;
    for (let x = 0; x < camW; x += 1) {
      const nx = x / camW;
      const p = applyHomography(invH, { x: x + 0.5, y: y + 0.5 });

      let r: number;
      let g: number;
      let b: number;
      if (p && p.x >= 0 && p.x < page.width - 1 && p.y >= 0 && p.y < page.height - 1) {
        const x0 = Math.floor(p.x);
        const y0 = Math.floor(p.y);
        const fx = p.x - x0;
        const fy = p.y - y0;
        const i00 = (y0 * page.width + x0) * 4;
        const i10 = i00 + 4;
        const i01 = i00 + page.width * 4;
        const i11 = i01 + 4;
        const w00 = (1 - fx) * (1 - fy);
        const w10 = fx * (1 - fy);
        const w01 = (1 - fx) * fy;
        const w11 = fx * fy;
        r = page.data[i00]! * w00 + page.data[i10]! * w10 + page.data[i01]! * w01 + page.data[i11]! * w11;
        g = page.data[i00 + 1]! * w00 + page.data[i10 + 1]! * w10 + page.data[i01 + 1]! * w01 + page.data[i11 + 1]! * w11;
        b = page.data[i00 + 2]! * w00 + page.data[i10 + 2]! * w10 + page.data[i01 + 2]! * w01 + page.data[i11 + 2]! * w11;

        // Subtle paper grain + optional faint show-through from back of thin sheet.
        const grain = (Math.sin(p.x * 0.7) * Math.cos(p.y * 0.9) + (rand() - 0.5)) * 4;
        r += grain;
        g += grain;
        b += grain;
        if (showThrough) {
          const backBand = ((Math.floor(p.y / 14) % 2) === 0 && (Math.floor(p.x / 9) % 3) !== 0) ? 14 : 0;
          r -= backBand;
          g -= backBand;
          b -= backBand;
        }
      } else if (deskColor) {
        const tex = Math.sin(nx * 50) * 4 + Math.cos(ny * 30) * 3;
        r = deskColor[0] + tex;
        g = deskColor[1] + tex * 0.9;
        b = deskColor[2] + tex * 0.8;
      } else {
        // Wooden table below with plank grain.
        const plank = Math.sin(nx * 55 + Math.sin(ny * 8) * 2.5) * 11 + Math.sin(nx * 19) * 7;
        r = 112 + plank;
        g = 76 + plank * 0.72;
        b = 48 + plank * 0.45;
      }

      // Directional yellow tungsten lamp (bright top-left, dimmer bottom-right).
      const lamp = yellowLight ? 1.02 - 0.24 * nx - 0.2 * ny : 1.0;
      let lr = lamp * (yellowLight ? 1.04 : 1);
      let lg = lamp * (yellowLight ? 0.92 : 1);
      let lb = lamp * (yellowLight ? 0.72 : 1);

      // Diagonal hand/phone shadow cutting across both page and table.
      if (handShadow) {
        const dist = (nx - 0.58) * 0.75 + (ny - 0.52) * 0.66;
        const shadowT = Math.max(0, Math.min(1, (dist + shadowWidth * 0.5) / shadowWidth));
        const smooth = shadowT * shadowT * (3 - 2 * shadowT);
        // Shadows darken and shift slightly cooler than the tungsten lamp.
        lr *= 1 - 0.46 * smooth;
        lg *= 1 - 0.43 * smooth;
        lb *= 1 - 0.36 * smooth;
      }

      const noise = (rand() + rand() - 1) * noiseSigma * 1.4;
      const dst = (y * camW + x) * 4;
      out[dst] = Math.max(0, Math.min(255, r * lr + noise));
      out[dst + 1] = Math.max(0, Math.min(255, g * lg + noise));
      out[dst + 2] = Math.max(0, Math.min(255, b * lb + noise));
      out[dst + 3] = 255;
    }
  }
  return { width: camW, height: camH, data: out };
}

function maxCornerErrorPx(detected: PageCorners, truthPx: readonly [Point, Point, Point, Point], w: number, h: number): number {
  const detPx = denormalizeCorners(detected, w, h);
  let worst = 0;
  for (let i = 0; i < 4; i += 1) {
    const err = Math.hypot(detPx[i]!.x - truthPx[i]!.x, detPx[i]!.y - truthPx[i]!.y);
    if (err > worst) worst = err;
  }
  return worst;
}

describe('Clean Up a Page geometry and cleanup', () => {
  it('finds corners accurately on an angled A4 letter with table, red stamp, show-through, yellow light and hand shadow', () => {
    const page = makeBlankPage(630, 891);
    // Dense 7pt-like and 12pt-like text + printed table + red circular stamp.
    drawTextBlock(page, 55, 65, 520, 8, 22, 2, [28, 28, 32]);
    // Printed inner table (must NOT fool corner detection!).
    drawRect(page, 70, 270, 490, 2, [35, 35, 38]);
    drawRect(page, 70, 520, 490, 2, [35, 35, 38]);
    drawRect(page, 70, 270, 2, 250, [35, 35, 38]);
    drawRect(page, 560, 270, 2, 250, [35, 35, 38]);
    drawTextBlock(page, 85, 290, 455, 11, 18, 1.5, [32, 32, 36]);
    // Red approval stamp.
    drawRect(page, 410, 620, 120, 56, [205, 36, 36]);
    drawRect(page, 418, 628, 104, 40, [245, 243, 238]);
    drawRect(page, 428, 642, 84, 12, [205, 36, 36]);

    const camW = 1000;
    const camH = 1200;
    const truth = projectPageCorners({
      camW,
      camH,
      focal: 950,
      physW: 210,
      physH: 297,
      pitchDeg: 22,
      yawDeg: -14,
      rollDeg: 4,
      tz: 430,
    });
    const photo = photographPage(page, truth, camW, camH, { handShadow: true, yellowLight: true, showThrough: true });

    const detected = detectPageCorners(photo);
    expect(detected.found).toBe(true);
    const err = maxCornerErrorPx(detected.corners, truth, camW, camH);
    expect(err).toBeLessThan(8);
    expect(detected.shape.matched).toBe('a4');

    const warped = warpPagePerspective(photo, detected.corners, 630, 891);
    const mode = detectPageMode(warped);
    expect(mode).toBe('color');

    const cleaned = cleanWarpedPage(warped, 'color');
    // Check bare-paper evenness across lit top-left vs deeply shadowed bottom-right margins.
    const marginMean = (x0: number, y0: number, x1: number, y1: number) => {
      let s = 0;
      let n = 0;
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const i = (y * cleaned.width + x) * 4;
          s += (cleaned.data[i]! + cleaned.data[i + 1]! + cleaned.data[i + 2]!) / 3;
          n += 1;
        }
      }
      return s / n;
    };
    const topLeftPaper = marginMean(12, 12, 42, 42);
    const botRightShadowPaper = marginMean(580, 820, 615, 865);
    expect(topLeftPaper).toBeGreaterThan(250);
    expect(botRightShadowPaper).toBeGreaterThan(248);
    expect(Math.abs(topLeftPaper - botRightShadowPaper)).toBeLessThan(6);

    // Check red stamp stays vividly red (R >> G, B).
    let stampR = 0;
    let stampG = 0;
    let stampB = 0;
    let stampN = 0;
    for (let y = 644; y < 652; y += 1) {
      for (let x = 434; x < 504; x += 1) {
        const i = (y * cleaned.width + x) * 4;
        stampR += cleaned.data[i]!;
        stampG += cleaned.data[i + 1]!;
        stampB += cleaned.data[i + 2]!;
        stampN += 1;
      }
    }
    expect(stampR / stampN - stampG / stampN).toBeGreaterThan(80);
    expect(stampR / stampN - stampB / stampN).toBeGreaterThan(80);
  });

  it('keeps a crayon drawing in Color mode and preserves vivid colors without hollowing', () => {
    const page = makeBlankPage(680, 880); // Letter aspect (8.5:11)
    // Large blue sky, yellow sun, green hill, red house.
    drawRect(page, 60, 60, 560, 220, [75, 148, 225]);
    drawRect(page, 470, 95, 95, 95, [242, 205, 48]);
    drawRect(page, 60, 540, 560, 260, [68, 172, 82]);
    drawRect(page, 210, 360, 220, 190, [215, 68, 56]);

    const camW = 960;
    const camH = 1140;
    const truth = projectPageCorners({
      camW,
      camH,
      focal: 900,
      physW: 215.9,
      physH: 279.4,
      pitchDeg: -16,
      yawDeg: 14,
      rollDeg: -5,
      tz: 400,
    });
    const photo = photographPage(page, truth, camW, camH, { handShadow: true, yellowLight: true, seed: 7 });
    const detected = detectPageCorners(photo);
    expect(detected.found).toBe(true);
    expect(maxCornerErrorPx(detected.corners, truth, camW, camH)).toBeLessThan(10);
    expect(detected.shape.matched).toBe('letter');

    const warped = warpPagePerspective(photo, detected.corners, 680, 880);
    expect(detectPageMode(warped)).toBe('color');
    const cleaned = cleanWarpedPage(warped, 'color');

    // Center of large red house must stay red, not hollowed white, and keep even brightness across the hand shadow.
    const sampleMeanRed = (x0: number, y0: number, x1: number, y1: number) => {
      let sr = 0;
      let n = 0;
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          sr += cleaned.data[(y * cleaned.width + x) * 4]!;
          n += 1;
        }
      }
      return sr / n;
    };
    const ci = (455 * cleaned.width + 320) * 4;
    expect(cleaned.data[ci]! - cleaned.data[ci + 1]!).toBeGreaterThan(70);
    expect(cleaned.data[ci]! - cleaned.data[ci + 2]!).toBeGreaterThan(70);
    const litHouseR = sampleMeanRed(225, 380, 275, 430);
    const shadowedHouseR = sampleMeanRed(365, 485, 415, 535);
    expect(shadowedHouseR / litHouseR).toBeGreaterThan(0.85);

    // Center of large blue sky must stay blue, not washed out white.
    const si = (160 * cleaned.width + 200) * 4;
    expect(cleaned.data[si + 2]! - cleaned.data[si]!).toBeGreaterThan(60);
  });

  it('recovers a pale receipt cleanly in Black on White and snaps a card to Card shape', () => {
    // Pale thermal receipt.
    const receipt = makeBlankPage(340, 900);
    drawTextBlock(receipt, 26, 40, 288, 36, 22, 2, [140, 138, 134]); // pale print!
    const camW = 800;
    const camH = 1100;
    const truth = projectPageCorners({
      camW,
      camH,
      focal: 900,
      physW: 80,
      physH: 212,
      pitchDeg: 18,
      yawDeg: 10,
      rollDeg: -3,
      tz: 320,
    });
    const photo = photographPage(receipt, truth, camW, camH, { handShadow: true, yellowLight: true, seed: 99 });
    const detected = detectPageCorners(photo);
    expect(detected.found).toBe(true);
    expect(maxCornerErrorPx(detected.corners, truth, camW, camH)).toBeLessThan(9);

    const warped = warpPagePerspective(photo, detected.corners, 340, 900);
    expect(detectPageMode(warped)).toBe('bw');
    const cleaned = cleanWarpedPage(warped, 'bw');
    // Pale print must survive as crisp dark ink (count dark ink pixels in the text region).
    let darkInk = 0;
    for (let y = 40; y < 800; y += 1) {
      for (let x = 26; x < 314; x += 1) {
        if (cleaned.data[(y * cleaned.width + x) * 4]! < 90) darkInk += 1;
      }
    }
    expect(darkInk).toBeGreaterThan(4000);

    // Card shape snap (85.6 × 53.98 mm).
    const cardTruth = projectPageCorners({
      camW: 900,
      camH: 700,
      focal: 850,
      physW: 85.6,
      physH: 53.98,
      pitchDeg: 18,
      yawDeg: -16,
      rollDeg: 4,
      tz: 150,
    });
    const normCard: PageCorners = [
      { x: cardTruth[0].x / 900, y: cardTruth[0].y / 700 },
      { x: cardTruth[1].x / 900, y: cardTruth[1].y / 700 },
      { x: cardTruth[2].x / 900, y: cardTruth[2].y / 700 },
      { x: cardTruth[3].x / 900, y: cardTruth[3].y / 700 },
    ];
    expect(estimatePageShape(normCard, 900, 700).matched).toBe('card');
  });

  it('finds a page cut off by the photo border', () => {
    const page = makeBlankPage(600, 850);
    drawTextBlock(page, 50, 50, 500, 26, 28, 2.5, [28, 28, 32]);
    const camW = 900;
    const camH = 900;
    // Shift page downward so the bottom ~20% is cut off past y = camH!
    const truth = projectPageCorners({
      camW,
      camH,
      focal: 880,
      physW: 210,
      physH: 297,
      pitchDeg: 12,
      yawDeg: -8,
      rollDeg: 2,
      ty: 85,
      tz: 330,
    });
    const photo = photographPage(page, truth, camW, camH, { handShadow: true, yellowLight: true, seed: 13 });
    const detected = detectPageCorners(photo);
    expect(detected.found).toBe(true);
    const detPx = denormalizeCorners(detected.corners, camW, camH);
    // Top-left and top-right corners (visible inside frame) should match ground truth closely.
    expect(Math.hypot(detPx[0].x - truth[0].x, detPx[0].y - truth[0].y)).toBeLessThan(12);
    expect(Math.hypot(detPx[1].x - truth[1].x, detPx[1].y - truth[1].y)).toBeLessThan(12);
    // The bottom edge sits at the photo's border, and what is left of the page is not pulled to Letter.
    expect(detPx[2].y).toBeGreaterThan(camH - 12);
    expect(detPx[3].y).toBeGreaterThan(camH - 12);
    expect(detected.shape.matched).toBeNull();
  });

  it('ignores diagonal hand shadows on light oak, off-white, and cool gray desks', () => {
    const page = makeBlankPage(350, 495);
    drawTextBlock(page, 30, 40, 290, 6, 20, 1.5, [28, 28, 32]);
    const camW = 540;
    const camH = 650;
    const truth = projectPageCorners({
      camW,
      camH,
      focal: 520,
      physW: 210,
      physH: 297,
      pitchDeg: 20,
      yawDeg: -13,
      rollDeg: 4,
      tz: 430,
    });
    const desks: readonly (readonly [number, number, number])[] = [
      [205, 190, 170], // light oak
      [225, 222, 216], // off-white
      [195, 198, 202], // cool gray
    ];
    for (const deskColor of desks) {
      const photo = photographPage(page, truth, camW, camH, {
        deskColor,
        handShadow: true,
        shadowWidth: 0.03,
        yellowLight: true,
        seed: 51,
      });
      const detected = detectPageCorners(photo);
      expect(detected.found).toBe(true);
      expect(maxCornerErrorPx(detected.corners, truth, camW, camH)).toBeLessThan(8);
      expect(detected.shape.matched).toBe('a4');
    }
  });

  it('keeps thin 1-pixel pale receipt strokes continuous without white holes in Black on White', () => {
    const receipt = makeBlankPage(320, 420, [243, 241, 236]);
    for (let row = 0; row < 6; row += 1) {
      const y0 = 40 + row * 56;
      for (let col = 0; col < 10; col += 1) {
        const x0 = 24 + col * 26;
        // Antialiased-like thin 1px vertical stems with pale thermal ink `[154, 151, 146]`.
        drawRect(receipt, x0, y0, 1, 14, [154, 151, 146]);
        drawRect(receipt, x0 + 8, y0, 1, 14, [154, 151, 146]);
        drawRect(receipt, x0, y0 + 6, 9, 1, [154, 151, 146]);
      }
    }
    const camW = 460;
    const camH = 560;
    const truth = projectPageCorners({
      camW,
      camH,
      focal: 540,
      physW: 80,
      physH: 105,
      pitchDeg: 14,
      yawDeg: 8,
      rollDeg: -2,
      tz: 170,
    });
    const photo = photographPage(receipt, truth, camW, camH, { handShadow: true, yellowLight: true, noiseSigma: 3.5, seed: 22 });
    const normTruth: PageCorners = [
      { x: truth[0].x / camW, y: truth[0].y / camH },
      { x: truth[1].x / camW, y: truth[1].y / camH },
      { x: truth[2].x / camW, y: truth[2].y / camH },
      { x: truth[3].x / camW, y: truth[3].y / camH },
    ];
    const warped = warpPagePerspective(photo, normTruth, 320, 420);
    const cleaned = cleanWarpedPage(warped, 'bw');
    let stemPx = 0;
    let whiteHoles = 0;
    for (let row = 0; row < 6; row += 1) {
      const y0 = 40 + row * 56;
      for (let col = 0; col < 10; col += 1) {
        const x0 = 24 + col * 26;
        for (let y = y0 + 1; y < y0 + 13; y += 1) {
          const v = Math.min(
            cleaned.data[(y * 320 + x0 - 1) * 4]!,
            cleaned.data[(y * 320 + x0) * 4]!,
            cleaned.data[(y * 320 + x0 + 1) * 4]!,
          );
          stemPx += 1;
          if (v > 235) whiteHoles += 1;
        }
      }
    }
    expect(whiteHoles / stemPx).toBeLessThan(0.02);
  });

  it('leaves light untouched in Photo mode', () => {
    const w = 120;
    const h = 90;
    const src: RgbaImage = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
    for (let y = 0; y < h; y += 1) {
      const shade = 140 + Math.round((y / h) * 80);
      let off = y * w * 4;
      for (let x = 0; x < w; x += 1, off += 4) {
        src.data[off] = Math.min(255, shade + 18);
        src.data[off + 1] = shade;
        src.data[off + 2] = Math.max(0, shade - 25);
        src.data[off + 3] = 255;
      }
    }
    const photoMode = cleanWarpedPage(src, 'photo');
    expect(photoMode.data).toEqual(src.data);
  });

  it('finds an angled whiteboard and keeps thin colored marker strokes in Color mode', () => {
    const board = makeBlankPage(1080, 720, [238, 241, 244]);
    // Thin red, blue, and green whiteboard marker headings and diagrams.
    drawTextBlock(board, 70, 65, 920, 4, 34, 2.5, [28, 30, 36]);
    drawRect(board, 80, 260, 260, 4, [215, 42, 38]);
    drawRect(board, 80, 320, 260, 4, [30, 96, 210]);
    drawRect(board, 80, 380, 260, 4, [28, 152, 72]);
    drawTextBlock(board, 420, 250, 560, 6, 30, 2, [28, 92, 205]);

    const camW = 1280;
    const camH = 960;
    const truth = projectPageCorners({
      camW,
      camH,
      focal: 1000,
      physW: 1200,
      physH: 800,
      pitchDeg: -10,
      yawDeg: 18,
      rollDeg: -2,
      tz: 1580,
    });
    const photo = photographPage(board, truth, camW, camH, { handShadow: true, yellowLight: true, seed: 31 });
    const detected = detectPageCorners(photo);
    expect(detected.found).toBe(true);
    expect(maxCornerErrorPx(detected.corners, truth, camW, camH)).toBeLessThan(10);

    const warped = warpPagePerspective(photo, detected.corners, 1080, 720);
    expect(detectPageMode(warped)).toBe('color');
    const cleaned = cleanWarpedPage(warped, 'color');

    // The thin red bar stays red on the white board, wherever the found corners put it by a pixel or two.
    const redness = (y: number): number => {
      let sum = 0;
      for (let x = 100; x < 320; x += 2) sum += cleaned.data[(y * cleaned.width + x) * 4]! - cleaned.data[(y * cleaned.width + x) * 4 + 1]!;
      return sum / 110;
    };
    expect(Math.max(...Array.from({ length: 17 }, (_, row) => redness(254 + row)))).toBeGreaterThan(75);
  });

  it('does not falsely detect a page on a scenic horizon or table-edge band touching opposite photo borders', () => {
    const scene = makeBlankPage(360, 240, [95, 118, 140]); // sky
    drawRect(scene, 0, 150, 360, 48, [198, 190, 175]); // bright sidewalk/table band from left border to right border
    drawRect(scene, 0, 198, 360, 42, [74, 62, 54]); // dark foreground
    const detected = detectPageCorners(scene);
    expect(detected.found).toBe(false);
  });

  it('finds a narrow white-rimmed 3:2 print on a textured light ground without snapping it to Card', () => {
    // 3:2 print with a narrow ~3.3% white rim and dark colorful scene inside, laid on bright textured pale-pink fur.
    const print = makeBlankPage(600, 400, [246, 244, 239]);
    drawRect(print, 20, 20, 560, 160, [132, 162, 204]); // sky
    drawRect(print, 20, 180, 560, 200, [42, 68, 52]); // dark trees & water
    drawRect(print, 220, 90, 160, 90, [96, 102, 110]); // mountain

    const camW = 768;
    const camH = 512;
    const truth = projectPageCorners({
      camW,
      camH,
      focal: 780,
      physW: 150,
      physH: 100,
      pitchDeg: 4,
      yawDeg: 22,
      rollDeg: 2,
      tz: 320,
    });
    const H = homographyFromRect(print.width, print.height, truth);
    const invH = H ? invertHomography(H) : null;
    if (!invH) throw new Error('Invalid test quad');
    const out = new Uint8ClampedArray(camW * camH * 4);
    const soft = camW * 0.012;
    for (let y = 0; y < camH; y += 1) {
      for (let x = 0; x < camW; x += 1) {
        const p = applyHomography(invH, { x: x + 0.5, y: y + 0.5 });
        const dst = (y * camW + x) * 4;
        const light = 0.94 - 0.1 * ((x - camW * 0.5) / camW);
        if (p && p.x >= 0 && p.x < print.width - 1 && p.y >= 0 && p.y < print.height - 1) {
          const i = (Math.floor(p.y) * print.width + Math.floor(p.x)) * 4;
          out[dst] = print.data[i]! * light;
          out[dst + 1] = print.data[i + 1]! * light;
          out[dst + 2] = print.data[i + 2]! * light;
        } else {
          // Pale pink fur-like texture close in brightness to the white rim, plus soft drop shadow under the print.
          const fur = Math.sin(x * 0.35 + Math.sin(y * 0.18) * 3) * 14 + Math.cos(y * 0.42 - x * 0.12) * 10;
          const dx = p ? Math.max(0, -p.x, p.x - print.width) * 0.5 : 40;
          const dy = p ? Math.max(0, -p.y, p.y - print.height) * 0.5 : 40;
          const off = Math.hypot(dx, dy);
          const shadow = 1 - 0.38 * Math.exp(-((off / soft) ** 2));
          out[dst] = Math.max(0, Math.min(255, (230 + fur) * shadow));
          out[dst + 1] = Math.max(0, Math.min(255, (206 + fur * 0.85) * shadow));
          out[dst + 2] = Math.max(0, Math.min(255, (202 + fur * 0.8) * shadow));
        }
        out[dst + 3] = 255;
      }
    }

    const detected = detectPageCorners({ width: camW, height: camH, data: out });
    expect(detected.found).toBe(true);
    expect(maxCornerErrorPx(detected.corners, truth, camW, camH)).toBeLessThan(8);
    expect(detected.shape.matched).toBeNull();
    expect(Math.abs(detected.shape.aspect - 1.5)).toBeLessThan(0.04);

    // Same print leaning with its top edge against a smooth white wall (other 3 edges over dark ground).
    const wallOut = new Uint8ClampedArray(out);
    for (let y = 0; y < Math.floor(camH * 0.45); y += 1) {
      for (let x = 0; x < camW; x += 1) {
        const p = applyHomography(invH, { x: x + 0.5, y: y + 0.5 });
        if (p && p.x >= 0 && p.x < print.width - 1 && p.y >= 0 && p.y < print.height - 1) continue;
        const dx = p ? Math.max(0, -p.x, p.x - print.width) * 0.5 : 40;
        const dy = p ? Math.max(0, -p.y, p.y - print.height) * 0.5 : 40;
        const shadow = 1 - 0.36 * Math.exp(-((Math.hypot(dx, dy) / soft) ** 2));
        const dst = (y * camW + x) * 4;
        wallOut[dst] = Math.min(255, 232 * shadow);
        wallOut[dst + 1] = Math.min(255, 230 * shadow);
        wallOut[dst + 2] = Math.min(255, 226 * shadow);
      }
    }
    const wallDetected = detectPageCorners({ width: camW, height: camH, data: wallOut });
    expect(wallDetected.found).toBe(true);
    expect(maxCornerErrorPx(wallDetected.corners, truth, camW, camH)).toBeLessThan(8);
  });

  it('leaves already-flat pages with text, white-rimmed prints, or printed table borders untouched', () => {
    const flatPrint = makeBlankPage(480, 320, [246, 244, 239]);
    drawRect(flatPrint, 18, 18, 444, 136, [130, 165, 210]);
    drawRect(flatPrint, 18, 154, 444, 148, [40, 62, 48]);
    expect(detectPageCorners(flatPrint).found).toBe(false);

    const flatText = makeBlankPage(400, 560, [246, 244, 239]);
    drawTextBlock(flatText, 38, 48, 324, 16, 22, 2, [34, 34, 38]);
    expect(detectPageCorners(flatText).found).toBe(false);

    for (const bw of [2, 4, 8]) {
      const flatTable = makeBlankPage(420, 595, [246, 244, 239]);
      drawRect(flatTable, 60, 100, 300, bw, [38, 42, 48]);
      drawRect(flatTable, 60, 470 - bw, 300, bw, [38, 42, 48]);
      drawRect(flatTable, 60, 100, bw, 370, [38, 42, 48]);
      drawRect(flatTable, 360 - bw, 100, bw, 370, [38, 42, 48]);
      expect(detectPageCorners(flatTable).found).toBe(false);
    }

    // A pale-desk A4 page containing a printed form box must still detect the outer page, not crop to the inner box.
    const formPage = makeBlankPage(350, 495, [246, 244, 239]);
    drawRect(formPage, 50, 80, 250, 5, [38, 42, 48]);
    drawRect(formPage, 50, 340, 250, 5, [38, 42, 48]);
    drawRect(formPage, 50, 80, 5, 265, [38, 42, 48]);
    drawRect(formPage, 295, 80, 5, 265, [38, 42, 48]);
    const truth = projectPageCorners({
      camW: 520,
      camH: 520,
      focal: 520,
      physW: 210,
      physH: 297,
      pitchDeg: 14,
      yawDeg: -8,
      rollDeg: 3,
      tz: 440,
    });
    const photo = photographPage(formPage, truth, 520, 520, { deskColor: [228, 226, 221], handShadow: true, seed: 31 });
    const detected = detectPageCorners(photo);
    expect(detected.found).toBe(true);
    expect(maxCornerErrorPx(detected.corners, truth, 520, 520)).toBeLessThan(10);
  });

  it('opens a photo print with a white rim and bright sky in Photo mode while keeping a written page with a colored drawing in Color mode', () => {
    // Photo print with 10% white border and a continuous-tone landscape (bright sky + hills + water + warm rock).
    const print = makeBlankPage(480, 360, [246, 245, 242]);
    const bx = 48;
    const by = 36;
    const pw = 480 - bx * 2;
    const ph = 360 - by * 2;
    for (let y = 0; y < ph; y += 1) {
      const fy = y / ph;
      for (let x = 0; x < pw; x += 1) {
        const fx = x / pw;
        let r: number;
        let g: number;
        let b: number;
        if (fy < 0.42) {
          // Bright sunlit sky gradient (near paper brightness near the horizon).
          r = 186 + fy * 140 + Math.sin(fx * 9) * 8;
          g = 205 + fy * 105 + Math.cos(fx * 7) * 6;
          b = 232 + fy * 45;
        } else if (fy < 0.68) {
          // Shaded mountains and trees.
          const ridge = Math.sin(fx * 17 + fy * 11) * 28 + Math.cos(fx * 31) * 14;
          r = 78 + ridge + fx * 35;
          g = 94 + ridge + (fy - 0.42) * 80;
          b = 88 + ridge * 0.7;
        } else {
          // Reflective lake with warm shoreline rocks.
          const wave = Math.sin(fx * 23 + fy * 40) * 16;
          r = 95 + (fy - 0.68) * 180 + wave;
          g = 128 + (fy - 0.68) * 70 + wave * 0.8;
          b = 138 - (fy - 0.68) * 90 + wave * 0.6;
        }
        const i = ((by + y) * 480 + (bx + x)) * 4;
        print.data[i] = Math.max(0, Math.min(255, Math.round(r)));
        print.data[i + 1] = Math.max(0, Math.min(255, Math.round(g)));
        print.data[i + 2] = Math.max(0, Math.min(255, Math.round(b)));
      }
    }
    expect(detectPageMode(print)).toBe('photo');

    // A B&W print with a white rim and a thin 2% rim also open in Photo mode.
    const bwPrint = { width: print.width, height: print.height, data: new Uint8ClampedArray(print.data) };
    for (let i = 0; i < bwPrint.data.length; i += 4) {
      const y = Math.round(bwPrint.data[i]! * 0.2126 + bwPrint.data[i + 1]! * 0.7152 + bwPrint.data[i + 2]! * 0.0722);
      bwPrint.data[i] = y;
      bwPrint.data[i + 1] = y;
      bwPrint.data[i + 2] = y;
    }
    expect(detectPageMode(bwPrint)).toBe('photo');

    const thinRim = makeBlankPage(480, 360, [246, 245, 242]);
    const tbx = 10;
    const tby = 8;
    for (let y = 0; y < 360 - tby * 2; y += 1) {
      const sy = Math.floor((y * ph) / (360 - tby * 2));
      for (let x = 0; x < 480 - tbx * 2; x += 1) {
        const sx = Math.floor((x * pw) / (480 - tbx * 2));
        const si = ((by + sy) * 480 + (bx + sx)) * 4;
        const di = ((tby + y) * 480 + (tbx + x)) * 4;
        thinRim.data[di] = print.data[si]!;
        thinRim.data[di + 1] = print.data[si + 1]!;
        thinRim.data[di + 2] = print.data[si + 2]!;
      }
    }
    expect(detectPageMode(thinRim)).toBe('photo');

    // Written page with text paragraphs and a colored drawing stays Color.
    const written = makeBlankPage(480, 640, [244, 241, 235]);
    drawTextBlock(written, 44, 40, 392, 7, 22, 2, [28, 30, 34]);
    drawRect(written, 90, 220, 300, 170, [150, 198, 238]);
    drawRect(written, 90, 330, 300, 60, [68, 170, 76]);
    drawRect(written, 175, 275, 130, 75, [215, 72, 58]);
    drawTextBlock(written, 44, 420, 392, 8, 22, 2, [28, 30, 34]);
    expect(detectPageMode(written)).toBe('color');
  });

  it('flattens a sharp edge-to-edge horizontal paper fold crease without washing out text or rules', () => {
    const page = makeBlankPage(600, 840, [244, 242, 236]);
    drawTextBlock(page, 60, 80, 480, 5, 24, 2, [24, 24, 28]);
    // Horizontal rule inside the margins (must stay dark!).
    drawRect(page, 60, 260, 480, 4, [28, 28, 32]);
    drawTextBlock(page, 60, 520, 480, 5, 24, 2, [24, 24, 28]);

    // Apply a realistic horizontal fold crease (bright ridge + narrow dark shadow trough) across the full width at y = 420.
    for (let y = 396; y <= 448; y += 1) {
      const dy = y - 420;
      const shade = dy >= -3 && dy <= 2 ? 1.04 : dy > 2 && dy <= 20 ? 1 - 0.34 * Math.exp(-((dy - 8) ** 2) / 36) : 1 - 0.16 * Math.exp(-((dy + 8) ** 2) / 48);
      for (let x = 0; x < page.width; x += 1) {
        const i = (y * page.width + x) * 4;
        page.data[i] = Math.max(0, Math.min(255, Math.round(page.data[i]! * shade)));
        page.data[i + 1] = Math.max(0, Math.min(255, Math.round(page.data[i + 1]! * shade)));
        page.data[i + 2] = Math.max(0, Math.min(255, Math.round(page.data[i + 2]! * shade)));
      }
    }

    const cleaned = cleanWarpedPage(page, 'color');
    // The fold trough band at y=424..432 must become clean white paper (>= 248), while the horizontal rule at y=261 stays dark!
    let foldSum = 0;
    let foldCount = 0;
    for (let y = 424; y <= 432; y += 1) {
      for (let x = 40; x < page.width - 40; x += 4) {
        const i = (y * cleaned.width + x) * 4;
        foldSum += (cleaned.data[i]! + cleaned.data[i + 1]! + cleaned.data[i + 2]!) / 3;
        foldCount += 1;
      }
    }
    expect(foldSum / foldCount).toBeGreaterThan(248);

    let ruleSum = 0;
    let ruleCount = 0;
    for (let x = 80; x < 520; x += 4) {
      const i = (261 * cleaned.width + x) * 4;
      ruleSum += (cleaned.data[i]! + cleaned.data[i + 1]! + cleaned.data[i + 2]!) / 3;
      ruleCount += 1;
    }
    expect(ruleSum / ruleCount).toBeLessThan(80);
  });

  it('preserves full-width flat gray banners and table headers without bleaching them white', () => {
    const page = makeBlankPage(600, 840, [244, 244, 244]);
    // Full-width 25%-gray banner (`y=100..128`) and table header band (`y=220..238`) bridged by morphological closing.
    drawRect(page, 0, 100, 600, 28, [190, 190, 190]);
    drawRect(page, 0, 220, 600, 18, [190, 190, 190]);
    drawTextBlock(page, 60, 320, 480, 5, 24, 2, [24, 24, 28]);

    const cleaned = cleanWarpedPage(page, 'color');
    const bandMean = (y0: number, y1: number) => {
      let sum = 0;
      let count = 0;
      for (let y = y0; y <= y1; y += 1) {
        for (let x = 40; x < 560; x += 8) {
          const i = (y * cleaned.width + x) * 4;
          sum += (cleaned.data[i]! + cleaned.data[i + 1]! + cleaned.data[i + 2]!) / 3;
          count += 1;
        }
      }
      return sum / count;
    };
    expect(bandMean(106, 122)).toBeLessThan(220);
    expect(bandMean(224, 234)).toBeLessThan(220);
  });

  it('produces no abrupt single-row luma cliff across a smooth gradient shadow on a colored illustration', () => {
    const page = makeBlankPage(600, 840, [244, 244, 244]);
    drawRect(page, 180, 200, 240, 320, [232, 136, 48]);
    // Smooth vertical shadow trough crossing 0.96 smoothly over 300..440.
    for (let y = 260; y <= 460; y += 1) {
      const shade = 1 - 0.14 * Math.exp(-((y - 360) ** 2) / 1400);
      for (let x = 0; x < page.width; x += 1) {
        const i = (y * page.width + x) * 4;
        page.data[i] = Math.round(page.data[i]! * shade);
        page.data[i + 1] = Math.round(page.data[i + 1]! * shade);
        page.data[i + 2] = Math.round(page.data[i + 2]! * shade);
      }
    }
    const cleaned = cleanWarpedPage(page, 'color');
    let maxRowJump = 0;
    let prevY = -1;
    for (let y = 220; y <= 500; y += 1) {
      const i = (y * cleaned.width + 300) * 4;
      const luma = 0.2126 * cleaned.data[i]! + 0.7152 * cleaned.data[i + 1]! + 0.0722 * cleaned.data[i + 2]!;
      if (prevY >= 0) maxRowJump = Math.max(maxRowJump, Math.abs(luma - prevY));
      prevY = luma;
    }
    expect(maxRowJump).toBeLessThan(2.5);
  });
});
