import { initializeCanvas, readPsd, writePsdUint8Array } from 'ag-psd';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer, resolveRunStyle, type Layer, type TextContent } from '@/model/Layer';
import { applyTextCanvasFont, measureTextInkBounds, paintText, resolveTextEditingLayout } from '@/lib/text/text';
import { firstBaselineBelowOrigin } from '@/lib/text/textLinePlace';

import { photoshopFontFor } from './photoshopFontNames';
import { createPhotoshopDocument, parsePhotoshopBuffer } from './photoshop';

beforeAll(() => {
  initializeCanvas(
    () => { throw new Error('Unexpected canvas request in raw-image-data PSD test.'); },
    (width, height) => ({ colorSpace: 'srgb', data: new Uint8ClampedArray(width * height * 4), height, width } as ImageData),
  );
});
/** Letters half as wide as their size; the baseline is 0.9 of it below the top a line hangs from, or 1.1 by the font's own box. */
function stubContext() {
  const nothing = () => undefined;
  return {
    save: nothing, restore: nothing, beginPath: nothing, rect: nothing, clip: nothing,
    font: '', textAlign: 'left', textBaseline: 'alphabetic', fillText: () => undefined, fillRect: () => undefined,
    measureText(value: string) {
      const size = Number(/([0-9.]+)px/u.exec(this.font)?.[1] ?? 0), width = value.length * size / 2;
      const top = this.textBaseline === 'top' ? size * 0.9 : 0, before = { left: 0, center: 0.5, right: 1 }[this.textAlign] ?? 0;
      return { width, actualBoundingBoxAscent: size * 0.7 - top, actualBoundingBoxDescent: top, actualBoundingBoxLeft: width * before, actualBoundingBoxRight: width * (1 - before),
        fontBoundingBoxAscent: size * 1.1 - top, fontBoundingBoxDescent: size * 0.2 + top };
    },
  };
}
beforeEach(() => { const context = stubContext(); vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) }); });
/** The letters as blocks, where the painter puts them. */
function painted(text: TextContent, w: number, h: number): Uint8Array {
  const data = new Uint8Array(w * h * 4), context = stubContext();
  Object.assign(context, { fillText: (value: string, x: number, y: number) => {
    const { actualBoundingBoxAscent: up, actualBoundingBoxDescent: down, actualBoundingBoxLeft: left, actualBoundingBoxRight: right } = context.measureText(value);
    for (let row = Math.max(0, Math.round(y - up)); row < Math.min(h, y + down); row += 1) data.fill(255, (row * w + Math.max(0, Math.round(x - left))) * 4, (row * w + Math.min(w, Math.round(x + right))) * 4);
  } });
  if (!text.bend) paintText(context as unknown as CanvasRenderingContext2D, text);
  return data;
}
afterEach(() => { vi.unstubAllGlobals(); });

const words: TextContent = { align: 'left', bold: false, color: '#203040', content: 'Linen lamp', fontFamily: 'Georgia, serif', fontSize: 40, fontWeight: 400, italic: false, letterSpacing: 0, lineHeight: 1.25, x: 20, y: 30 };

function saved(text: Partial<TextContent>, layer: Partial<Layer> = {}, size = { w: 600, h: 300 }, alpha?: number) {
  const title = { ...createRasterLayer({ id: 'title', name: 'Title', width: size.w, height: size.h, offset: { x: 7, y: 11 } }), ...layer, text: { ...words, ...text } };
  const { data, warnings } = createPhotoshopDocument({ document: createDocument({ name: 'Card', width: 700, height: 400, layers: [title] }), readLayerPixels: () => ({ width: size.w, height: size.h, data: alpha === undefined ? painted(title.text, size.w, size.h) : new Uint8Array(size.w * size.h * 4).fill(alpha) }) });
  const again = parsePhotoshopBuffer(data).document.layers[0]!;
  return { title, again, inFile: readPsd(data, { useImageData: true }).children![0]!.text, said: warnings.find(({ code }) => code === 'text-rasterized-on-export')?.message };
}

/** Where the first line stands on the page, and the style of every letter. */
const look = ({ offset, text }: Layer) => ({
  content: text!.content, align: text!.align, lineHeight: Number(text!.lineHeight.toFixed(4)),
  at: [offset.x + text!.x, offset.y + text!.y + firstBaselineBelowOrigin(text!)!].map((value) => Number(value.toFixed(3))),
  letters: [...text!.content].map((_, at) => {
    const { caps, color, fontFamily, fontSize, fontWeight, italic, letterSpacing, strikethrough, underline } = resolveRunStyle(text!, text!.runs?.find(({ end, start }) => at >= start && at < end)?.style);
    return [color, fontFamily.split(',')[0]!.replaceAll('"', ''), Number(fontSize.toFixed(3)), fontWeight, italic, Number(letterSpacing.toFixed(1)), caps, strikethrough, underline].join(' ');
  }),
});

describe('words in a PSD stay words and come back the same', () => {
  it.each([
    ['in Georgia', {}, ['Georgia']],
    ['in Helvetica Neue Bold', { fontFamily: '"Helvetica Neue", Helvetica, sans-serif', fontWeight: 700, bold: true }, ['HelveticaNeue-Bold']],
    ['in a weight between', { fontFamily: '"Avenir Next"', fontWeight: 600, bold: true, italic: true }, ['AvenirNext-DemiBoldItalic']],
    ['in a font that only its file names', { fontFamily: 'AcmeGrotesk-Medium, sans-serif' }, ['AcmeGrotesk-Medium']],
    ['thickened by the browser', { fontFamily: 'Impact', fontWeight: 700, bold: true }, ['Impact']],
    ['struck out, underlined and in capitals in its first words only', { content: 'Now 24', runs: [{ start: 0, end: 3, style: { caps: 'all', strikethrough: true, underline: true } }] }, ['Georgia', 'Georgia']],
    ['thickened and slanted in its first words only', { content: 'Now 24', fontFamily: 'Impact', runs: [{ start: 0, end: 3, style: { bold: true, fontWeight: 700, italic: true } }] }, ['Impact', 'Impact']],
    ['on two lines, in the middle', { content: 'Linen\nlamp', align: 'center', x: 300 }, ['Georgia']],
    ['to the right, with tracking', { align: 'right', x: 500, letterSpacing: 2 }, ['Georgia']],
    ['in two colors, sizes and fonts on two lines', { content: 'Now 24\nwas 30', runs: [{ start: 4, end: 6, style: { color: '#c02020', fontSize: 60, fontFamily: 'Arial', fontWeight: 700, bold: true } }] }, ['Georgia', 'Arial-BoldMT', 'Georgia']],
    ['with the old price struck out', { content: '$24 $30', runs: [{ start: 4, end: 7, style: { strikethrough: true } }] }, ['Georgia', 'Georgia']],
    ['underlined, and in capitals', { underline: true, caps: 'all' }, ['Georgia']],
  ] satisfies [string, Partial<TextContent>, string[]][])('%s', (_name, text, fonts) => {
    const { again, inFile, said, title } = saved(text);
    expect(said).toBeUndefined();
    expect((inFile!.styleRuns?.map(({ style }) => style) ?? [inFile!.style!]).map((style) => (style.font ?? inFile!.style!.font)!.name)).toEqual(fonts);
    expect(look(again)).toEqual(look(title));
  });

  it('keeps the words of a layer that is cut to its ink, as layers of a PSD are', () => {
    // The ink measured here is wider than the picture that the other program drew.
    const { again, title } = saved({ x: 0, y: -8 }, {}, { w: 190, h: 28 }, 255);
    expect(look(again)).toEqual(look(title));
  });

  it('moves the words with a picture that goes to whole pixels', () => {
    expect(saved({}, { offset: { x: 7.4, y: 10.6 } }).inFile!.transform!.slice(4)).toEqual([27, 77]);
  });
});

const breaks = (text: TextContent) => {
  const context = stubContext() as unknown as CanvasRenderingContext2D;
  return resolveTextEditingLayout(text, context, (style) => { applyTextCanvasFont(context, style); }).editingLines.map(({ text: line }) => line.trim());
};
const long = { content: 'A tall linen lamp with a round wooden foot\nNow for less', fontSize: 20, boxWidth: 200 };

describe('a box of words keeps its breaks', () => {
  it.each([
    ['as the text tool draws it', { boxHeight: 180, overflow: 'clip' }],
    ['in the middle', { align: 'center', boxHeight: 180, overflow: 'clip' }],
    ['set to both edges', { align: 'justify', boxHeight: 180, overflow: 'clip' }],
    ['in two sizes', { boxHeight: 220, overflow: 'clip', runs: [{ start: 2, end: 6, style: { fontSize: 30 } }] }],
  ] satisfies [string, Partial<TextContent>][])('%s', (_name, text) => {
    const { again, inFile, title } = saved({ ...long, ...text });
    expect(inFile).toMatchObject({ shapeType: 'box', boxBounds: [0, 0, 200, expect.any(Number)] });
    expect(look(again)).toEqual(look(title));
    expect(again.text!.boxHeight).toBeCloseTo(title.text.boxHeight!);
    expect(breaks(again.text!)).toEqual(breaks(title.text));
    expect(breaks(again.text!).length).toBeGreaterThan(3);
  });

  it('writes the size that auto-fit chose, and a height for a box without one', () => {
    const fitted = saved({ ...long, fontSize: 60, boxHeight: 130, overflow: 'auto-fit' });
    expect(fitted.again.text!.fontSize).toBeLessThan(25);
    expect(measureTextInkBounds(fitted.again.text!)).toEqual(measureTextInkBounds({ ...fitted.title.text, x: 20, y: 30 }));
    const open = saved(long);
    expect(breaks(open.again.text!)).toEqual(breaks(open.title.text));
    expect(look(open.again)).toEqual(look(open.title));
  });

  it('begins where Photoshop begins: the tall letters of the first line touch the top of the box', () => {
    const { inFile } = saved({ ...long, boxHeight: 180, overflow: 'clip' });
    expect(inFile!.transform!.slice(4)).toEqual([27, 11 + 30 + 20 * (0.9 - 0.7)]);
  });

  it('stays a picture where its lines would break at other words than in the file', () => {
    const { inFile, title } = saved({ ...long, boxHeight: 180, overflow: 'clip' });
    const read = (content: string) => parsePhotoshopBuffer(writePsdUint8Array({ width: 700, height: 400, children: [{ name: 'Title', left: 7, top: 11, text: inFile!, imageData: { width: 600, height: 300, data: painted({ ...title.text, content }, 600, 300) } }] }, { noBackground: true }));
    expect(read(long.content).document.layers[0]!.text?.content).toBe(long.content);
    const other = read('A tall linen\nlamp with a round wooden foot\nNow for less');
    expect(other.document.layers[0]!.text).toBeUndefined();
    expect(other.warnings.map(({ code }) => code)).toContain('text-retained-as-raster');
  });
});

it.each([
  ['Text on a curve', { bend: { style: 'arc', amount: 40 } }, {}],
  ['Text that is cut off by its box', { content: 'Linen lamp with a shade', boxWidth: 200, boxHeight: 30, overflow: 'clip' }, {}],
  ['Text with paragraph settings', { align: 'justify' }, {}],
  ['Text in small capitals', { runs: [{ start: 0, end: 2, style: { caps: 'small' } }] }, {}],
  ['Text in a see-through color', { color: '#20304080' }, {}],
  ['Text in Acme Grotesk', { fontFamily: '"Acme Grotesk", serif' }, {}],
  ['Text in system-ui', { fontFamily: 'system-ui, sans-serif' }, {}],
  ['Text that is turned, scaled or in perspective', {}, { rotation: 0.2 }],
  ['Text whose mask is feathered, inverted or moved', {}, { hasMask: true, maskProperties: { feather: 12 } }],
  ['Text in Lato', { fontFamily: 'Lato', fontWeight: 500 }, {}],
  ['Text that is cut off at the edge of its layer', { x: 500 }, {}],
] satisfies [string, Partial<TextContent>, Partial<Layer>][])('%s goes as its picture, and the export says so', (reason, text, layer) => {
  const { inFile, said } = saved(text, layer);
  expect(inFile).toBeUndefined();
  expect(said).toContain(`${reason} becomes a picture`);
});

it('names the cut that a browser draws where the family lacks the one asked for', () => {
  expect([['Futura', 400], ['Futura', 700], ['Arial Black', 400], ['Georgia', 300], ['"Helvetica Neue"', 900], ['"Avenir Next"', 800]].map(([family, weight]) => photoshopFontFor(family as string, weight as number, false)?.name))
    .toEqual(['Futura-Medium', 'Futura-Bold', 'Arial-Black', 'Georgia', 'HelveticaNeue-Bold', 'AvenirNext-Heavy']);
});

it('names a cut of a free family only where there is one, and the cut that Chromium draws for a weight', () => {
  const named = (family: string, weights: readonly number[]) => weights.map((weight) => photoshopFontFor(family, weight, false)?.name ?? null);
  expect(named('Inter', [300, 500, 900])).toEqual(['Inter-Light', 'Inter-Medium', 'Inter-Black']);
  expect(named('Roboto', [500, 600])).toEqual(['Roboto-Medium', null]);
  expect(named('"Helvetica Neue"', [100, 200, 300, 400, 500])).toEqual(['HelveticaNeue-UltraLight', 'HelveticaNeue-Thin', 'HelveticaNeue-Thin', 'HelveticaNeue', 'HelveticaNeue-Medium']);
});

it.each([
  ['BodoniSvtyTwoITCTT-BookIta', 'Bodoni 72', 400, true],
  ['Inter-SemiBold', 'Inter', 600, false],
  // No weight of "Helvetica Neue" draws this one in Chromium; its own name does.
  ['HelveticaNeue-Light', 'HelveticaNeue-Light', 400, false],
  ['HelveticaNeue-ThinItalic', 'HelveticaNeue-ThinItalic', 400, true],
])('%s opens as the font that it is, and is written as it', (name, family, fontWeight, italic) => {
  const file = writePsdUint8Array({ width: 200, height: 100, children: [{ name: 'Title', left: 10, top: 10, imageData: { width: 120, height: 50, data: new Uint8Array(120 * 50 * 4).fill(255) },
    text: { text: 'Linen', transform: [1, 0, 0, 1, 10, 50], style: { font: { name }, fontSize: 40, autoLeading: false, leading: 48 } } }] }, { noBackground: true });
  const text = parsePhotoshopBuffer(file).document.layers[0]!.text!;
  expect([text.fontFamily.replaceAll('"', '').split(',')[0], text.fontWeight, text.italic]).toEqual([family, fontWeight, italic]);
  expect(photoshopFontFor(text.fontFamily, text.fontWeight!, text.italic)?.name).toBe(name);
});
