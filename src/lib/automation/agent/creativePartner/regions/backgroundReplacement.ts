import { srgbToLinearChannel } from '@/lib/color/color';

export interface BackgroundReplacementIntentV1 {
  readonly kind: 'solid' | 'transparent';
  readonly rgb: readonly [number, number, number];
  readonly label: string;
  /** True for white, plain, and studio requests eligible for gentle near-white clean-up protection. */
  readonly isWhiteStudio: boolean;
}

const BASE_COLOURS: Readonly<Record<string, Readonly<{ rgb: readonly [number, number, number]; label: string; whiteStudio?: boolean }>>> = Object.freeze({
  white: { rgb: [255, 255, 255], label: 'White', whiteStudio: true },
  'pure white': { rgb: [255, 255, 255], label: 'White', whiteStudio: true },
  'clean white': { rgb: [255, 255, 255], label: 'White', whiteStudio: true },
  'studio white': { rgb: [255, 255, 255], label: 'White', whiteStudio: true },
  plain: { rgb: [255, 255, 255], label: 'White', whiteStudio: true },
  'clean studio': { rgb: [255, 255, 255], label: 'White', whiteStudio: true },
  studio: { rgb: [255, 255, 255], label: 'White', whiteStudio: true },
  'off white': { rgb: [247, 244, 237], label: 'Off-white' },
  'off-white': { rgb: [247, 244, 237], label: 'Off-white' },
  'warm white': { rgb: [248, 244, 236], label: 'Warm white' },
  cream: { rgb: [247, 241, 227], label: 'Cream' },
  ivory: { rgb: [250, 247, 237], label: 'Ivory' },
  black: { rgb: [0, 0, 0], label: 'Black' },
  'pure black': { rgb: [0, 0, 0], label: 'Black' },
  'jet black': { rgb: [0, 0, 0], label: 'Black' },
  grey: { rgb: [158, 162, 168], label: 'Grey' },
  gray: { rgb: [158, 162, 168], label: 'Grey' },
  'neutral grey': { rgb: [158, 162, 168], label: 'Grey' },
  'neutral gray': { rgb: [158, 162, 168], label: 'Grey' },
  'mid grey': { rgb: [158, 162, 168], label: 'Grey' },
  'mid gray': { rgb: [158, 162, 168], label: 'Grey' },
  'light grey': { rgb: [226, 228, 231], label: 'Light grey' },
  'light gray': { rgb: [226, 228, 231], label: 'Light grey' },
  'pale grey': { rgb: [232, 234, 237], label: 'Light grey' },
  'pale gray': { rgb: [232, 234, 237], label: 'Light grey' },
  'dark grey': { rgb: [58, 61, 66], label: 'Dark grey' },
  'dark gray': { rgb: [58, 61, 66], label: 'Dark grey' },
  charcoal: { rgb: [52, 55, 60], label: 'Charcoal' },
  silver: { rgb: [206, 210, 216], label: 'Silver' },
  red: { rgb: [214, 48, 49], label: 'Red' },
  blue: { rgb: [45, 114, 210], label: 'Blue' },
  navy: { rgb: [24, 44, 97], label: 'Navy' },
  'navy blue': { rgb: [24, 44, 97], label: 'Navy' },
  'sky blue': { rgb: [135, 196, 244], label: 'Sky blue' },
  green: { rgb: [46, 158, 91], label: 'Green' },
  olive: { rgb: [112, 128, 68], label: 'Olive' },
  mint: { rgb: [168, 230, 207], label: 'Mint' },
  yellow: { rgb: [245, 203, 66], label: 'Yellow' },
  gold: { rgb: [212, 175, 55], label: 'Gold' },
  orange: { rgb: [235, 122, 42], label: 'Orange' },
  coral: { rgb: [240, 118, 102], label: 'Coral' },
  peach: { rgb: [248, 200, 168], label: 'Peach' },
  purple: { rgb: [132, 82, 199], label: 'Purple' },
  violet: { rgb: [138, 92, 212], label: 'Violet' },
  lavender: { rgb: [202, 184, 235], label: 'Lavender' },
  pink: { rgb: [232, 122, 168], label: 'Pink' },
  magenta: { rgb: [204, 52, 139], label: 'Magenta' },
  rose: { rgb: [224, 102, 132], label: 'Rose' },
  teal: { rgb: [38, 156, 148], label: 'Teal' },
  cyan: { rgb: [38, 182, 204], label: 'Cyan' },
  turquoise: { rgb: [52, 192, 184], label: 'Turquoise' },
  brown: { rgb: [124, 82, 52], label: 'Brown' },
  beige: { rgb: [228, 213, 189], label: 'Beige' },
  tan: { rgb: [210, 180, 140], label: 'Tan' },
  sand: { rgb: [226, 212, 186], label: 'Sand' },
});

function resolveColourPhrase(raw: string): BackgroundReplacementIntentV1 | null {
  const cleaned = raw.trim().replace(/^a /u, '').replace(/ colou?r$/u, '').trim();
  if (cleaned === 'transparent' || cleaned === 'clear' || cleaned === 'alpha' || cleaned === 'png') {
    return Object.freeze({ kind: 'transparent', rgb: Object.freeze([0, 0, 0] as const), label: 'Transparent', isWhiteStudio: false });
  }
  const exact = BASE_COLOURS[cleaned];
  if (exact) {
    return Object.freeze({
      kind: 'solid',
      rgb: Object.freeze([exact.rgb[0], exact.rgb[1], exact.rgb[2]] as const),
      label: exact.label,
      isWhiteStudio: exact.whiteStudio === true,
    });
  }
  const shaded = /^(light|pale|pastel|soft|dark|deep) ([a-z]+)$/u.exec(cleaned);
  if (shaded) {
    const mod = shaded[1]!;
    const base = BASE_COLOURS[shaded[2]!];
    if (base && !base.whiteStudio && shaded[2] !== 'black') {
      const lighten = mod === 'light' || mod === 'pale' || mod === 'pastel' || mod === 'soft';
      const mix = lighten ? 0.55 : 0.45;
      const target = lighten ? 255 : 0;
      const rgb: readonly [number, number, number] = Object.freeze([
        Math.round(base.rgb[0] * (1 - mix) + target * mix),
        Math.round(base.rgb[1] * (1 - mix) + target * mix),
        Math.round(base.rgb[2] * (1 - mix) + target * mix),
      ]);
      const prefix = lighten ? (mod === 'pastel' ? 'Pastel' : 'Light') : 'Dark';
      return Object.freeze({
        kind: 'solid',
        rgb,
        label: `${prefix} ${base.label.toLowerCase()}`,
        isWhiteStudio: false,
      });
    }
  }
  return null;
}

/** Recognizes solid colour, plain/clean-studio, and transparent background replacement requests. */
export function readBackgroundReplacementRequestV1(wording: string): BackgroundReplacementIntentV1 | null {
  if (typeof wording !== 'string' || wording.length > 2000) return null;
  const text = wording
    .toLowerCase()
    .trim()
    .replace(/[.!?]+$/u, '')
    .replace(/\s+/gu, ' ')
    .replace(/^please /u, '')
    .replace(/ please$/u, '');

  if (
    /^(?:(?:remove|delete|clear|strip|erase) (?:the )?background|cut out (?:the )?(?:subject|person|product|item|background)|background removal|no background)$/u.test(
      text,
    )
  ) {
    return Object.freeze({ kind: 'transparent', rgb: Object.freeze([0, 0, 0] as const), label: 'Transparent', isWhiteStudio: false });
  }

  // Keep existing monochrome / colour-pop desaturation grammar separate from solid black/white fills.
  if (/\bblack and white\b/u.test(text)) return null;

  const patterns: readonly RegExp[] = [
    /^(?:make|turn|set) (?:the )?background (?:into )?(?:a )?([a-z -]+?)(?: background)?$/u,
    /^(?:change|switch|swap|replace) (?:the )?background (?:to|with|for) (?:a )?([a-z -]+?)(?: background)?$/u,
    /^put (?:it|them|(?:the )?(?:subject|person|people|portrait|product|item|shoe|shoes|sneaker|sneakers|bottle|watch|bag)) on (?:a )?([a-z -]+?)(?: background)?$/u,
    /^(?:on )?(?:a )?([a-z -]+?) background$/u,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (!match) continue;
    const candidate = match[1]!.trim();
    const resolved = resolveColourPhrase(candidate);
    if (resolved) return resolved;
  }
  return null;
}

/** Label for a `color-fill` semantic operation so every reply surface names the replacement colour cleanly. */
export function describeColorFillLabelV1(
  redByte: number,
  greenByte: number,
  blueByte: number,
  transparentPermille: number,
): string {
  if (transparentPermille >= 500) return 'Transparent';
  let bestLabel = 'Coloured';
  let bestDist = Infinity;
  for (const entry of Object.values(BASE_COLOURS)) {
    const d = Math.hypot(entry.rgb[0] - redByte, entry.rgb[1] - greenByte, entry.rgb[2] - blueByte);
    if (d < bestDist) {
      bestDist = d;
      bestLabel = entry.label;
    }
  }
  if (bestDist <= 6) return bestLabel;
  const maxC = Math.max(redByte, greenByte, blueByte);
  const minC = Math.min(redByte, greenByte, blueByte);
  if (maxC - minC <= 10) {
    if (maxC >= 245) return 'White';
    if (maxC <= 15) return 'Black';
    if (maxC >= 195) return 'Light grey';
    if (maxC <= 85) return 'Dark grey';
    return 'Grey';
  }
  return bestLabel;
}

/**
 * Tightens low-alpha outer spill (`alpha <= 56`) where pixel colour matches the local exterior
 * background much closer than the local interior subject, preventing a faint ghost rim around solid
 * edges on pure white or transparent backdrops while leaving genuine hair strands untouched.
 */
export function tightenReplacementEdgeSpillV1(
  width: number,
  height: number,
  rgba: Uint8Array,
  subjectAlpha: Uint8Array,
): Uint8Array {
  if (width < 4 || height < 4 || rgba.length !== width * height * 4 || subjectAlpha.length !== width * height) {
    return subjectAlpha.slice();
  }
  const out = subjectAlpha.slice();
  const radius = Math.max(2, Math.min(7, Math.round(Math.min(width, height) * 0.0045)));
  const step = Math.max(1, Math.floor(radius / 2));

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const idx = row + x;
      const a = subjectAlpha[idx]!;
      if (a === 0 || a > 56) continue;

      let fgR = 0, fgG = 0, fgB = 0, fgN = 0;
      let bgR = 0, bgG = 0, bgB = 0, bgN = 0;
      const y0 = Math.max(0, y - radius), y1 = Math.min(height - 1, y + radius);
      const x0 = Math.max(0, x - radius), x1 = Math.min(width - 1, x + radius);
      for (let ny = y0; ny <= y1; ny += step) {
        const nrow = ny * width;
        for (let nx = x0; nx <= x1; nx += step) {
          const ni = nrow + nx;
          const na = subjectAlpha[ni]!;
          if (na >= 235) {
            const o = ni * 4;
            fgR += rgba[o]!; fgG += rgba[o + 1]!; fgB += rgba[o + 2]!; fgN += 1;
          } else if (na <= 6) {
            const o = ni * 4;
            bgR += rgba[o]!; bgG += rgba[o + 1]!; bgB += rgba[o + 2]!; bgN += 1;
          }
        }
      }
      if (fgN === 0 || bgN === 0) continue;
      fgR /= fgN; fgG /= fgN; fgB /= fgN;
      bgR /= bgN; bgG /= bgN; bgB /= bgN;

      const sep = Math.hypot(fgR - bgR, fgG - bgG, fgB - bgB);
      if (sep < 24) continue;
      const po = idx * 4;
      const pr = rgba[po]!, pg = rgba[po + 1]!, pb = rgba[po + 2]!;
      const distBg = Math.hypot(pr - bgR, pg - bgG, pb - bgB);
      const distFg = Math.hypot(pr - fgR, pg - fgG, pb - fgB);
      if (distBg <= 14 && distBg * 2.5 < distFg) {
        const keepRatio = Math.max(0, Math.min(1, (distBg - 5) / 9));
        out[idx] = Math.round(a * keepRatio);
      }
    }
  }
  return out;
}

/**
 * Detects a grounded neutral contact shadow immediately beneath a non-portrait product on a smooth
 * surface and returns its soft alpha (`0..185`) so background replacement preserves natural grounding
 * instead of making tabletop products look pasted-on. Returns `null` for portraits, busy scenes, dark
 * backdrops, or subjects cropped by the bottom edge.
 */
export function extractProductContactShadowAlpha8V1(
  width: number,
  height: number,
  rgba: Uint8Array,
  subjectAlpha: Uint8Array,
  options?: Readonly<{ hasFace?: boolean }>,
): Uint8Array | null {
  if (
    options?.hasFace === true
    || width < 16
    || height < 16
    || rgba.length !== width * height * 4
    || subjectAlpha.length !== width * height
  ) {
    return null;
  }

  let minX = width, maxX = -1, minY = height, maxY = -1, subjectPixels = 0;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (subjectAlpha[row + x]! >= 128) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        subjectPixels += 1;
      }
    }
  }
  if (subjectPixels < 16 || maxX < minX || maxY < minY) return null;
  // Waist-up portraits and edge-cropped objects touch the bottom edge; grounded tabletop products sit inside the frame.
  if (minY < Math.floor(height * 0.015) || maxY >= height - Math.max(2, Math.floor(height * 0.025))) return null;

  const objW = maxX - minX + 1;
  const objH = maxY - minY + 1;
  if (objW < 6 || objH < 6) return null;

  // Measure the surrounding studio/tabletop surface flanking the lower third of the object.
  const refY0 = Math.max(0, minY + Math.floor(objH * 0.62));
  const refY1 = Math.min(height - 1, maxY + Math.max(4, Math.round(objH * 0.14)));
  const marginInner = Math.max(3, Math.round(objW * 0.10));
  const marginOuter = Math.max(marginInner + 4, Math.round(objW * 0.35));

  let sumR = 0, sumG = 0, sumB = 0, sumY = 0, sumY2 = 0, bgSamples = 0;
  for (let y = refY0; y <= refY1; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const distLeft = minX - x;
      const distRight = x - maxX;
      const inFlank = (distLeft >= marginInner && distLeft <= marginOuter)
        || (distRight >= marginInner && distRight <= marginOuter);
      if (!inFlank) continue;
      const idx = row + x;
      if (subjectAlpha[idx]! > 8) continue;
      const o = idx * 4;
      const r = srgbToLinearChannel(rgba[o]! / 255);
      const g = srgbToLinearChannel(rgba[o + 1]! / 255);
      const b = srgbToLinearChannel(rgba[o + 2]! / 255);
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      sumR += r; sumG += g; sumB += b;
      sumY += luma; sumY2 += luma * luma;
      bgSamples += 1;
    }
  }
  if (bgSamples < 20) return null;
  const meanR = sumR / bgSamples;
  const meanG = sumG / bgSamples;
  const meanB = sumB / bgSamples;
  const meanY = sumY / bgSamples;
  const stdY = Math.sqrt(Math.max(0, sumY2 / bgSamples - meanY * meanY));
  // Dark backdrops (`meanY < 0.14`, ~sRGB 105) or textured scenes (`stdY > 0.09`) do not have a clean studio shadow to lift.
  if (meanY < 0.14 || stdY > 0.09) return null;

  const baseChromaR = meanR / meanY;
  const baseChromaG = meanG / meanY;
  const baseChromaB = meanB / meanY;

  const zoneX0 = Math.max(2, minX - Math.max(3, Math.round(objW * 0.12)));
  const zoneX1 = Math.min(width - 3, maxX + Math.max(3, Math.round(objW * 0.12)));
  const zoneY0 = Math.max(2, minY + Math.floor(objH * 0.72));
  const zoneY1 = Math.min(height - 3, maxY + Math.max(4, Math.round(objH * 0.12)));

  const candidate = new Float32Array(width * height);
  const mask = new Uint8Array(width * height);
  for (let y = zoneY0; y <= zoneY1; y += 1) {
    const row = y * width;
    for (let x = zoneX0; x <= zoneX1; x += 1) {
      const idx = row + x;
      if (subjectAlpha[idx]! >= 220) continue;
      const o = idx * 4;
      const r = srgbToLinearChannel(rgba[o]! / 255);
      const g = srgbToLinearChannel(rgba[o + 1]! / 255);
      const b = srgbToLinearChannel(rgba[o + 2]! / 255);
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const darkening = 1 - luma / meanY;
      if (darkening < 0.05 || darkening > 0.68) continue;
      if (luma > 0.015) {
        const chromaDiff = Math.max(
          Math.abs(r / luma - baseChromaR),
          Math.abs(g / luma - baseChromaG),
          Math.abs(b / luma - baseChromaB),
        );
        if (chromaDiff > 0.28) continue;
      }
      mask[idx] = 1;
      candidate[idx] = Math.min(0.68, (darkening - 0.03) * 0.95);
    }
  }

  // Retain only shadow components directly connected to the lower base of the subject silhouette.
  const connected = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  let head = 0, tail = 0;
  for (let y = zoneY0; y <= zoneY1; y += 1) {
    const row = y * width;
    for (let x = zoneX0; x <= zoneX1; x += 1) {
      const idx = row + x;
      if (!mask[idx] || connected[idx]) continue;
      let touchesBase = false;
      for (let dy = -2; dy <= 2 && !touchesBase; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -2; dx <= 2; dx += 1) {
          const nx = x + dx;
          if (nx >= 0 && nx < width && subjectAlpha[ny * width + nx]! >= 180) {
            touchesBase = true;
            break;
          }
        }
      }
      if (touchesBase) {
        connected[idx] = 1;
        queue[tail++] = idx;
      }
    }
  }
  while (head < tail) {
    const cur = queue[head++]!;
    const cx = cur % width;
    const cy = (cur - cx) / width;
    if (cx > zoneX0 && mask[cur - 1] && !connected[cur - 1]) { connected[cur - 1] = 1; queue[tail++] = cur - 1; }
    if (cx < zoneX1 && mask[cur + 1] && !connected[cur + 1]) { connected[cur + 1] = 1; queue[tail++] = cur + 1; }
    if (cy > zoneY0 && mask[cur - width] && !connected[cur - width]) { connected[cur - width] = 1; queue[tail++] = cur - width; }
    if (cy < zoneY1 && mask[cur + width] && !connected[cur + width]) { connected[cur + width] = 1; queue[tail++] = cur + width; }
  }
  if (tail < Math.max(6, Math.round(objW * 0.08))) return null;

  const field = new Float32Array(width * height);
  for (let i = 0; i < tail; i += 1) {
    const idx = queue[i]!;
    field[idx] = candidate[idx]!;
  }

  // Soften the extracted contact shadow so its outer falloff never reads as a cut-out contour.
  const blurR = Math.max(1, Math.min(8, Math.round(Math.min(width, height) * 0.006)));
  const temp = new Float32Array(width * height);
  const weightSum1D = (blurR + 1) * (blurR + 1);
  for (let pass = 0; pass < 2; pass += 1) {
    for (let y = Math.max(0, zoneY0 - blurR * 2); y <= Math.min(height - 1, zoneY1 + blurR * 2); y += 1) {
      const row = y * width;
      for (let x = Math.max(0, zoneX0 - blurR * 2); x <= Math.min(width - 1, zoneX1 + blurR * 2); x += 1) {
        let sum = 0;
        for (let dx = -blurR; dx <= blurR; dx += 1) {
          const sx = x + dx < 0 ? 0 : x + dx >= width ? width - 1 : x + dx;
          sum += field[row + sx]! * (blurR + 1 - Math.abs(dx));
        }
        temp[row + x] = sum / weightSum1D;
      }
    }
    for (let y = Math.max(0, zoneY0 - blurR * 2); y <= Math.min(height - 1, zoneY1 + blurR * 2); y += 1) {
      for (let x = Math.max(0, zoneX0 - blurR * 2); x <= Math.min(width - 1, zoneX1 + blurR * 2); x += 1) {
        let sum = 0;
        for (let dy = -blurR; dy <= blurR; dy += 1) {
          const sy = y + dy < 0 ? 0 : y + dy >= height ? height - 1 : y + dy;
          sum += temp[sy * width + x]! * (blurR + 1 - Math.abs(dy));
        }
        field[y * width + x] = sum / weightSum1D;
      }
    }
  }

  const out = new Uint8Array(width * height);
  let anyShadow = false;
  for (let i = 0; i < out.length; i += 1) {
    const v = Math.round(Math.min(185, field[i]! * 255));
    if (v >= 4) {
      out[i] = v;
      anyShadow = true;
    }
  }
  return anyShadow ? out : null;
}

/** Bilinearly upsamples a working-size matte (`0..255`) to full document dimensions without stair-stepping. */
export function upsampleAlpha8BilinearV1(
  src: Uint8Array,
  srcWidth: number,
  srcHeight: number,
  dstWidth: number,
  dstHeight: number,
): Uint8Array {
  if (srcWidth === dstWidth && srcHeight === dstHeight) return src.slice();
  const out = new Uint8Array(dstWidth * dstHeight);
  for (let y = 0; y < dstHeight; y += 1) {
    const sy = Math.max(0, Math.min(srcHeight - 1, ((y + 0.5) * srcHeight) / dstHeight - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(srcHeight - 1, y0 + 1);
    const fy = sy - y0;
    const row0 = y0 * srcWidth;
    const row1 = y1 * srcWidth;
    const dstRow = y * dstWidth;
    for (let x = 0; x < dstWidth; x += 1) {
      const sx = Math.max(0, Math.min(srcWidth - 1, ((x + 0.5) * srcWidth) / dstWidth - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(srcWidth - 1, x0 + 1);
      const fx = sx - x0;
      const top = src[row0 + x0]! * (1 - fx) + src[row0 + x1]! * fx;
      const bot = src[row1 + x0]! * (1 - fx) + src[row1 + x1]! * fx;
      out[dstRow + x] = Math.round(top * (1 - fy) + bot * fy);
    }
  }
  return out;
}
