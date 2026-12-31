import { describe, expect, it } from 'vitest';

import { mix } from '@/lib/automation/programBox/kit/lineRules';
import { colorText } from '@/lib/automation/programBox/kit/pictures';
import { colorContrastRatio } from '@/lib/color/colorContrast';
import { colorHarmonySwatches } from '@/lib/color/colorHarmony';

import { COLORS, COLORS_ALSO, readColorBytes } from './pixelColors';

const { contrastRatio, darken, desaturate, fromHsl, fromLab, fromOklch, harmonies, isGray, isLight, lighten, mixColors, nameOf, nearest, ramp, readableOn, saturate, toHsl, toOklch } = COLORS;
/** Colors spread over all there are: 4096 of them. */
const SOME = Array.from({ length: 4096 }, (_, n) => colorText([(n >> 8) * 17, (n >> 4 & 15) * 17, (n & 15) * 17]));
/** How far two colors lie apart in OKLab, where 0.02 can just be seen. */
const apart = (one: string, other: string): number => { const [l, c, h] = toOklch(one), [toL, toC, toH] = toOklch(other), turn = Math.PI / 180; return Math.hypot(l - toL, c * Math.cos(h * turn) - toC * Math.cos(toH * turn), c * Math.sin(h * turn) - toC * Math.sin(toH * turn)); };

describe('a color is read in every form the deep floor takes', () => {
  it('takes hex long and short, and lists of three or four bytes, also typed ones', () => {
    expect(readColorBytes('#2F6B46', 'x')).toEqual([47, 107, 70, 255]);
    expect(readColorBytes(' #abc ', 'x')).toEqual([170, 187, 204, 255]);
    expect(readColorBytes([47.4, 106.6, 70], 'x')).toEqual([47, 107, 70, 255]);
    expect(readColorBytes(Uint8ClampedArray.of(1, 2, 3, 4), 'x')).toEqual([1, 2, 3, 4]);
  });
  it('refuses what is no color, and says what is one', () => {
    expect(() => toHsl('white')).toThrow(/“white” is not a color here: toHsl takes '#rrggbb', '#rgb', \[r, g, b\] or \[r, g, b, a\]/u);
    expect(() => lighten([1, 2] as never, 0.5)).toThrow(/\[1, 2\] is not a color here: lighten takes/u);
    expect(() => nameOf([0, 0, 300])).toThrow(/\[0, 0, 300\] is not a color here/u);
    expect(() => isLight({ width: 1, height: 1, data: [] } as never)).toThrow(/a picture is not a color here.*averageColor\(picture\)/u);
  });
});

describe('colors as hue, saturation and lightness', () => {
  it('gives the three numbers of a color, and the color of three numbers', () => {
    expect(toHsl('#ff0000')).toEqual([0, 1, 0.5]);
    expect(toHsl('#00ff00')).toEqual([120, 1, 0.5]);
    expect(toHsl('#808080')).toEqual([0, 0, 0.502]);
    expect(toHsl(47, 107, 70)).toEqual(toHsl('#2f6b46'));
    expect(toHsl('#2f6b46')).toEqual([143, 0.3896, 0.302]);
    expect(fromHsl([120, 1, 0.5])).toBe('#00ff00');
    expect(fromHsl(240, 1, 0.5)).toBe('#0000ff');
    expect(fromHsl({ h: 0, s: 0, l: 1 })).toBe('#ffffff');
  });
  it('lets a hue go round the wheel', () => {
    expect([fromHsl([480, 1, 0.5]), fromHsl([-240, 1, 0.5])]).toEqual(['#00ff00', '#00ff00']);
  });
  it('comes back to the same color for every color', () => {
    expect(SOME.filter((one) => fromHsl(toHsl(one)) !== one)).toEqual([]);
  });
  it('refuses percents and a color in place of the three numbers', () => {
    expect(() => fromHsl([120, 50, 50])).toThrow(/fromHsl: saturation goes from 0 to 1, not 50\. It is a share/u);
    expect(() => fromHsl('#ff0000' as never)).toThrow(/fromHsl takes \[hue, saturation, lightness\], not “#ff0000”\. toHsl\(color\) gives them/u);
    expect(() => fromHsl([120, 1] as never)).toThrow(/fromHsl takes \[hue, saturation, lightness\], not \[120, 1\]/u);
  });
});

describe('colors of Lab and of OKLCH', () => {
  it('gives the color of L, a and b against the white of a screen', () => {
    expect([fromLab([100, 0, 0]), fromLab([0, 0, 0]), fromLab(53.24, 80.09, 67.2), fromLab({ l: 32.3, a: 79.19, b: -107.86 }), fromLab([87.73, -86.18, 83.18])]).toEqual(['#ffffff', '#000000', '#ff0000', '#0000ff', '#00ff00']);
  });
  it('gives lightness, chroma and hue, and has no hue for a gray', () => {
    expect([toOklch('#ffffff'), toOklch('#000000'), toOklch('#636363')]).toEqual([[1, 0, 0], [0, 0, 0], [0.4997, 0, 0]]);
    expect(toOklch('#ff0000')).toEqual([0.62796, 0.25768, 29.234]);
    expect(toOklch(255, 0, 0)).toEqual(toOklch([255, 0, 0]));
    expect(fromOklch([0.62796, 0.25768, 29.234])).toBe('#ff0000');
    expect(fromOklch(0.5, 0, 123)).toBe('#636363');
  });
  it('comes back to the same color for every color, the strongest blue too', () => {
    expect(SOME.filter((one) => fromOklch(toOklch(one)) !== one)).toEqual([]);
    expect(fromOklch(toOklch('#000fff'))).toBe('#000fff');
  });
  it('keeps lightness and hue of a color no screen shows, and takes its chroma back', () => {
    const [l, c, h] = toOklch(fromOklch([0.7, 0.4, 150]));
    expect(Math.abs(l - 0.7)).toBeLessThan(0.005);
    expect(Math.abs(h - 150)).toBeLessThan(1);
    expect(c).toBeGreaterThan(0.15);
    expect(c).toBeLessThan(0.25);
    const [, , hue] = toOklch(fromLab([50, 120, -120]));
    expect(Math.abs(hue - toOklch(fromLab([50, 60, -60]))[2])).toBeLessThan(12);
  });
  it('refuses numbers outside of their range', () => {
    expect(() => fromLab([120, 0, 0])).toThrow(/fromLab: L goes from 0 to 100, not 120/u);
    expect(() => fromOklch([0.5, 50, 20])).toThrow(/fromOklch: chroma goes from 0 to 0\.5, not 50\. Gray is 0/u);
    expect(() => fromOklch([0.5, 0.1])).toThrow(/fromOklch takes \[lightness, chroma, hue\]/u);
    expect(() => fromLab([50, 'red', 0] as never)).toThrow(/fromLab: a must be a number, not “red”/u);
    expect(() => toOklch('#12')).toThrow(/“#12” is not a color here: toOklch takes '#rrggbb', '#rgb'/u);
    expect(() => toOklch(300, 0, 0)).toThrow(/\[300, 0, 0\] is not a color here: toOklch takes/u);
  });
});

describe('a color moved by a share', () => {
  it('goes halfway to white and to black as the eye sees it, and all the way', () => {
    expect([lighten('#000000', 0.5), darken('#ffffff', 0.5), lighten('#2f6b46', 1), darken('#2f6b46', { by: 1 })]).toEqual(['#636363', '#636363', '#ffffff', '#000000']);
    expect([lighten('#2f6b46', 0.3), darken('#2f6b46', 0.3)]).toEqual(['#6d967a', '#193f28']);
  });
  it('takes all chroma away, and gives as much as a screen has', () => {
    expect([desaturate('#ff0000', 1), saturate('#ff0000', 0.5), saturate('#808080', 1)]).toEqual(['#888888', '#ff0000', '#808080']);
    const [light, weak, hue] = toOklch('#6d967a'), [toLight, strong, toHue] = toOklch(saturate('#6d967a', 1)), half = toOklch(saturate('#6d967a', 0.5))[1];
    expect(strong).toBeGreaterThan(weak * 2);
    expect(Math.abs(half - (weak + strong) / 2)).toBeLessThan(0.004);
    expect([Math.abs(toLight - light) < 0.005, Math.abs(toHue - hue) < 1]).toEqual([true, true]);
  });
  it('leaves every color as it is by a share of 0', () => {
    expect(SOME.filter((one) => lighten(one, 0) !== one || darken(one, 0) !== one || saturate(one, 0) !== one || desaturate(one, 0) !== one)).toEqual([]);
  });
  it('never jumps: a blue goes darker and grayer in even steps', () => {
    const steps = [0, 0.25, 0.5, 0.75, 1].map((by) => darken('#0000ff', by)), grays = [0, 0.25, 0.5, 0.75, 1].map((by) => desaturate('#0000ff', by));
    for (const all of [steps, grays]) { const far = all.slice(1).map((one, at) => apart(one, all[at]!)); expect(Math.max(...far) / Math.min(...far)).toBeLessThan(1.1); }
  });
  it('refuses a share that is none', () => {
    expect(() => lighten('#ffffff', 20)).toThrow(/lighten: by goes from 0 to 1, not 20\. It is the share of the way to white/u);
    expect(() => darken('#ffffff', undefined as never)).toThrow(/darken: by is a number from 0 to 1, not undefined\. It is the share of the way to black/u);
    expect(() => lighten('#000000', '0.5' as never)).toThrow(/lighten: by is a number from 0 to 1, not “0\.5”/u);
    expect(() => saturate('#ffffff', { much: 1 } as never)).toThrow(/saturate takes \{by\}, not much/u);
    expect(() => desaturate('#ffffff', -0.1)).toThrow(/desaturate: by goes from 0 to 1, not -0\.1/u);
  });
});

describe('several colors as one, and one as several', () => {
  it('mixes a list by its parts, and two colors as mix of the kit does', () => {
    expect([mixColors(['#000000', '#ffffff']), mixColors(['#ff0000', '#ffffff'], [1, 3]), mixColors(['#ff0000', '#00ff00', '#0000ff'], { shares: [0, 0, 1] }), mixColors(['#123456'])]).toEqual(['#808080', '#ffbfbf', '#0000ff', '#123456']);
    expect([mixColors('#000', '#fff', 0.25), mixColors(['#000', '#fff'], 0.25), mixColors('#000', '#fff')]).toEqual(['#404040', '#404040', '#808080']);
    expect(mixColors([255, 0, 0], [0, 0, 255])).toBe(colorText(mix('#ff0000', '#0000ff', 0.5)));
  });
  it('refuses shares that do not fit the colors', () => {
    expect(() => mixColors(['#000000', '#ffffff'], [1])).toThrow(/mixColors: 2 colors need as many shares, not 1/u);
    expect(() => mixColors(['#000000', '#ffffff'], [0, 0])).toThrow(/the shares are all 0/u);
    expect(() => mixColors([])).toThrow(/mixColors takes a list of colors, like \['#1b4332', '#ffd400'\]/u);
    expect(() => mixColors('#000', '#fff', 5)).toThrow(/the share of the second color goes from 0 to 1, not 5/u);
  });
  it('steps from one color to another evenly for the eye, with both ends', () => {
    expect(ramp('#000000', '#ffffff', 3)).toEqual(['#000000', '#636363', '#ffffff']);
    expect(ramp('#fff', [0, 0, 0], { steps: 2 })).toEqual(['#ffffff', '#000000']);
    expect(ramp(['#000000', '#ffffff'], 3)).toEqual(['#000000', '#636363', '#ffffff']);
    expect(ramp(['#000000', '#636363', '#ffffff'], 5)).toEqual(['#000000', '#222222', '#636363', '#aeaeae', '#ffffff']);
    expect(ramp(['#ff0000', '#ff0000', '#0000ff'], 2)).toEqual(['#ff0000', '#0000ff']);
    const all = ramp('#2f6b46', '#ffd400', 9), far = all.slice(1).map((one, at) => apart(one, all[at]!));
    expect([all[0], all[8], all.length]).toEqual(['#2f6b46', '#ffd400', 9]);
    expect(Math.max(...far) / Math.min(...far)).toBeLessThan(1.1);
  });
  it('refuses a number of steps that is none', () => {
    expect(() => ramp('#000', '#fff', 1)).toThrow(/ramp: steps goes from 2 to 256, not 1\. It counts both ends/u);
    expect(() => ramp('#000', '#fff', 2.5)).toThrow(/ramp: steps is a whole number from 2 to 256, not 2\.5/u);
    expect(() => ramp(['#000'], 3)).toThrow(/ramp steps between two colors or more, not from one alone/u);
    expect(() => ramp(['#000', '#fff'], undefined as never)).toThrow(/ramp: steps is a number from 2 to 256, not undefined\. It counts both ends/u);
  });
  it('turns the color wheel for the colors that go with one', () => {
    expect(harmonies('#ff0000', 'complement')).toEqual(['#00ffff']);
    expect(harmonies('#ff0000', 'analogous')).toEqual(['#ff0080', '#ff8000']);
    expect(harmonies('#ff0000', 'triad')).toEqual(['#00ff00', '#0000ff']);
    expect(harmonies('#ff0000', 'split')).toEqual(['#00ff80', '#0080ff']);
    expect(harmonies('#ff0000', { kind: 'tetrad' })).toEqual(['#80ff00', '#00ffff', '#8000ff']);
    expect(harmonies('#808080', 'triad')).toEqual(['#808080', '#808080']);
    expect(harmonies('#f00', 'Complementary' as never)).toEqual(['#00ffff']);
  });
  it('turns it as the swatches of the app do', () => {
    for (const color of ['#2f6b46', '#ffd400', '#1b4332', '#c0392b']) {
      const own = Object.fromEntries(colorHarmonySwatches(color).map((one) => [one.id, one.color]));
      expect([harmonies(color, 'complement'), harmonies(color, 'analogous'), harmonies(color, 'triad')]).toEqual([[own.complement], [own['analog-left'], own['analog-right']], [own['triad-left'], own['triad-right']]]);
    }
  });
  it('refuses a kind it has not', () => {
    expect(() => harmonies('#ff0000', 'rainbow' as never)).toThrow(/harmonies: kind is 'complement', 'analogous', 'triad', 'split' or 'tetrad', not “rainbow”/u);
    expect(() => harmonies('#ff0000', 'constructor' as never)).toThrow(/not “constructor”/u);
    expect(() => harmonies('#ff0000', undefined as never)).toThrow(/not undefined/u);
  });
});

describe('colors that read on each other, and belong to a palette', () => {
  it('reckons contrast as the rules for readable text do, and never rounds it up', () => {
    expect([contrastRatio('#000', '#fff'), contrastRatio('#fff', '#fff'), contrastRatio('#777777', '#ffffff'), contrastRatio('#ffffff', '#767676')]).toEqual([21, 1, 4.47, 4.54]);
    for (const [one, other] of [['#2f6b46', '#ffd400'], ['#1b4332', '#ffffff'], ['#c0392b', '#000000']] as const) expect(contrastRatio(one, other)).toBe(Math.floor(colorContrastRatio(one, other) * 100) / 100);
    expect(() => contrastRatio('#000', 'white')).toThrow(/“white” is not a color here: contrastRatio takes/u);
  });
  it('gives black or white, or the one of a list, that reads best on a ground', () => {
    expect([readableOn('#ffffff'), readableOn('#000000'), readableOn('#2f6b46')]).toEqual([{ color: '#000000', ratio: 21 }, { color: '#ffffff', ratio: 21 }, { color: '#ffffff', ratio: 6.33 }]);
    expect(readableOn('#ffffff', { from: ['#777777', '#767676'] })).toEqual({ color: '#767676', ratio: 4.54 });
    expect(readableOn('#ffffff', ['#ffd400', '#1b4332'])).toEqual({ color: '#1b4332', ratio: contrastRatio('#1b4332', '#fff') });
    expect(readableOn('#ffffff', { from: '#777777', least: 3 })).toEqual({ color: '#777777', ratio: 4.47 });
    expect(SOME.filter((one) => readableOn(one).ratio < 4.5)).toEqual([]);
  });
  it('says so when nothing reads well enough, and names the next step', () => {
    expect(() => readableOn('#ffffff', { from: ['#777777'] })).toThrow(/none of these colors reaches a contrast of 4\.5 on #ffffff; #777777 comes nearest with 4\.47\. Give more colors in from/u);
    expect(() => readableOn('#808080', { least: 7 })).toThrow(/neither black nor white reaches a contrast of 7 on #808080; #000000 comes nearest with 5\.31\. Take a lower least/u);
    expect(() => readableOn('#808080', { least: 30 })).toThrow(/readableOn: least goes from 1 to 21, not 30/u);
    expect(() => readableOn('#808080', { most: 3 } as never)).toThrow(/readableOn takes \{least, from\}, not most/u);
  });
  it('finds the color of a palette that comes nearest', () => {
    expect(nearest('#ff0000', ['#000000', '#ff0000'])).toEqual({ color: '#ff0000', at: 1, distance: 0 });
    expect(nearest('#000', ['#fff'])).toEqual({ color: '#ffffff', at: 0, distance: 100 });
    expect(nearest('#fe0000', ['#00ff00', [255, 0, 0], '#0000ff'])).toEqual({ color: '#ff0000', at: 1, distance: 0.21 });
    expect(nearest('#2e6a45', ['#1b4332', '#2f6b46', '#ffd400']).at).toBe(1);
    expect(() => nearest('#ff0000', [])).toThrow(/nearest takes a list of colors, like/u);
  });
  it('names a color, and tells gray from color and light from dark', () => {
    expect([nameOf('#ffffff'), nameOf('#000'), nameOf([214, 48, 49]), nameOf('transparent'), nameOf([9, 9, 9, 0])]).toEqual(['white', 'black', 'red', 'transparent', 'transparent']);
    expect([isGray('#808080'), isGray([120, 124, 128]), isGray([120, 124, 129]), isGray([120, 124, 129], 9), isGray([120, 124, 129], { apart: 9 }), isGray('#ff0000')]).toEqual([true, true, false, true, true, false]);
    expect([isLight('#ffffff'), isLight('#000000'), isLight('#777777'), isLight('#707070'), isLight('#ffd400'), isLight('#1b4332')]).toEqual([true, false, true, false, true, false]);
    expect(SOME.filter((one) => isLight(one) !== (readableOn(one).color === '#000000'))).toEqual([]);
    expect(() => isGray('#808080', 300)).toThrow(/isGray: apart goes from 0 to 255, not 300/u);
    // Of wood, of clay, of a pale wall: an orange with little light is a brown.
    expect(['#8b4513', '#733b1e', '#a2bdce', '#f1ad98', '#ff8800', '#008080', '#c8553d'].map((one) => nameOf(one))).toEqual(['brown', 'dark brown', 'light blue', 'salmon', 'orange', 'teal', 'red']);
    expect(() => nameOf('white')).toThrow(/“white” is not a color here: nameOf takes/u);
    expect(() => isLight(undefined as never)).toThrow(/undefined is not a color here: isLight takes/u);
  });
});

it('writes every second name back as a first one, and takes no first name for it', () => {
  expect(Object.entries(COLORS_ALSO).filter(([second, first]) => typeof COLORS[first] !== 'function' || second in COLORS)).toEqual([]);
});
