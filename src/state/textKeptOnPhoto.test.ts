import { describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer, createTextContent, type TextContent } from '@/model/Layer';

import { useEditorStore } from './editorStore';
import { startingLineStrokeWidth } from './slices/workspaceSlice';
import { textFontSizeOnPhoto } from './textFontSizeOnPhoto';
import { wordsKeptOnPhoto } from './textKeptOnPhoto';

// Letters of the wide font are twice as wide; a real canvas is not needed to see what happens to the size.
vi.mock('@/lib/text/textFrame', () => ({
  measureTextEditingLayout: (text: TextContent) => text,
  textFrameBox: (_text: TextContent, { content, fontFamily, fontSize }: TextContent) => ({ x: 0, y: 0, h: fontSize, w: content.length * fontSize * (fontFamily === 'wide' ? 1 : 0.5) }),
}));

const photo = { width: 1000, height: 1000 };
const words = (over: Partial<TextContent>): TextContent => ({ ...createTextContent(1000, 1000), content: 'ten lettrs', fontFamily: 'slim', fontSize: 160, ...over });

describe('words in another font', () => {
  it('stay as wide as they were instead of running off the photo, and keep their size where they fit', () => {
    const layer = { ...createRasterLayer({ name: 'Text', width: 1000, height: 1000 }), text: words({}) };
    expect(wordsKeptOnPhoto(layer, words({ fontFamily: 'wide' }), photo).fontSize).toBe(80);
    const small = { ...layer, text: words({ fontSize: 60 }) };
    expect(wordsKeptOnPhoto(small, words({ fontFamily: 'wide', fontSize: 60 }), photo).fontSize).toBe(60);
  });
});

describe('the size of the next words', () => {
  it('is as large to the eye on a large photo as where it was set', () => {
    const set = { textFontSizeAutomatic: false, textFontSizeSetOn: 84, toolOptions: { textFontSize: 60 } };
    expect(textFontSizeOnPhoto(set, { width: 1664, height: 1664 })).toBe(60);
    expect(textFontSizeOnPhoto(set, { width: 6000, height: 4000 })).toBe(141);
  });

  it('scales automatic line and arrow stroke width with photo size and across tab switches until changed by hand', () => {
    expect(startingLineStrokeWidth(600, 400)).toBe(4);
    expect(startingLineStrokeWidth(800, 800)).toBe(4);
    expect(startingLineStrokeWidth(2496, 1664)).toBe(8);
    expect(startingLineStrokeWidth(6000, 4000)).toBe(20);

    const store = useEditorStore.getState();
    const prev = { doc: store.document, tool: store.activeTool, opts: store.toolOptions, auto: store.vectorStrokeWidthAutomatic };
    try {
      useEditorStore.setState({ vectorStrokeWidthAutomatic: true });
      store.setDocument(createDocument({ name: 'Phone', width: 2496, height: 1664, layers: [createRasterLayer({ id: 'p1', name: 'Photo', width: 2496, height: 1664 })] }));
      store.setActiveTool('shape');
      store.updateToolOptions({ shapeKind: 'line', shapeLineHeads: 'end' });
      expect(useEditorStore.getState().toolOptions.vectorStrokeWidth).toBe(8);

      store.setDocument(createDocument({ name: 'Small', width: 300, height: 200, layers: [createRasterLayer({ id: 'p2', name: 'Photo', width: 300, height: 200 })] }));
      expect(useEditorStore.getState().toolOptions.vectorStrokeWidth).toBe(4);
      const smallSession = useEditorStore.getState().captureDocumentSession();

      store.setDocument(createDocument({ name: 'Large', width: 6000, height: 4000, layers: [createRasterLayer({ id: 'p3', name: 'Photo', width: 6000, height: 4000 })] }));
      expect(useEditorStore.getState().toolOptions.vectorStrokeWidth).toBe(20);

      // Switching back to an existing tab (restoreDocumentSession) rescales automatically too.
      store.restoreDocumentSession(smallSession);
      expect(useEditorStore.getState().toolOptions.vectorStrokeWidth).toBe(4);

      store.updateToolOptions({ vectorStrokeWidth: 6 });
      store.setDocument(createDocument({ name: 'Phone2', width: 2496, height: 1664, layers: [createRasterLayer({ id: 'p4', name: 'Photo', width: 2496, height: 1664 })] }));
      expect(useEditorStore.getState().toolOptions.vectorStrokeWidth).toBe(6);
    } finally {
      store.setDocument(prev.doc);
      useEditorStore.setState({ activeTool: prev.tool, toolOptions: prev.opts, vectorStrokeWidthAutomatic: prev.auto });
    }
  });
});
