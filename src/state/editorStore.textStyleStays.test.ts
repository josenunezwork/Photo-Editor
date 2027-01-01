import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { firstBaselineBelowOrigin } from '@/lib/text/textLinePlace';
import { createDocument } from '@/model/Document';
import { createRasterLayer, type TextContent } from '@/model/Layer';

import { useEditorStore } from './editorStore';

/** The baseline is 0.9 of the size below the top that plain letters hang from, a little more in bold, another share in another font, and 1.1 by the font's own box. */
beforeEach(() => {
  const context = {
    font: '', textAlign: 'left', textBaseline: 'alphabetic',
    measureText(value: string) {
      const size = Number(/([0-9.]+)px/u.exec(this.font)?.[1] ?? 0), hang = this.font.includes('Impact') ? 1 : this.font.includes('Zapfino') ? 0.7 : this.font.includes(' 700 ') ? 0.95 : 0.9;
      const top = this.textBaseline === 'top' ? size * hang : 0, width = value.length * size / 2;
      return { width, actualBoundingBoxAscent: size * 0.7 - top, actualBoundingBoxDescent: top, actualBoundingBoxLeft: 0, actualBoundingBoxRight: width,
        fontBoundingBoxAscent: size * 1.1 - top, fontBoundingBoxDescent: size * 0.2 + top };
    },
  };
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) });
});
afterEach(() => {
  useEditorStore.getState().clearHistory();
  vi.unstubAllGlobals();
});

const PLACES: Readonly<Record<string, Partial<TextContent>>> = {
  'one line': { content: 'Hamper' },
  'two lines': { content: 'Hamper\nglaze' },
  'an open box': { boxWidth: 200 },
  'a box that clips': { boxWidth: 200, boxHeight: 180, overflow: 'clip' },
  'a box that fits its letters': { boxWidth: 300, boxHeight: 400, overflow: 'auto-fit' },
};
const STYLES: Readonly<Record<string, readonly [Partial<TextContent>, Partial<TextContent>]>> = {
  underline: [{ underline: true }, { underline: false }],
  strike: [{ strikethrough: true }, { strikethrough: false }],
  bold: [{ bold: true }, { bold: false }],
  italic: [{ italic: true }, { italic: false }],
  'a font that hangs lower': [{ fontFamily: 'Impact' }, { fontFamily: 'Georgia' }],
  'a font that hangs higher': [{ fontFamily: 'Zapfino' }, { fontFamily: 'Georgia' }],
  color: [{ color: '#c02020' }, { color: '#202020' }],
  'color on a word': [{ runs: [{ start: 0, end: 3, style: { color: '#c02020' } }] }, { runs: undefined }],
  capitals: [{ caps: 'all' }, { caps: 'none' }],
  'letter spacing': [{ letterSpacing: 2 }, { letterSpacing: 0 }],
  leading: [{ lineHeight: 1.5 }, { lineHeight: 1.25 }],
};

function open(text: Partial<TextContent>, y = 30.4) {
  const layer = { ...createRasterLayer({ id: 'title', name: 'Title', width: 600, height: 400 }), text: { align: 'left', bold: false, color: '#202020', content: 'Hamper glaze', fontFamily: 'Georgia', fontSize: 40,
    fontWeight: 400, italic: false, letterSpacing: 0, lineHeight: 1.25, x: 20, y, ...text } satisfies TextContent };
  useEditorStore.getState().setResourceBridge(null);
  useEditorStore.getState().setDocument(createDocument({ name: 'Card', width: 600, height: 400, layers: [layer] }));
  return layer.text;
}
const now = () => useEditorStore.getState().document!.layers[0]!.text!;
const set = (change: Partial<TextContent>) => { useEditorStore.getState().setTextContent('title', change); return now(); };
/** The row of pixels that the first line stands on. */
const baseline = (text: TextContent) => Math.round(text.y + firstBaselineBelowOrigin(text)!);

it.each(Object.keys(PLACES).flatMap((place) => Object.keys(STYLES).map((style) => [style, place] as const)))('%s leaves the first line of %s where it is, on and off and undone', (style, place) => {
  const text = open(PLACES[place]!), [on, off] = STYLES[style]!;
  expect(baseline(set(on))).toBe(baseline(text));
  const back = set(off);
  expect([back.x, back.y, back.boxWidth, back.boxHeight]).toEqual([text.x, text.y, text.boxWidth, text.boxHeight]);
  useEditorStore.getState().undo();
  useEditorStore.getState().undo();
  expect(now()).toEqual(text);
});

it('gives an underlined text of another size the top that a plain one has', () => {
  open({}, 30);
  const plain = baseline(set({ fontSize: 80 }));
  open({}, 30);
  set({ underline: true });
  expect(baseline(set({ fontSize: 80 }))).toBe(plain);
});

it('gives another font in another size the top that the old one had', () => {
  const text = open({}, 30);
  expect(set({ fontFamily: 'Impact', fontSize: 80 }).y).toBe(text.y);
});

it('keeps the baseline of a font that is chosen while typing, just above a layer', () => {
  const text = open({}, 2), document = useEditorStore.getState().document!;
  const request = { baseContent: text.content, baseRevision: document.revision, documentId: document.id, expectedDocument: document, finalContent: text.content, layout: { ...text, fontFamily: 'Impact', y: -2 }, splices: [] };
  expect(useEditorStore.getState().commitTextSplices('title', request)).toBe('committed');
  expect(baseline(now())).toBe(baseline(text));
});

it('lets a box that is just high enough reach down to the feet of its moved lines', () => {
  const text = open({ boxWidth: 200, boxHeight: 84, lineHeight: 1, overflow: 'clip' }, 30);
  const { boxHeight, y } = set({ underline: true });
  expect([y, boxHeight]).toEqual([text.y - 8, 92]);
});

it('keeps capitals from a draft where the letters were, just above a layer that keeps its size', () => {
  const text = open({}, 2), document = useEditorStore.getState().document!;
  const request = { baseContent: text.content, baseRevision: document.revision, documentId: document.id, expectedDocument: document, finalContent: text.content, layout: { ...text, caps: 'all' as const, y: -6 }, splices: [] };
  expect(useEditorStore.getState().commitTextSplices('title', request)).toBe('committed');
  expect(baseline(now())).toBe(baseline(text));
});

it('puts a text where its place is typed, with the style that comes along', () => {
  open({}, 30);
  expect(set({ underline: true, y: 50 }).y).toBe(50);
});
