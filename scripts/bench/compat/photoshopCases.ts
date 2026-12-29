/**
 * One small made Photoshop file for each thing a PSD can hold. `picture` is what the file should look like, worked out here
 * from the published formula; a case without one is only compared with the independent reader. No file is a photograph.
 */
import { writePsdUint8Array, type AdjustmentLayer, type BlendMode, type Layer, type LayerMaskData, type Psd } from 'ag-psd';

import { writeLayeredPsd } from './writers';

export const CASE_WIDTH = 96;
export const CASE_HEIGHT = 64;

type Rgb = readonly [number, number, number];
type Rgba = readonly [number, number, number, number];
type Paint = (x: number, y: number) => Rgba;

export interface PhotoshopCase {
  readonly name: string;
  readonly area: string;
  readonly bytes: Uint8Array;
  /** Straight RGBA, 8 bit. */
  readonly picture?: Uint8Array;
}

const clamp = (value: number): number => Math.max(0, Math.min(255, value));
const paint = (width: number, height: number, at: Paint): Uint8ClampedArray => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data.set(at(x, y), (y * width + x) * 4);
  return data;
};

/** Ramps in every channel, so that a wrong curve, a wrong mode and a wrong place all show. */
const ground: Paint = (x, y) => [clamp(20 + x * 2.3), clamp(235 - y * 3.2), clamp(60 + ((x + y) * 5) % 160), 255];
const ink: Rgb = [200, 90, 40];
const box = { left: 24, top: 12, right: 72, bottom: 52 };
const inBox = (x: number, y: number): boolean => x >= box.left && x < box.right && y >= box.top && y < box.bottom;

const image = (width: number, height: number, at: Paint) => ({ width, height, data: paint(width, height, at) });
const whole = (name: string, at: Paint): Layer => ({ name, left: 0, top: 0, right: CASE_WIDTH, bottom: CASE_HEIGHT, imageData: image(CASE_WIDTH, CASE_HEIGHT, at) });
const boxed = (extra: Partial<Layer> = {}): Layer => ({ name: 'Box', ...box, imageData: image(box.right - box.left, box.bottom - box.top, () => [...ink, 255]), ...extra });
const mix = (under: Rgba, over: Rgb, share: number): Rgba => [0, 1, 2].map((c) => under[c]! + (over[c]! - under[c]!) * share).concat(255) as unknown as Rgba;

function build(name: string, area: string, children: Layer[], picture?: Paint, more: Partial<Psd> = {}): PhotoshopCase {
  const shown = picture ? paint(CASE_WIDTH, CASE_HEIGHT, picture) : undefined;
  const bytes = writePsdUint8Array({
    width: CASE_WIDTH, height: CASE_HEIGHT, colorMode: 3, bitsPerChannel: 8, channels: 3, children,
    // Without a known picture the file says so in plain gray, which no case looks like.
    imageData: { width: CASE_WIDTH, height: CASE_HEIGHT, data: shown ?? paint(CASE_WIDTH, CASE_HEIGHT, () => [128, 128, 128, 255]) }, ...more,
  }, { noBackground: true, generateThumbnail: false });
  return { name, area, bytes, ...(shown ? { picture: new Uint8Array(shown.buffer) } : {}) };
}

/** Separable modes on values from 0 to 1: `b` below, `s` above. */
const MODES: Partial<Record<BlendMode, (b: number, s: number) => number>> = {
  normal: (_b, s) => s,
  darken: Math.min,
  multiply: (b, s) => b * s,
  'color burn': (b, s) => (b >= 1 ? 1 : s <= 0 ? 0 : 1 - Math.min(1, (1 - b) / s)),
  'linear burn': (b, s) => Math.max(0, b + s - 1),
  lighten: Math.max,
  screen: (b, s) => b + s - b * s,
  'color dodge': (b, s) => (b <= 0 ? 0 : s >= 1 ? 1 : Math.min(1, b / (1 - s))),
  'linear dodge': (b, s) => Math.min(1, b + s),
  overlay: (b, s) => (b <= 0.5 ? 2 * b * s : 1 - 2 * (1 - b) * (1 - s)),
  'soft light': (b, s) => (s <= 0.5 ? b - (1 - 2 * s) * b * (1 - b) : b + (2 * s - 1) * (Math.sqrt(b) - b)),
  'hard light': (b, s) => (s <= 0.5 ? 2 * b * s : 1 - 2 * (1 - b) * (1 - s)),
  'vivid light': (b, s) => (s <= 0.5 ? (s <= 0 ? 0 : Math.max(0, 1 - (1 - b) / (2 * s))) : s >= 1 ? 1 : Math.min(1, b / (2 * (1 - s)))),
  'linear light': (b, s) => Math.max(0, Math.min(1, b + 2 * s - 1)),
  'pin light': (b, s) => (s <= 0.5 ? Math.min(b, 2 * s) : Math.max(b, 2 * s - 1)),
  difference: (b, s) => Math.abs(b - s),
  exclusion: (b, s) => b + s - 2 * b * s,
  subtract: (b, s) => Math.max(0, b - s),
  divide: (b, s) => (s <= 0 ? 1 : Math.min(1, b / s)),
};
const ONLY_JUDGED: readonly BlendMode[] = ['hard mix', 'dissolve', 'darker color', 'lighter color', 'hue', 'saturation', 'color', 'luminosity'];

const blended = (mode: BlendMode, share: number): Paint => (x, y) => {
  const under = ground(x, y);
  if (!inBox(x, y)) return under;
  return mix(under, [0, 1, 2].map((c) => 255 * MODES[mode]!(under[c]! / 255, ink[c]! / 255)) as unknown as Rgb, share);
};

const slug = (mode: string): string => mode.replaceAll(/[^a-z]+/g, '-');
const adjust = (adjustment: AdjustmentLayer, extra: Partial<Layer> = {}): Layer[] => [whole('Ground', ground), { name: 'Change', adjustment, ...extra }];
const each = (change: (value: number, channel: number) => number): Paint => (x, y) => {
  const [r, g, b] = ground(x, y);
  return [change(r, 0), change(g, 1), change(b, 2), 255];
};
const plain = { shadowInput: 0, highlightInput: 255, shadowOutput: 0, highlightOutput: 255, midtoneInput: 1 };
const leveled = { ...plain, shadowInput: 30, highlightInput: 220, midtoneInput: 1.3 };
const levels = (value: number): number => 255 * clamp(255 * (value - 30) / 190) ** (1 / 1.3) / 255 ** (1 / 1.3);
const zero = { a: 0, b: 0, c: 0, d: 0, hue: 0, saturation: 0, lightness: 0 };
const noInk = { c: 0, m: 0, y: 0, k: 0 };

const mask = (extra: Partial<LayerMaskData> = {}): LayerMaskData => ({
  left: box.left, top: box.top, right: box.right, bottom: box.bottom, defaultColor: 0,
  imageData: image(box.right - box.left, box.bottom - box.top, (x) => (x < 24 ? [255, 255, 255, 255] : [0, 0, 0, 255])), ...extra,
});
const triangle = {
  invert: false, notLink: false, disable: false, fillStartsWithAllPixels: false,
  paths: [{ open: false, operation: 'combine' as const, fillRule: 'non-zero' as const, knots: [[24, 52], [48, 12], [72, 52]].map(([x, y]) => ({ linked: false, points: [x!, y!, x!, y!, x!, y!] })) }],
};
const px = (value: number) => ({ units: 'Pixels' as const, value });
const black = { r: 0, g: 0, b: 0 };
const shade = { enabled: true, present: true, showInDialog: true, color: black, opacity: 0.6, blendMode: 'multiply' as const };
const stops = {
  colorStops: [{ color: { r: 20, g: 30, b: 90 }, location: 0, midpoint: 0.5 }, { color: { r: 250, g: 210, b: 120 }, location: 1, midpoint: 0.5 }],
  opacityStops: [{ opacity: 1, location: 0, midpoint: 0.5 }, { opacity: 1, location: 1, midpoint: 0.5 }],
};

/** A gray ground with a colored box, stored in each color mode: `under` and `over` are one value per channel as the file keeps them. */
function inMode(name: string, mode: number, depth: 8 | 16, under: readonly number[], over: readonly number[], colorModeData?: Uint8Array): PhotoshopCase {
  const full = depth === 8 ? 255 : 65535;
  const planes = (count: number, values: readonly number[]): number[][] => [...values, full].map((value) => Array.from({ length: count }, () => value));
  const picture = under.map((value, channel) => Array.from({ length: CASE_WIDTH * CASE_HEIGHT }, (_, at) => (inBox(at % CASE_WIDTH, Math.floor(at / CASE_WIDTH)) ? over[channel]! : value)));
  const width = box.right - box.left, height = box.bottom - box.top;
  // Photoshop allows no layers in Indexed and Multichannel.
  const layers = mode === 2 || mode === 7 ? [] : [
    { name: 'Ground', left: 0, top: 0, width: CASE_WIDTH, height: CASE_HEIGHT, planes: planes(CASE_WIDTH * CASE_HEIGHT, under) },
    { name: 'Box', left: box.left, top: box.top, width, height, planes: planes(width * height, over) },
  ];
  return { name, area: 'modes', bytes: writeLayeredPsd({ width: CASE_WIDTH, height: CASE_HEIGHT, depth, mode, colorModeData, picture, layers }) };
}

export function photoshopCases(): PhotoshopCase[] {
  const cases: PhotoshopCase[] = [];
  const add = (...args: Parameters<typeof build>): void => { cases.push(build(...args)); };
  const pair = (extra: Partial<Layer>): Layer[] => [whole('Ground', ground), boxed(extra)];

  for (const mode of Object.keys(MODES) as BlendMode[]) add(`blend-${slug(mode)}`, 'blend', pair({ blendMode: mode }), blended(mode, 1));
  for (const mode of ONLY_JUDGED) add(`blend-${slug(mode)}`, 'blend', pair({ blendMode: mode }));
  for (const mode of ['normal', 'multiply', 'screen'] as const) add(`opacity-50-${mode}`, 'opacity', pair({ blendMode: mode, opacity: 0.5 }), blended(mode, 0.5));
  add('fill-40', 'opacity', pair({ fillOpacity: 0.4 }), blended('normal', 0.4));
  add('fill-40-opacity-50', 'opacity', pair({ fillOpacity: 0.4, opacity: 0.5 }), blended('normal', 0.2));
  add('fill-0-with-stroke', 'opacity', pair({ fillOpacity: 0, effects: { stroke: [{ enabled: true, present: true, position: 'outside', fillType: 'color', blendMode: 'normal', opacity: 1, size: px(4), color: { r: 250, g: 240, b: 20 } }] } }));
  add('fill-40-linear-burn', 'opacity', pair({ fillOpacity: 0.4, blendMode: 'linear burn' }));
  const shadow: Paint = (x, y) => (inBox(x, y) ? [0, 0, 0, 128] : [0, 0, 0, 0]);
  add('soft-shadow', 'opacity', [whole('Paper', () => [255, 255, 255, 255]), whole('Shadow', shadow)], (x, y) => (inBox(x, y) ? [127, 127, 127, 255] : [255, 255, 255, 255]));
  add('soft-shadow-multiply', 'opacity', [whole('Paper', () => [255, 255, 255, 255]), { ...whole('Shadow', shadow), blendMode: 'multiply' }], (x, y) => (inBox(x, y) ? [127, 127, 127, 255] : [255, 255, 255, 255]));
  add('opacity-50-linear-light', 'opacity', pair({ blendMode: 'linear light', opacity: 0.5 }), blended('linear light', 0.5));
  add('hidden-layer', 'layers', pair({ hidden: true }), ground);

  add('group-pass-through', 'groups', [whole('Ground', ground), { name: 'Set', opened: true, blendMode: 'pass through', children: [boxed({ blendMode: 'multiply' })] }], blended('multiply', 1));
  add('group-isolated', 'groups', [whole('Ground', ground), { name: 'Set', opened: true, blendMode: 'normal', children: [boxed({ blendMode: 'multiply' })] }], blended('normal', 1));
  add('group-opacity-50', 'groups', [whole('Ground', ground), { name: 'Set', opened: true, blendMode: 'normal', opacity: 0.5, children: [boxed()] }], blended('normal', 0.5));
  add('group-isolated-higher', 'groups', [whole('Ground', ground), { name: 'Set', opened: true, blendMode: 'normal', children: [{ ...boxed(), name: 'Low', right: 48, imageData: image(24, 40, () => [255, 255, 255, 255]) }, boxed({ blendMode: 'multiply' })] }], blended('normal', 1));
  add('group-mask', 'groups', [whole('Ground', ground), { name: 'Set', opened: true, blendMode: 'normal', mask: mask(), children: [boxed()] }], (x, y) => (x < 48 ? blended('normal', 1)(x, y) : ground(x, y)));
  add('artboard', 'groups', [{ name: 'Board', opened: true, blendMode: 'pass through', artboard: { rect: { left: 0, top: 0, right: CASE_WIDTH, bottom: CASE_HEIGHT }, presetName: '', color: { r: 240, g: 240, b: 240 }, backgroundType: 1 }, children: [boxed()] }],
    (x, y) => (inBox(x, y) ? [...ink, 255] : [240, 240, 240, 255]), { artboards: { count: 1 } });
  add('clipping', 'clipping', [whole('Ground', ground), boxed(), { ...whole('Clipped', () => [30, 60, 200, 255]), clipping: true }], (x, y) => (inBox(x, y) ? [30, 60, 200, 255] : ground(x, y)));

  const half: Paint = (x, y) => (x < 48 ? blended('normal', 1)(x, y) : ground(x, y));
  add('mask-pixels', 'masks', pair({ mask: mask() }), half);
  add('mask-off', 'masks', pair({ mask: mask({ disabled: true }) }), blended('normal', 1));
  add('mask-density-60', 'masks', pair({ mask: mask({ userMaskDensity: 0.6 }) }), (x, y) => (x < 48 ? blended('normal', 1)(x, y) : blended('normal', 0.4)(x, y)));
  add('mask-feather-5', 'masks', pair({ mask: mask({ userMaskFeather: 5 }) }));
  add('mask-vector-only', 'masks', pair({ vectorMask: triangle }));

  const range = (from: readonly number[]) => ({ compositeGrayBlendSource: [0, 0, 255, 255], compositeGraphBlendDestinationRange: [...from], ranges: [0, 1, 2].map(() => ({ sourceRange: [0, 0, 255, 255], destRange: [0, 0, 255, 255] })) });
  add('blend-if-under', 'blend if', pair({ blendingRanges: range([100, 100, 255, 255]) }));

  add('adjust-levels', 'adjustments', adjust({ type: 'levels', rgb: leveled, red: plain, green: plain, blue: plain }), each(levels));
  add('adjust-levels-red', 'adjustments', adjust({ type: 'levels', rgb: plain, red: leveled, green: plain, blue: plain }), each((v, c) => (c === 0 ? levels(v) : v)));
  add('adjust-levels-clipped', 'adjustments', [...pair({}), { name: 'Change', clipping: true, adjustment: { type: 'levels', rgb: leveled, red: plain, green: plain, blue: plain } }],
    (x, y) => (inBox(x, y) ? [...ink.map(levels), 255] as unknown as Rgba : ground(x, y)));
  add('adjust-levels-masked', 'adjustments', adjust({ type: 'levels', rgb: leveled, red: plain, green: plain, blue: plain }, { mask: mask({ defaultColor: 0 }) }), (x, y) => (inBox(x, y) && x < 48 ? each(levels)(x, y) : ground(x, y)));
  add('adjust-curves', 'adjustments', adjust({ type: 'curves', rgb: [{ input: 0, output: 0 }, { input: 90, output: 130 }, { input: 255, output: 255 }] }));
  add('adjust-curves-straight', 'adjustments', adjust({ type: 'curves', rgb: [{ input: 0, output: 40 }, { input: 255, output: 200 }] }), each((v) => 40 + v * 160 / 255));
  add('adjust-invert', 'adjustments', adjust({ type: 'invert' }), each((v) => 255 - v));
  add('adjust-invert-50', 'adjustments', adjust({ type: 'invert' }, { opacity: 0.5 }), each((v) => 127.5 + 0 * v));
  add('adjust-posterize-4', 'adjustments', adjust({ type: 'posterize', levels: 4 }), each((v) => Math.min(3, Math.floor(v * 4 / 256)) * 85));
  add('adjust-threshold-128', 'adjustments', adjust({ type: 'threshold', level: 128 }));
  add('adjust-brightness', 'adjustments', adjust({ type: 'brightness/contrast', brightness: 30, contrast: 20, useLegacy: false }));
  add('adjust-brightness-legacy', 'adjustments', adjust({ type: 'brightness/contrast', brightness: 30, contrast: 0, useLegacy: true }), each((v) => clamp(v + 30)));
  add('adjust-exposure', 'adjustments', adjust({ type: 'exposure', exposure: 0.7, offset: 0, gamma: 1 }));
  add('adjust-hue-saturation', 'adjustments', adjust({ type: 'hue/saturation', master: { ...zero, hue: 30, saturation: -40 } }));
  add('adjust-hue-saturation-gray', 'adjustments', adjust({ type: 'hue/saturation', master: { ...zero, saturation: -100 } }));
  add('adjust-vibrance', 'adjustments', adjust({ type: 'vibrance', vibrance: 50, saturation: 10 }));
  add('adjust-color-balance', 'adjustments', adjust({ type: 'color balance', shadows: { cyanRed: 0, magentaGreen: 0, yellowBlue: 0 }, midtones: { cyanRed: 30, magentaGreen: 0, yellowBlue: -30 }, highlights: { cyanRed: 0, magentaGreen: 0, yellowBlue: 0 }, preserveLuminosity: true }));
  add('adjust-black-white', 'adjustments', adjust({ type: 'black & white', reds: 40, yellows: 60, greens: 40, cyans: 60, blues: 20, magentas: 80, useTint: false }));
  add('adjust-photo-filter', 'adjustments', adjust({ type: 'photo filter', color: { r: 236, g: 138, b: 0 }, density: 25, preserveLuminosity: true }));
  add('adjust-channel-mixer', 'adjustments', adjust({ type: 'channel mixer', monochrome: false, red: { red: 70, green: 30, blue: 0, constant: 0 }, green: { red: 0, green: 100, blue: 0, constant: 0 }, blue: { red: 0, green: 20, blue: 80, constant: 0 } }),
    (x, y) => { const [r, g, b] = ground(x, y); return [r * 0.7 + g * 0.3, g, g * 0.2 + b * 0.8, 255]; });
  add('adjust-gradient-map', 'adjustments', adjust({ type: 'gradient map', gradientType: 'solid', name: 'Two', smoothness: 0, ...stops }));
  add('adjust-selective-color', 'adjustments', adjust({ type: 'selective color', mode: 'relative', reds: { c: -30, m: 0, y: 20, k: 0 }, yellows: noInk, greens: noInk, cyans: noInk, blues: noInk, magentas: noInk, whites: noInk, neutrals: noInk, blacks: noInk }));

  add('fill-color', 'fills', [{ name: 'Paper', vectorFill: { type: 'color', color: { r: 230, g: 220, b: 200 } } }, boxed()], (x, y) => (inBox(x, y) ? [...ink, 255] : [230, 220, 200, 255]));
  add('fill-color-masked', 'fills', [whole('Ground', ground), { name: 'Paper', vectorFill: { type: 'color', color: { r: 230, g: 220, b: 200 } }, mask: mask() }], (x, y) => (inBox(x, y) && x < 48 ? [230, 220, 200, 255] : ground(x, y)));
  add('fill-gradient', 'fills', [{ name: 'Sky', vectorFill: { type: 'solid', name: 'Two', smoothness: 0, style: 'linear', angle: 0, scale: 100, ...stops } }, boxed()]);
  add('shape-without-pixels', 'fills', [whole('Ground', ground), { name: 'Shape', vectorFill: { type: 'color', color: { r: 30, g: 60, b: 200 } }, vectorMask: triangle }]);

  const effect = (name: string, effects: Layer['effects']): void => add(`effect-${name}`, 'effects', pair({ effects }));
  effect('drop-shadow', { dropShadow: [{ ...shade, angle: 120, distance: px(6), size: px(6), choke: px(0), useGlobalLight: false }] });
  add('effect-drop-shadow-hard', 'effects', pair({ effects: { dropShadow: [{ ...shade, angle: 180, distance: px(6), size: px(0), choke: px(0), useGlobalLight: false }] } }),
    (x, y) => (inBox(x, y) ? [...ink, 255] : inBox(x - 6, y) ? mix(ground(x, y), [0, 0, 0], 0.6) : ground(x, y)));
  effect('drop-shadow-spread', { dropShadow: [{ ...shade, angle: 120, distance: px(6), size: px(6), choke: px(50), useGlobalLight: false }] });
  effect('inner-shadow', { innerShadow: [{ ...shade, angle: 120, distance: px(5), size: px(5), choke: px(0), useGlobalLight: false }] });
  // ag-psd writes the technique, but its type for this effect does not know it.
  effect('outer-glow', { outerGlow: { enabled: true, present: true, blendMode: 'screen', color: { r: 255, g: 255, b: 190 }, opacity: 0.75, size: px(8), choke: px(0), range: 0.5, ...{ technique: 'softer' } } });
  effect('stroke', { stroke: [{ enabled: true, present: true, position: 'outside', fillType: 'color', blendMode: 'normal', opacity: 1, size: px(4), color: { r: 250, g: 240, b: 20 } }] });
  effect('color-overlay', { solidFill: [{ enabled: true, present: true, blendMode: 'normal', color: { r: 30, g: 160, b: 90 }, opacity: 1 }] });
  effect('gradient-overlay', { gradientOverlay: [{ enabled: true, present: true, blendMode: 'normal', opacity: 1, type: 'linear', angle: 90, scale: 1, align: true, reverse: false, dither: false, gradient: { type: 'solid', name: 'Two', smoothness: 0, ...stops } }] });
  add('effect-on-group', 'effects', [whole('Ground', ground), { name: 'Set', opened: true, blendMode: 'normal', effects: { dropShadow: [{ ...shade, angle: 120, distance: px(6), size: px(6), choke: px(0), useGlobalLight: false }] }, children: [boxed()] }]);

  add('text-point', 'text', pair({ name: 'Words', text: { text: 'Sale', transform: [1, 0, 0, 1, 24, 40], style: { font: { name: 'ArialMT' }, fontSize: 24, fillColor: { r: 200, g: 90, b: 40 } } } }), blended('normal', 1));
  add('guides', 'document', pair({}), blended('normal', 1), { imageResources: { gridAndGuidesInformation: { guides: [{ direction: 'vertical', location: 48 }] } } });

  cases.push(
    inMode('mode-gray', 1, 8, [200], [60]), inMode('mode-rgb16', 3, 16, [51400, 51400, 51400], [51400, 23130, 10280]),
    inMode('mode-cmyk', 4, 8, [200, 200, 200, 255], [250, 90, 40, 255]), inMode('mode-cmyk16', 4, 16, [51400, 51400, 51400, 65535], [64250, 23130, 10280, 65535]),
    inMode('mode-lab', 9, 8, [200, 128, 128], [130, 170, 170]), inMode('mode-lab16', 9, 16, [51400, 32896, 32896], [33410, 43690, 43690]),
    inMode('mode-indexed', 2, 8, [0], [1], Uint8Array.from({ length: 768 }, (_, at) => (at % 256 === 1 ? [200, 90, 40][Math.floor(at / 256)]! : 200))),
    inMode('mode-multichannel', 7, 8, [200, 200, 200], [250, 90, 40]), inMode('mode-duotone', 8, 8, [200], [60], new Uint8Array(524)),
  );
  return cases;
}
