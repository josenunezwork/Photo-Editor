import type { Point } from '@/model/types';
import { hexToRgba, linearToSrgbChannel, rgbaToHex, srgbToLinearChannel } from '@/lib/color/color';
import { CAPITAL, fitFace, INK_EDGE, measureGlyph, type FaceFit, type FontLetter, type InkShape } from './glyphShapes';
import { blurRows, PIXEL_SOFTNESS } from './strokeMask';
import type { FontMatches, FontOption, WordStyleReading } from './types';

/** The letters of signs and labels; ı stands for i, whose dot the photo's letters have lost too. */
const ALPHABET = Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghıklmnopqrstuvwxyz0123456789&');
const EM = 40;
const CELL = { w: 74, h: 60, left: 15, baseline: 43 } as const;
const COLUMNS = 9;
const FINE_WEIGHTS = [300, 500, 600, 800, 900];
/** With hundreds of installed fonts to try, the search ends here and the nearest so far count. */
const SEARCH_LIMIT_MS = 1500;
/** With less of the old ink explained, the line is not made of separate letters (joined-up writing): its fit says nothing. */
const KNOWN_ENOUGH = 0.55;

interface Face {
  readonly letters: readonly FontLetter[];
  /** Two names that draw the same letters on this device are one font. */
  readonly key: string;
}

/** Draws a font's alphabet, as soft as the photo shows its letters, and reads the shape of every one. `soft` is the blur in pixels. */
function drawFace(page: OffscreenCanvasRenderingContext2D, value: string, weight: number, italic: boolean, soft: number): Face {
  const width = COLUMNS * CELL.w;
  const height = Math.ceil(ALPHABET.length / COLUMNS) * CELL.h;
  page.clearRect(0, 0, width, height);
  page.font = `${italic ? 'italic ' : ''}${weight.toString()} ${EM.toString()}px ${value}`;
  const advances = ALPHABET.map((char, i) => {
    page.fillText(char, (i % COLUMNS) * CELL.w + CELL.left, Math.floor(i / COLUMNS) * CELL.h + CELL.baseline);
    return page.measureText(char).width / EM;
  });
  const { data } = page.getImageData(0, 0, width, height);
  const reach = Math.ceil(soft * 3);
  const shares = Array.from({ length: reach + 1 }, (_, far) => (far === 0 ? 1 : Math.exp(-(far * far) / (2 * soft * soft))));
  const all = shares.reduce((sum, share) => sum + share * 2, -1);
  const kernel = shares.map((share) => share / all);

  let hash = 0;
  const letters = ALPHABET.flatMap((char, i): FontLetter[] => {
    const cellX = (i % COLUMNS) * CELL.w;
    const cellY = Math.floor(i / COLUMNS) * CELL.h;
    let left: number = CELL.w, right = -1, top: number = CELL.h, bottom = -1;
    for (let y = 0; y < CELL.h; y += 1) {
      for (let x = 0; x < CELL.w; x += 1) {
        if (data[((cellY + y) * width + cellX + x) * 4 + 3] === 0) continue;
        left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = y;
      }
    }
    if (right < 0) return [];
    left -= reach; top -= reach;
    const w = right + reach - left + 1, h = bottom + reach - top + 1;
    let ink: Float32Array = new Float32Array(w * h);
    for (let y = reach; y < h - reach; y += 1) {
      for (let x = reach; x < w - reach; x += 1) ink[y * w + x] = data[((cellY + top + y) * width + cellX + left + x) * 4 + 3]! / 255;
    }
    if (reach > 0) ink = blurRows(blurRows(ink, w, h, kernel), h, w, kernel);
    const edge = INK_EDGE * ink.reduce((most, share) => Math.max(most, share), 0);
    let x0 = w, x1 = -1, y0 = h, y1 = -1;
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        if (ink[y * w + x]! < edge) continue;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = y;
      }
    }
    const glyph = measureGlyph((x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : ink[y * w + x]!), x0, y0, x1, y1);
    for (const cell of glyph.ink) hash = Math.imul(hash ^ cell, 16777619);
    return [{
      char,
      advance: advances[i]!,
      ink: glyph.ink,
      cover: glyph.cover,
      left: (left + glyph.left - CELL.left) / EM,
      width: glyph.width / EM,
      height: glyph.height / EM,
      bottom: (top + glyph.bottom - CELL.baseline) / EM,
    }];
  });
  return { letters, key: `${hash.toString()}:${advances.join()}` };
}

/** Joined-up writing: long thin strokes instead of letters. */
function isJoinedUp(glyphs: readonly InkShape[]): boolean {
  let all = 0;
  let joined = 0;
  for (const { width, height, ink } of glyphs) {
    all += width * height;
    if (width > height * 2.2 && ink.reduce((sum, value) => sum + value, 0) < ink.length * 60) joined += width * height;
  }
  return joined > all / 2;
}

/** The same reading along a line turned around the middle of its baseline. */
function turnReading(style: WordStyleReading, by: number): WordStyleReading {
  if (by === 0) return style;
  const cos = Math.cos(by), sin = Math.sin(by);
  const { x, y } = style.baselineCenter;
  const turn = (at: Point): Point => ({ x: x + (at.x - x) * cos - (at.y - y) * sin, y: y + (at.x - x) * sin + (at.y - y) * cos });
  const [topLeft, topRight, bottomRight, bottomLeft] = style.tightQuad;
  return { ...style, angleRad: style.angleRad + by, tightQuad: [turn(topLeft), turn(topRight), turn(bottomRight), turn(bottomLeft)] };
}

/** The color of the ink itself, which is `strength` times as far from the ground as the middle of the old strokes. */
function fullInk({ inkHex, groundHex, inkReach }: WordStyleReading, strength: number): string {
  const ink = hexToRgba(inkHex), ground = hexToRgba(groundHex);
  const channel = (key: 'r' | 'g' | 'b') => {
    const behind = srgbToLinearChannel(ground[key]);
    return linearToSrgbChannel(behind + (srgbToLinearChannel(ink[key]) - behind) * Math.max(1, Math.min(inkReach, strength)));
  };
  return rgbaToHex({ r: channel('r'), g: channel('g'), b: channel('b'), a: 1 });
}

/** A font in one weight and slant, held against the old letters. */
interface Try {
  readonly option: FontOption;
  readonly weight: number;
  readonly italic: boolean;
  readonly key: string;
  readonly fit: FaceFit | null;
  readonly miss: number;
}

/** The fonts whose letters explain the old ones best, nearest first, each in its best weight and slant. */
export function rankNearestFonts(style: WordStyleReading, options: readonly FontOption[], limit = 4): FontMatches {
  const page = new OffscreenCanvas(COLUMNS * CELL.w, Math.ceil(ALPHABET.length / COLUMNS) * CELL.h)
    .getContext('2d', { willReadFrequently: true });
  if (!page) return { fonts: [], allCaps: false, style };
  const began = performance.now();
  // As the app will draw them: a browser makes small letters heavier than the font has them, pale ones most of all.
  page.fillStyle = style.inkHex;
  page.textRendering = style.capHeightPx / CAPITAL > 90 ? 'geometricPrecision' : 'auto';
  const joinedUp = isJoinedUp(style.glyphs);
  // Drawing spreads ink over whole pixels and so does measuring it, here and for the fonts, whose letters are larger.
  const soft = Math.sqrt(Math.max(0, (style.glyphSoftnessPx ** 2 + PIXEL_SOFTNESS ** 2) * (EM * CAPITAL / style.capHeightPx) ** 2 - 2 * PIXEL_SOFTNESS ** 2));

  const hold = (option: FontOption, weights: readonly number[], slants: readonly boolean[]): Try[] => weights.flatMap((weight) => (
    slants.map((italic) => {
      const { letters, key } = drawFace(page, option.value, weight, italic, soft);
      const fit = fitFace(style.glyphs, letters);
      return { option, weight, italic, key, fit, miss: (fit?.miss ?? 1) + (joinedUp && !option.handwriting ? 1 : 0) };
    })
  ));
  // Where a font draws two weights alike the first one stays.
  const nearest = (tries: readonly Try[]): Try => tries.reduce((best, next) => (next.miss < best.miss - 1e-4 ? next : best));

  const tried: Try[] = [];
  for (const option of options) {
    if (performance.now() - began > SEARCH_LIMIT_MS && tried.length >= limit) break;
    tried.push(nearest(hold(option, [400, 700], [false, true])));
  }
  const picked: Try[] = [];
  for (const next of tried.sort((a, b) => a.miss - b.miss)) {
    if (picked.length < limit && picked.every(({ key }) => key !== next.key)) picked.push(next);
  }
  const best = picked.map((next) => nearest([next, ...hold(next.option, FINE_WEIGHTS, [next.italic])])).sort((a, b) => a.miss - b.miss);

  const read = (fit: FaceFit | null | undefined) => (fit && fit.known > KNOWN_ENOUGH ? fit : null);
  const line = read(best[0]?.fit);
  const angle = style.angleRad + (line?.tiltRad ?? 0);
  return {
    fonts: best.map(({ option, weight, italic, fit }) => {
      const { sizePx, baselineShiftPx, tracking } = read(fit) ?? { sizePx: style.capHeightPx / CAPITAL, baselineShiftPx: 0, tracking: 0 };
      // Letters set a hair apart are letters set as the font has them.
      return { ...option, fontWeight: weight, italic, sizePx, baselineShiftPx, tracking: Math.abs(tracking) < 0.03 ? 0 : tracking };
    }),
    allCaps: line?.allCaps ?? false,
    // A sign this near to level is level.
    style: turnReading({ ...style, inkHex: fullInk(style, line?.strength ?? 1) }, (Math.abs(angle) < 0.6 * Math.PI / 180 ? 0 : angle) - style.angleRad),
  };
}
