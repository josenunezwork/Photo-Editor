import { describe, expect, it } from 'vitest';

import { fill, type Picture } from '@/lib/automation/programBox/kit/pictures';

import { COLORS, COLORS_ALSO } from './pixelColors';
import { DRAWN_ALSO } from './pixelDrawn';
import { EFFECTS_ALSO } from './pixelEffects';
import { FILTERS_ALSO } from './pixelFilters';
import { PIXEL_FAMILIES, pixelAlso, pixelKit, pixelNames } from './pixelKit';
import { LOOKS_ALSO } from './pixelLooks';
import { MASKS_ALSO } from './pixelMasks';
import { MEASURES, MEASURES_ALSO } from './pixelMeasures';
import { OVER_ALSO } from './pixelOver';
import { PATTERNS_ALSO } from './pixelPatterns';
import { SEEING_ALSO } from './pixelSeeing';
import { SHADING_ALSO } from './pixelShading';
import { SHAPES_ALSO } from './pixelShapes';
import { WARP_ALSO } from './pixelWarp';
import { WORDS_ALSO } from './pixelWords';

const noLetters = (): null => null, px = pixelKit(noLetters) as unknown as Readonly<Record<string, (...given: readonly unknown[]) => unknown>>;
const TWO_JOBS = ['brightness', 'lighten', 'darken', 'saturate', 'desaturate'];
/** A second word that is the first word of another family: the first word wins there, on purpose. */
const FIRST_WINS = ['frame', 'repeat', 'dots', 'desaturate'];
const ALL_ALSO: readonly Readonly<Record<string, string>>[] = [OVER_ALSO, SHAPES_ALSO, WARP_ALSO, MASKS_ALSO, MEASURES_ALSO, SEEING_ALSO, SHADING_ALSO, COLORS_ALSO, WORDS_ALSO, FILTERS_ALSO, DRAWN_ALSO, EFFECTS_ALSO, LOOKS_ALSO, PATTERNS_ALSO];
const pixelAt = ({ data, width }: Picture, x: number, y: number): readonly number[] => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];

describe('the deep floor put together', () => {
  it('holds every function of every family under its first name', () => {
    for (const family of Object.values(PIXEL_FAMILIES)) for (const [name, made] of Object.entries(family)) expect(TWO_JOBS.includes(name) ? typeof px[name] : px[name], name).toBe(TWO_JOBS.includes(name) ? 'function' : made);
    for (const name of ['text', 'fitText', 'measureText', 'textOnArc', 'badge']) expect(typeof px[name], name).toBe('function');
  });

  it('lets no family hide a first name of another without a word here', () => {
    const seen = new Map<string, string>();
    for (const [key, family] of Object.entries(PIXEL_FAMILIES)) for (const name of Object.keys(family)) { if (name !== 'brightness') expect(seen.get(name), `${name} in ${key}`).toBeUndefined(); seen.set(name, key); }
  });

  it('takes another word for a function and does the first, and lists only first names', () => {
    const first = new Set(pixelNames(noLetters));
    for (const also of ALL_ALSO) for (const [second, to] of Object.entries(also)) {
      if (second === 'distort') continue;
      if (first.has(second)) { expect(FIRST_WINS, second).toContain(second); continue; }
      expect(px[second], `${second} for ${to}`).toBe(second === 'scale' ? px['resize'] : px[to]);
    }
    expect(first.has('composite')).toBe(true);
    expect(first.has('blend')).toBe(false);
    expect(first.has('distort')).toBe(false);
    expect(pixelAlso('blend')).toBe('composite');
    expect(pixelAlso('dilate')).toBe('grow');
  });

  it('answers a word nobody made with the nearest and with what there is', () => {
    expect(() => px['gausianBlur']).toThrow(/px has no “gausianBlur”\. Nearest: px\.blur\. It has: composite, /u);
    expect(() => px['flibbertigibbet']).toThrow(/px has no “flibbertigibbet”\. It has: /u);
  });

  it('lets what is given decide where one word names two jobs', () => {
    const gray = fill(4, 4, '#808080'), red = fill(4, 4, '#c02020');
    expect(px['brightness']!(gray)).toBeCloseTo(0.5, 1);
    expect(pixelAt(px['brightness']!(gray, 0.4) as Picture, 0, 0)[0]).toBeGreaterThan(128);
    expect(px['lighten']!('#808080', 0.2)).toMatch(/^#[0-9a-f]{6}$/u);
    expect(pixelAt(px['lighten']!(gray, 0.4) as Picture, 0, 0)[0]).toBeGreaterThan(128);
    for (const name of ['lighten', 'darken', 'saturate']) expect(() => px[name]!(gray)).toThrow(`px.${name}(picture, 0.2)`);
    expect(pixelAt(px['darken']!(gray, 0.4) as Picture, 0, 0)[0]).toBeLessThan(128);
    expect(px['desaturate']!('#c02020', 1)).toMatch(/^#([0-9a-f]{2})\1\1$/u);
    const [r, g, b] = pixelAt(px['desaturate']!(red) as Picture, 1, 1);
    expect(r).toBe(g);
    expect(g).toBe(b);
    const moved = px['distort']!(red, (x: number, y: number) => [x, y]) as Picture, set = px['distort']!(red, [[0, 0], [4, 0], [4, 4], [0, 4]], { width: 4, height: 4 }) as Picture;
    expect(pixelAt(moved, 2, 2)).toEqual(pixelAt(red, 2, 2));
    expect(pixelAt(set, 2, 2)[0]).toBe(pixelAt(red, 2, 2)[0]);
  });

  it('has one way from a color to Lab and back, whoever wrote each half', () => {
    for (const color of ['#000000', '#ffffff', '#2f6b46', '#e2702a', '#7f7f7f']) {
      expect(COLORS.fromLab(MEASURES.toLab(color))).toBe(color);
      expect(MEASURES.colorDistance(color, color)).toBe(0);
    }
  });
});
