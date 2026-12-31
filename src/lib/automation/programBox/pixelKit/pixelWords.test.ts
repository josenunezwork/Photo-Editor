import { describe, expect, it } from 'vitest';

import { makeCommands } from '@/lib/automation/programBox/kit/commands';
import type { KitFolder } from '@/lib/automation/programBox/kit/folder';
import { disc, letter, rounded, shape } from '@/lib/automation/programBox/kit/lettering/paint';
import { blankPicture, readColor, type Picture } from '@/lib/automation/programBox/kit/pictures';

import { pixelKit } from './pixelKit';
import { WORDS_ALSO, wordsKit, type Drawer } from './pixelWords';

/** How often the drawer was asked. */
let asked = 0;
/**
 * Letters as the box draws them, for a computer without a window: each a block half as wide as it is high, standing on its line, one height
 * from the next, and a space leaves its room clear. The line begins one height in, and lines lie 1.25 heights apart.
 */
const blocks: Drawer = (text, { color, font, size }) => {
  asked += 1;
  if (font === 'Nowhere') return null;
  const lines = text.split('\n'), out = blankPicture(Math.ceil(size * (Math.max(...lines.map((line) => [...line].length)) + 2)), Math.ceil(size * (1.25 * lines.length + 1))), ink = [...readColor(color), 255];
  lines.forEach((line, row) => [...line].forEach((one, n) => {
    const left = Math.round(size * (1 + n)), top = Math.round(size * (1.25 * row + 0.25)), bottom = Math.round(size * (1.25 * row + 1.25));
    if (one !== ' ') for (let y = top; y < bottom; y += 1) for (let x = left; x < left + Math.round(size / 2); x += 1) out.data.set(ink, (y * out.width + x) * 4);
  }));
  return out;
};
/** A picture in signs: # painted, + in part, . clear. */
const rows = ({ data, height, width }: Picture): string[] => Array.from({ length: height }, (_, y) => Array.from({ length: width }, (__, x) => { const a = data[(y * width + x) * 4 + 3]!; return a === 255 ? '#' : a ? '+' : '.'; }).join(''));
const at = ({ data, width }: Picture, x: number, y: number): number[] => [...data.slice((y * width + x) * 4, (y * width + x) * 4 + 4)];
const { badge, fitText, measureText, text, textOnArc } = wordsKit(blocks);

describe('words as a picture', () => {
  it('cuts them to what is painted, in their color', () => {
    const made = text('ab', { height: 4, color: '#f00' });
    expect(rows(made)).toEqual(['##..##', '##..##', '##..##', '##..##']);
    expect([made.left, made.top, at(made, 0, 0), at(made, 2, 0)]).toEqual([0, 0, [255, 0, 0, 255], [0, 0, 0, 0]]);
    expect(at(text('a', { height: 4, color: [0, 0, 255, 128] }), 0, 0)).toEqual([0, 0, 255, 128]);
    expect(rows(text(7, { height: 4 }))).toEqual(['##', '##', '##', '##']);
  });
  it('is the words of the kit when nothing else is asked', () => {
    const words = makeCommands({ names: [], open: null, results: [], print: () => undefined, letters: blocks } as unknown as KitFolder).names.words as (said: string, how: { size: number; color?: string }) => Picture;
    for (const said of ['Hello "you"', "it's\ntwo lines"]) {
      const own = text(said, { height: 8, color: '#2f6b46' }), theirs = words(said, { size: 8, color: '#2f6b46' });
      expect([own.width, own.height, own.data]).toEqual([theirs.width, theirs.height, theirs.data]);
    }
  });
  it('breaks lines at a width, and sets them left, in the middle or right', () => {
    expect(rows(text('ab cd', { height: 4, width: 8 }))).toEqual(['##..##', '##..##', '##..##', '##..##', '......', '##..##', '##..##', '##..##', '##..##']);
    expect(rows(text('ab cd', { height: 4, width: 20 }))).toEqual(Array<string>(4).fill('##..##......##..##'));
    expect(rows(text(['abc', 'd'], { height: 4, align: 'right' })).slice(4)).toEqual(['..........', '........##', '........##', '........##', '........##']);
    expect(rows(text('abc\nd', { height: 4, align: 'center' }))[5]).toBe('....##....');
    expect(rows(text('abc\nd', { height: 4 }))[5]).toBe('##........');
  });
  it('puts pixels between lines, and lets close lines run into each other', () => {
    expect(rows(text('a\nb', { height: 4, lineGap: 3 }))).toEqual(['##', '##', '##', '##', '..', '..', '..', '..', '##', '##', '##', '##']);
    expect(rows(text('a\nb', { height: 4, lineGap: -2 }))).toEqual(Array<string>(7).fill('##'));
  });
  it('says how large they come out without the picture', () => {
    expect(measureText('ab', { height: 4 })).toEqual({ width: 6, height: 4, lines: 1 });
    expect(measureText('ab cd', { height: 4, width: 8, color: '#f00' })).toEqual({ width: 6, height: 9, lines: 2 });
    const how = { height: 6, width: 40, align: 'center' as const, lineGap: 2 }, made = text('aa bbb cc dddd e', how);
    expect(measureText('aa bbb cc dddd e', how)).toEqual({ width: made.width, height: made.height, lines: 3 });
  });
  it('refuses what it cannot set, with what is allowed', () => {
    expect(() => text('a', { size: 4 } as never)).toThrow(/text takes \{height, color, font, bold, italic, align, width, lineGap\}, not size\. The height of the letters is `height`/u);
    expect(() => text('a', { height: 2 })).toThrow(/text: height goes from 4 to 4000, not 2\. It is the height of the letters in pixels/u);
    expect(() => text('a', { height: '48px' } as never)).toThrow(/text: height is a number from 4 to 4000, not “48px”/u);
    expect(() => text('  ')).toThrow(/text needs at least one letter, as words in quotes or as a list of lines, not “ {2}”/u);
    expect(() => text([{}] as never)).toThrow(/text needs at least one letter, as words in quotes or as a list of lines, not \[…\]/u);
    expect(() => text('a', { align: 'justify' } as never)).toThrow(/text: align is 'left', 'center' or 'right', not “justify”/u);
    expect(() => text('a', { bold: 'yes' } as never)).toThrow(/text: bold is true or false, not “yes”/u);
    expect(() => text('a', { color: 'red' })).toThrow(/“red” is not a color here: text\(\{color\}\) takes '#rrggbb'/u);
    expect(() => text('a', { height: 10, lineGap: 100 })).toThrow(/text: lineGap goes from -5 to 40, not 100/u);
    expect(() => text('abcdef gh', { height: 4, width: 10 })).toThrow(/“abcdef” alone is 22 pixels wide in letters of 4, and width is 10\. Take lower letters or more width, or fitText/u);
    expect(() => measureText('a', 48 as never)).toThrow(/measureText takes its options as \{height, .*\}, not 48/u);
  });
  it('never draws other letters in silence: a font that is not there and a sign in colors are told', () => {
    expect(() => text('a', { font: 'Nowhere' })).toThrow(/the font “Nowhere” is not on this Mac\. There are: Helvetica, .*Georgia/u);
    expect(() => text('Sale 🎉')).toThrow(/“🎉” is a picture in colors of its own, which the drawer of the box cannot draw/u);
    const lacking = (said: string, font: string): string => (font === 'Georgia' ? [...said].filter((one) => one === 'ż').join('') : '');
    expect(() => wordsKit({ letters: blocks, lacking }).text('żel', { font: 'Georgia' })).toThrow(/the font “Georgia” has no letters for “ż”, and another font would draw them\. These have them: Helvetica, .*Arial/u);
    expect(rows(wordsKit({ letters: blocks, lacking }).text('zel', { font: 'Georgia', height: 4 }))[0]).toBe('##..##..##');
    expect(() => wordsKit({} as never)).toThrow(/wordsKit needs the drawer of the box/u);
  });
  it('takes how far words reach from the box where it tells, and from the drawing where it does not', () => {
    const count = (kit: ReturnType<typeof wordsKit>): number => { asked = 0; expect(rows(kit.text('ab cd', { height: 4, width: 8 }))).toHaveLength(9); return asked; };
    expect(count(wordsKit({ letters: blocks, advance: (said, { size }) => [...said].length * size }))).toBeLessThan(count(wordsKit(blocks)));
  });
});

describe('words fitted into a room', () => {
  it('makes them as large as they fit, in a picture as large as the room', () => {
    expect(rows(fitText('ab', { width: 20, height: 12 }))).toEqual(Array<string>(12).fill('.######......######.'));
    expect(rows(fitText('ab', [20, 12], { align: 'left' }))).toEqual(Array<string>(12).fill('######......######..'));
    const made = fitText('ab', { left: 5, top: 7, right: 25, bottom: 19 }, { align: 'right', color: '#00f' });
    expect([made.left, made.top, rows(made)[0], at(made, 19, 0)]).toEqual([5, 7, '..######......######', [0, 0, 255, 255]]);
  });
  it('takes options written into the room, and leaves what an area of the kit says of itself alone', () => {
    expect(rows(fitText('ab', { width: 20, height: 12, align: 'left' } as never))[0]).toBe('######......######..');
    const area = { left: 0, top: 0, right: 20, bottom: 12, width: 20, height: 12, pixels: 240, color: '#ff0000', name: 'red' };
    expect(at(fitText('ab', area), 1, 0)).toEqual([0, 0, 0, 255]);
    expect(() => fitText('ab', { width: 20, height: 12, color: '#f00' } as never, { align: 'left' })).toThrow(/the room is \{width, height\} or a box \{left, top, right, bottom\}, and color is none of these\. Options stand behind it/u);
  });
  it('takes as many lines as make the letters largest', () => {
    const made = fitText('aa bb cc dd ee ff', { width: 60, height: 40 }), painted = rows(made).filter((row) => row.includes('#'));
    expect([made.width, made.height]).toEqual([60, 40]);
    expect(new Set(painted).size).toBe(1);
    expect(painted).toHaveLength(33);
    expect(painted[0]!.trim().length).toBeGreaterThan(50);
  });
  it('never sets letters lower than the least, and says so when they would have to be', () => {
    expect(() => fitText('abcdefgh', { width: 40, height: 12 })).toThrow(/these words do not fit into 40 by 12 pixels with letters of 10 pixels or higher\. Give them more room, fewer words, or a lower least/u);
    expect(rows(fitText('abcdefgh', { width: 40, height: 12 }, { least: 4 })).filter((row) => row.includes('#'))).toEqual(Array<string>(6).fill('###...###..###..###..###...###..###..###'));
    expect(() => fitText('ab', 'wide' as never)).toThrow(/fitText takes the room for the words as \{width, height\} or as a box \{left, top, right, bottom\}, in pixels, not “wide”/u);
    expect(() => fitText('ab', [20, 12], { height: 5 } as never)).toThrow(/fitText takes \{color, font, bold, italic, align, least\}, not height/u);
    expect(() => fitText('ab', [20, 12], { least: 1 })).toThrow(/fitText: least goes from 4 to 4000, not 1/u);
    expect(() => fitText('ab', { width: 0, height: 12 })).toThrow(/fitText: the width of the room goes from 1 to 30000, not 0/u);
    expect(() => fitText('ab', [20_000, 20_000])).toThrow(/fitText: a picture of 20000 by 20000 pixels is more than the box holds/u);
  });
});

describe('words round a circle', () => {
  it('sets a letter over the top and along the bottom, in the same ring', () => {
    const up = rows(textOnArc('a', { radius: 8, height: 4 })), down = rows(textOnArc('a', { radius: 8, height: 4, upward: false }));
    expect([up.length, up[0]!.length]).toEqual([24, 24]);
    expect(up.map((row, y) => (row.includes('#') ? `${y.toString()} ${row.indexOf('#').toString()}-${row.lastIndexOf('#').toString()}` : '')).filter(Boolean)).toEqual(['2 10-11', '3 10-11', '4 10-11', '5 10-11']);
    expect(down.map((row, y) => (row.includes('#') ? `${y.toString()} ${row.indexOf('#').toString()}-${row.lastIndexOf('#').toString()}` : '')).filter(Boolean)).toEqual(['18 10-11', '19 10-11', '20 10-11', '21 10-11']);
  });
  it('turns each letter on its own place of the line, and keeps as much paint as the letters have', () => {
    const made = textOnArc('aaaa', { radius: 40, height: 16, color: '#0a0' }), middle = made.width / 2;
    let paint = 0, low = Infinity, high = 0;
    for (let y = 0; y < made.height; y += 1) for (let x = 0; x < made.width; x += 1) { const [, green, , a] = at(made, x, y), far = Math.hypot(x + 0.5 - middle, y + 0.5 - middle); if (a! > 127) { expect(green).toBe(170); low = Math.min(low, far); high = Math.max(high, far); } paint += a! / 255; }
    expect(Math.abs(paint - 4 * 8 * 16)).toBeLessThan(4);
    expect([Math.round(low), Math.floor(high)]).toEqual([32, 48]);
    expect(at(made, 0, 0)).toEqual([0, 0, 0, 0]);
  });
  it('spans a third of the circle without a radius, and reads several lines as one', () => {
    const made = textOnArc('aa\naa', { height: 10 });
    expect(made.width).toBe(2 * Math.ceil(5 * 10 * 3 / (2 * Math.PI) + 10));
  });
  it('refuses a circle too small, and letters that cannot stand alone', () => {
    expect(() => textOnArc('a'.repeat(20), { radius: 8, height: 4 })).toThrow(/these words are 80 pixels long in letters of 4, and a circle of radius 8 is 50 round\. Take a larger radius/u);
    expect(() => textOnArc('a', { radius: 2, height: 4 })).toThrow(/textOnArc: radius goes from 4 to 5477, not 2\. It is in pixels, from the middle of the circle to the middle of the letters/u);
    expect(() => textOnArc('a', { radius: 5477, height: 400 })).toThrow(/a picture of 11754 by 11754 pixels is more than the box holds/u);
    expect(() => textOnArc('مرحبا')).toThrow(/sets its letters one by one, and those of “مرحبا” hang together or run from the right\. text\(words\) sets them whole/u);
    expect(() => textOnArc('a', { upward: 'yes' } as never)).toThrow(/textOnArc: upward is true, over the top, or false, along the bottom, not “yes”/u);
    expect(() => textOnArc('a', { width: 9 } as never)).toThrow(/textOnArc takes \{radius, height, color, font, bold, italic, upward\}, not width/u);
  });
});

describe('a badge with words in it', () => {
  /** The same badge put together from the kit's own shapes and letters. */
  const byKit = (words: Picture, wide: number, high: number, isRound: boolean, fill: string, ink: string): Uint8ClampedArray => {
    const out = blankPicture(wide, high), box = { left: 0, top: 0, right: wide, bottom: high };
    shape(out, box, readColor(fill), isRound ? disc(wide / 2, high / 2, high / 2) : rounded(box, high / 2));
    letter(out, words, Math.round((wide - words.width) / 2), Math.round((high - words.height) / 2), readColor(ink));
    return out.data;
  };
  it('is the pill that px.pill says, whatever else is asked', () => {
    const px = pixelKit(blocks) as unknown as Readonly<Record<string, (...given: readonly unknown[]) => unknown>>;
    expect(px['pill']!('ab', { height: 8, color: '#ffd400' })).toEqual(badge('ab', { shape: 'pill', height: 8, color: '#ffd400' }));
    expect(px['pill']!('ab')).toEqual(badge('ab', { shape: 'pill' }));
  });
  it('is a pill around its words, painted as the kit paints its shapes', () => {
    const made = badge('ab', { shape: 'pill', height: 8, color: '#ffd400', bold: false });
    expect([made.width, made.height]).toEqual([27, 20]);
    expect(made.data).toEqual(byKit(text('ab', { height: 8 }), 27, 20, false, '#ffd400', '#000000'));
    expect([at(made, 13, 10), at(made, 9, 10), at(made, 0, 0)]).toEqual([[255, 212, 0, 255], [0, 0, 0, 255], [0, 0, 0, 0]]);
    expect(rows(badge('a', { shape: 'pill', height: 4 }))).toEqual(['..++++++..', '.+######+.', '+########+', '+########+', '+########+', '+########+', '+########+', '+########+', '.+######+.', '..++++++..']);
  });
  it('is a disc around its words, in the lines that make it smallest, with letters that read on it', () => {
    expect(badge('20 %', { height: 8 }).data).not.toEqual(badge('20\n%', { height: 8 }).data);
    expect(badge('-20 %', { height: 8 }).width).toBeGreaterThan(badge('-20\n%', { height: 8 }).width);
    const made = badge('aa bb', { height: 4 }), words = text('aa\nbb', { height: 4, align: 'center' });
    expect([made.width, made.height]).toEqual([14, 14]);
    expect(made.data).toEqual(byKit(words, 14, 14, true, '#000000', '#ffffff'));
    expect(at(badge('a', { height: 8, color: '#fff' }), 5, 6)).toEqual([0, 0, 0, 255]);
    expect(at(badge('a', { height: 8, color: '#fff', ink: '#f00' }), 5, 6)).toEqual([255, 0, 0, 255]);
    expect(at(badge('a', { height: 8, color: [0, 0, 255, 128] }), 2, 6)).toEqual([0, 0, 255, 128]);
  });
  it('refuses a shape it has not', () => {
    expect(() => badge('a', { shape: 'square' } as never)).toThrow(/badge: shape is 'round' or 'pill', not “square”/u);
    expect(() => badge('a', { background: '#fff' } as never)).toThrow(/badge takes \{shape, color, ink, height, font, bold, italic\}, not background\. The fill of a badge is `color`/u);
    expect(() => badge('a', { ink: 'white' })).toThrow(/“white” is not a color here: badge\(\{ink\}\) takes/u);
  });
});

it('writes every second name back as a first one, and takes no first name for it', () => {
  const kit = wordsKit(blocks);
  expect(Object.entries(WORDS_ALSO).filter(([second, first]) => typeof kit[first] !== 'function' || second in kit)).toEqual([]);
});
