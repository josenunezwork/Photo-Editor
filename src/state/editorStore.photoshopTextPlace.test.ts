import { initializeCanvas, writePsdUint8Array, type LayerTextData, type Psd } from 'ag-psd';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { parsePhotoshopBuffer } from '@/lib/project/photoshop';
import { createTextDraftSession } from '@/lib/text/textDraft';
import { useEditorStore } from './editorStore';
import { draftCommitRequest } from '@/ui/canvas/hooks/useInlineTextBox';

beforeAll(() => {
  initializeCanvas(
    () => { throw new Error('Unexpected canvas request in raw-image-data PSD test.'); },
    (width, height) => ({ colorSpace: 'srgb', data: new Uint8ClampedArray(width * height * 4), height, width } as ImageData),
  );
});
afterEach(() => {
  useEditorStore.getState().clearHistory();
  vi.unstubAllGlobals();
});

/** A font whose baseline is 0.9 of its size below the top it hangs from, and whose own box rises to 1.1. */
function stubFont() {
  const context = {
    font: '', textAlign: 'left', textBaseline: 'alphabetic',
    measureText(value: string) {
      const size = Number(/([0-9.]+)px/u.exec(this.font)?.[1] ?? 0);
      const top = this.textBaseline === 'top' ? size * 0.9 : 0;
      return { width: value.length * size / 2, actualBoundingBoxAscent: size * 0.7 - top, actualBoundingBoxDescent: top,
        actualBoundingBoxLeft: 0, actualBoundingBoxRight: value.length * size / 2, fontBoundingBoxAscent: size * 1.1 - top, fontBoundingBoxDescent: size * 0.2 + top };
    },
  };
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) });
}

function openCard(text: Partial<LayerTextData>) {
  stubFont();
  const card: Psd = { width: 200, height: 200, children: [{
    name: 'Title', left: 20, top: 38, imageData: { data: new Uint8Array(60 * 30 * 4).fill(255), width: 60, height: 30 },
    text: { text: 'Linen lamp', transform: [1, 0, 0, 1, 18.5, 66], paragraphStyle: { justification: 'left' },
      style: { font: { name: 'Georgia' }, fontSize: 40, autoLeading: false, leading: 50, fillColor: { r: 0, g: 0, b: 0 } }, ...text },
  }] };
  const { document } = parsePhotoshopBuffer(writePsdUint8Array(card, { noBackground: true }));
  return { document, layer: document.layers.find(({ name }) => name === 'Title')! };
}

describe('text from a Photoshop file keeps its place', () => {
  it.each([
    ['in a font that is not one of the four we write', {}, 36],
    ['with the empty rectangle that Photoshop leaves', { left: 0, top: 0, right: 0, bottom: 0 }, 36],
    ['on two lines, in the middle', { text: 'Linen\nlamp', paragraphStyle: { justification: 'center' } }, 36],
    ['to the right, with tracking', { paragraphStyle: { justification: 'right' }, style: { font: { name: 'ArialMT' }, fontSize: 40, tracking: 50, autoLeading: false, leading: 50 } }, 36],
    ['in two colors, which are painted from the box of the font', { styleRuns: [{ length: 5, style: { fillColor: { r: 255, g: 0, b: 0 } } }, { length: 5, style: { fillColor: { r: 0, g: 0, b: 0 } } }] }, 44],
  ] satisfies [string, Partial<LayerTextData>, number][])('%s', (_name, text, below) => {
    const { layer } = openCard(text);
    expect(layer.offset.x + layer.text!.x).toBeCloseTo(18.5);
    expect(layer.offset.y + layer.text!.y + below).toBeCloseTo(66);
  });

  it('sets lines at Photoshop’s own 120 % where the leading is automatic', () => {
    const style = { font: { name: 'Georgia' }, fontSize: 40, autoLeading: true, leading: 0 };
    expect(openCard({ style }).layer.text!.lineHeight).toBeCloseTo(1.2);
  });

  it('opens and closes for edit without a change or a History step, and retyping keeps its numbers', () => {
    const { document, layer } = openCard({ style: { font: { name: 'Georgia' }, fontSize: 33.37, autoLeading: false, leading: 43, tracking: 17 } });
    const text = layer.text!;
    useEditorStore.getState().setResourceBridge(null);
    useEditorStore.getState().setDocument({ ...document, activeLayerId: layer.id });
    const open = () => {
      const current = useEditorStore.getState().document!;
      return { baseContent: text.content, baseRevision: current.revision, baseText: text, bounds: { x: 0, y: 0, w: 1, h: 1 }, currentText: text, documentId: current.id,
        draft: text.content, expectedDocument: current, layerId: layer.id, original: text.content, splices: [] };
    };
    const session = createTextDraftSession(text, { start: 0, end: text.content.length, direction: 'forward' });
    expect(useEditorStore.getState().commitTextSplices(layer.id, draftCommitRequest(open(), layer, session))).toBe('unchanged');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    const splice = { start: 0, end: text.content.length, insert: 'Evening lamp' };
    const typed = { ...session, current: { ...session.current, currentText: { ...text, content: 'Evening lamp' }, spliceCount: 1 }, splices: [splice] };
    expect(useEditorStore.getState().commitTextSplices(layer.id, draftCommitRequest(open(), layer, typed))).toBe('committed');
    const { fontSize, letterSpacing, lineHeight, x, y } = text;
    expect(useEditorStore.getState().document!.layers.find(({ id }) => id === layer.id)!.text).toMatchObject({ content: 'Evening lamp', fontSize, letterSpacing, lineHeight, x, y });
  });
});
