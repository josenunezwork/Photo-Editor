import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer, createTextContent, type TextContent } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { executeAgentTextContentUpdateV1 } from './agentTextContentUpdateExecution';

const raster = vi.hoisted(() => ({ overflow: false, overhang: false, rendered: 0 }));
vi.mock('@/lib/text/text', () => ({
  fragmentFontShorthand: () => '12px sans-serif',
  resolveTextEditingLayout: (text: TextContent) => ({ effectiveFontSize: text.fontSize, maxLines: 1,
    editingLines: [{ text: text.content, width: raster.overflow ? 200 : 30, height: 12, left: 0, top: 0, baseline: 10, ascent: 10, descent: 2 }] }),
  renderTextToPixels: (_text: TextContent, width: number, height: number) => { raster.rendered += 1; return new Uint8Array(width * height * 4).fill(201); },
}));

function fixture() {
  const layer = createRasterLayer({ id: 'private-text', name: 'Private', width: 80, height: 40 });
  layer.text = { ...createTextContent(80, 40), x: 0, y: 0, fontSize: 12, content: 'Old' };
  const document = createDocument({ id: 'private-document', name: 'Private', width: 80, height: 40, layers: [layer], activeLayerId: layer.id });
  useEditorStore.getState().setDocument(document);
  let pixels = new Uint8Array(80 * 40 * 4).fill(17);
  const replace = vi.fn((_layer, _width, _height, next: Uint8Array) => { pixels = next.slice(); return true; });
  const read = vi.fn(() => ({ width: 80, height: 40, data: pixels }));
  const bridge = { readLayerPixels: read, replaceLayerPixelsChecked: replace } as unknown as LayerResourceBridge;
  useEditorStore.getState().setResourceBridge(bridge);
  const execute = (content = 'New', extra = {}) => executeAgentTextContentUpdateV1(
    { documentId: document.id, revision: document.revision },
    { documentId: document.id, revision: document.revision, handle: 'layer-1' },
    { layer: 'layer-1', content },
    { expectedDocument: document, gate: new AutomationExecutionGate({ fallbackMode: 'test-fifo' }), assessLiveCapability: () => 'ok', ...extra },
  );
  return { document, layer, bridge, replace, read, execute, pixels: () => pixels };
}

beforeEach(() => {
  raster.overflow = false; raster.overhang = false; raster.rendered = 0;
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ measureText: () => ({ width: 30,
    actualBoundingBoxLeft: raster.overhang ? 2 : 0, actualBoundingBoxRight: 30, actualBoundingBoxAscent: 10, actualBoundingBoxDescent: 2 }) }) }), fonts: { status: 'loaded', check: () => true } });
});
afterEach(() => { useEditorStore.getState().setResourceBridge(null); useEditorStore.getState().setDocument(null); vi.unstubAllGlobals(); });

describe('checked existing text resources', () => {
  it('keeps layer metadata, one native history command and exact imported pixels through Undo/Redo', async () => {
    const f = fixture();
    const result = await f.execute();
    expect(result.code).toBe('committed');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    const after = useEditorStore.getState().document!.layers[0]!;
    expect(after).toEqual({ ...f.layer, text: { ...f.layer.text, content: 'New' } });
    expect(f.pixels().every(value => value === 201)).toBe(true);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers[0]!.text!.content).toBe('Old');
    expect(f.pixels().every(value => value === 17)).toBe(true);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document!.layers[0]!.text!.content).toBe('New');
    expect(f.pixels().every(value => value === 201)).toBe(true);
    expect(raster.rendered).toBe(1);
  });

  it('makes identical content a zero-resource, zero-history no-op', async () => {
    const f = fixture();
    expect((await f.execute('Old')).code).toBe('no-op');
    expect(f.read).not.toHaveBeenCalled(); expect(f.replace).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('refuses actual overflow and absent checked backing before mutation', async () => {
    const f = fixture(); raster.overflow = true;
    expect((await f.execute()).code).toBe('text-does-not-fit');
    expect(f.replace).not.toHaveBeenCalled();
    raster.overflow = false; useEditorStore.getState().setResourceBridge(null);
    expect((await f.execute()).code).toBe('capability-unavailable');
    expect(useEditorStore.getState().document).toBe(f.document);
  });

  it('refuses glyph overhang outside the backing even when the advance width fits', async () => {
    const f = fixture(); raster.overhang = true;
    expect((await f.execute()).code).toBe('text-does-not-fit');
    expect(f.replace).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('refuses raster targets, locked text and Stop without a history entry', async () => {
    const f = fixture(); f.layer.text = undefined;
    expect((await f.execute()).code).toBe('target-incompatible');
    f.layer.text = { ...createTextContent(80, 40), content: 'Old' }; f.layer.locked = true;
    expect((await f.execute()).code).toBe('target-locked');
    f.layer.locked = false;
    expect((await f.execute('New', { assertActive: () => false })).code).toBe('aborted');
    expect(f.replace).not.toHaveBeenCalled();
  });

  it('restores the old backing if Stop arrives during the checked initial installation', async () => {
    const f = fixture(); let live = true;
    f.replace.mockImplementationOnce((_layer, _width, _height, next: Uint8Array) => { live = false; return next.length > 0; });
    expect((await f.execute('New', { assertActive: () => live })).code).toBe('commit-failed');
    expect(f.replace).toHaveBeenCalledTimes(2);
    expect(useEditorStore.getState().document).toBe(f.document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('refuses same-ID document replacement during the checked read without installing pixels', async () => {
    const f = fixture();
    f.read.mockImplementationOnce(() => {
      useEditorStore.getState().setDocument({ ...f.document });
      return { width: 80, height: 40, data: new Uint8Array(80 * 40 * 4) };
    });
    expect((await f.execute()).code).toBe('aborted');
    expect(f.replace).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('reports uncertainty instead of clean failure if a backing callback replaces its owner', async () => {
    const f = fixture();
    f.replace.mockImplementationOnce(() => { useEditorStore.getState().setResourceBridge(null); return true; });
    expect((await f.execute()).code).toBe('commit-state-uncertain');
    expect(useEditorStore.getState().document).toBe(f.document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
});
