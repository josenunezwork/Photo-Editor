import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer, createTextContent, type TextContent } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { executeAgentTextContentUpdateV1 } from './agentTextContentUpdateExecution';

const raster = vi.hoisted(() => ({ overflow: false, overhang: false, rendered: 0, onRender: null as (() => void) | null }));
vi.mock('@/lib/text/text', () => ({
  fragmentFontShorthand: () => '12px sans-serif',
  applyTextCanvasFont: (context: { font: string }) => { context.font = '12px sans-serif'; },
  resolveTextEditingLayout: (text: TextContent) => ({ effectiveFontSize: text.fontSize, maxLines: 1,
    editingLines: [{ text: text.content, width: raster.overflow ? 200 : 30, height: 12, left: 0, top: 0, baseline: 10, ascent: 10, descent: 2 }] }),
  renderTextToPixels: (_text: TextContent, width: number, height: number) => { raster.rendered += 1; raster.onRender?.(); return new Uint8Array(width * height * 4).fill(201); },
}));

function fixture(depth = 0) {
  const grandparent = createGroupLayer({ id: 'grandparent', name: 'Grandparent', width: 80, height: 40 });
  const parent = createGroupLayer({ id: 'parent', name: 'Parent', width: 80, height: 40, parentId: depth === 2 ? grandparent.id : null });
  const layer = createRasterLayer({ id: 'private-text', name: 'Private', width: 80, height: 40 });
  layer.parentId = depth > 0 ? parent.id : null;
  layer.text = { ...createTextContent(80, 40), x: 0, y: 0, fontSize: 12, content: 'Old' };
  const document = createDocument({ id: 'private-document', name: 'Private', width: 80, height: 40,
    layers: [...(depth === 2 ? [grandparent] : []), ...(depth > 0 ? [parent] : []), layer], activeLayerId: layer.id });
  const handle = `layer-${document.layers.indexOf(layer) + 1}`;
  useEditorStore.getState().setDocument(document);
  let pixels = new Uint8Array(80 * 40 * 4).fill(17);
  const replace = vi.fn((_layer, _width, _height, next: Uint8Array) => { pixels = next.slice(); return true; });
  const read = vi.fn(() => ({ width: 80, height: 40, data: pixels }));
  const bridge = { readLayerPixels: read, replaceLayerPixelsChecked: replace } as unknown as LayerResourceBridge;
  useEditorStore.getState().setResourceBridge(bridge);
  const execute = (content = 'New', extra = {}) => executeAgentTextContentUpdateV1(
    { documentId: document.id, revision: document.revision },
    { documentId: document.id, revision: document.revision, handle },
    { layer: handle, content },
    { expectedDocument: document, gate: new AutomationExecutionGate({ fallbackMode: 'test-fifo' }), assessLiveCapability: () => 'ok', ...extra },
  );
  return { document, layer, parent, grandparent, bridge, replace, read, execute, pixels: () => pixels };
}

beforeEach(() => {
  raster.overflow = false; raster.overhang = false; raster.rendered = 0; raster.onRender = null;
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ measureText: () => ({ width: 30,
    actualBoundingBoxLeft: raster.overhang ? 2 : 0, actualBoundingBoxRight: 30, actualBoundingBoxAscent: 10, actualBoundingBoxDescent: 2 }) }) }), fonts: { status: 'loaded', check: () => true } });
});
afterEach(() => { useEditorStore.getState().setResourceBridge(null); useEditorStore.getState().setDocument(null); vi.unstubAllGlobals(); });

describe('checked existing text resources', () => {
  it.each([1, 2])('refuses an effective ancestor lock at depth %i before reading or installing backing pixels', async depth => {
    const f = fixture(depth);
    (depth === 1 ? f.parent : f.grandparent).locked = true;
    expect((await f.execute()).code).toBe('target-locked');
    expect(f.read).not.toHaveBeenCalled(); expect(f.replace).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('rechecks inherited locks after admission callbacks and rendering', async () => {
    const first = fixture(1);
    expect((await first.execute('New', { assessLiveCapability: () => { first.parent.locked = true; return 'ok'; } })).code).toBe('aborted');
    expect(first.read).not.toHaveBeenCalled(); expect(first.replace).not.toHaveBeenCalled();
    const second = fixture(2);
    raster.onRender = () => { second.grandparent.locked = true; };
    expect((await second.execute()).code).toBe('aborted');
    expect(second.replace).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('checks the current ancestor lock after waiting for the execution gate', async () => {
    const f = fixture(1);
    let release = () => {};
    const waiting = new Promise<void>(resolve => { release = resolve; });
    const gate = new AutomationExecutionGate({ lockManager: { request: async (_name, _options, work) => { await waiting; return work(); } } });
    const pending = f.execute('New', { gate });
    f.parent.locked = true;
    release();
    expect((await pending).code).toBe('target-locked');
    expect(f.read).not.toHaveBeenCalled(); expect(f.replace).not.toHaveBeenCalled();
  });

  it('compensates an unpublished installation if an ancestor becomes locked at the publication boundary', async () => {
    const f = fixture(1);
    f.replace.mockImplementationOnce(() => { f.parent.locked = true; return true; });
    expect((await f.execute()).code).toBe('commit-failed');
    expect(f.replace).toHaveBeenCalledTimes(2);
    expect(f.pixels().every(value => value === 17)).toBe(true);
    expect(useEditorStore.getState().document).toBe(f.document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('replays the admitted native history independently of later edit locks', async () => {
    const f = fixture(2);
    expect((await f.execute()).code).toBe('committed');
    f.grandparent.locked = true;
    useEditorStore.getState().undo();
    expect(f.pixels().every(value => value === 17)).toBe(true);
    useEditorStore.getState().redo();
    expect(f.pixels().every(value => value === 201)).toBe(true);
    expect(useEditorStore.getState().document!.layers.at(-1)!.text!.content).toBe('New');
    expect(f.grandparent.locked).toBe(true);
  });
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

  it('refuses a layer whose font is not on this device, which the browser check calls loaded', async () => {
    const f = fixture();
    // Every font measures alike here, as a missing one does.
    Object.assign(document.fonts, { [Symbol.iterator]: () => [][Symbol.iterator]() });
    f.layer.text = { ...f.layer.text!, fontFamily: '"Not Installed", sans-serif' };
    expect((await f.execute()).code).toBe('layout-unavailable');
    expect(f.replace).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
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
