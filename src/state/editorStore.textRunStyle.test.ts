import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderTextToPixels } from '@/lib/text/text';
import { createDocument } from '@/model/Document';
import { createRasterLayer, createTextContent, type TextContent } from '@/model/Layer';

import { useEditorStore, type LayerResourceBridge, type TextRunStyleCommitRequest } from './editorStore';

// Isolate native model/checked-install ownership; actual text raster fidelity needs the browser renderer suite.
vi.mock('@/lib/text/text', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/text/text')>(),
  measureTextInkBounds: vi.fn((text: TextContent) => ({ left: text.x, top: text.y, right: text.x + 20, bottom: text.y + 8 })),
  renderTextToPixels: vi.fn((_text: TextContent, width: number, height: number) => new Uint8Array(width * height * 4)),
}));

function bridge(replaceLayerPixelsChecked: NonNullable<LayerResourceBridge['replaceLayerPixelsChecked']>): LayerResourceBridge {
  return {
    applyCoverage: () => {}, applyCoverageRegion: () => {}, applyDisplacementWarp: () => {},
    applyImage: () => {}, applyMask: () => {}, captureCompositeSample: () => null,
    captureHistogram: () => null, clearLayer: () => {}, copyLayer: () => {}, copyMask: () => {},
    createLayer: () => {}, createMask: () => {}, deleteMask: () => {}, disposeBackup: () => {},
    disposeLayer: () => {}, duplicateLayer: () => {}, flipLayer: () => {}, getPerfStats: () => null,
    invalidateEffectCache: () => {}, invalidateEffectCaches: () => {}, replaceLayerPixelsChecked,
    copyLayerChecked: () => true, restoreLayerChecked: () => true,
    replaceLayer: () => {}, replaceMask: () => {}, resampleDrawable: () => {}, restoreLayer: () => {},
    restoreMask: () => {}, rotateLayer: () => {}, runBenchmark: () => null, uploadMask: () => {},
  };
}
function request(): TextRunStyleCommitRequest {
  const state = useEditorStore.getState();
  return { expectedDocument: state.document!, expectedText: state.document!.layers[0]!.text!,
    revision: state.document!.revision, replacementEpoch: state.documentReplacementEpoch,
    start: 0, end: 5, change: { kind: 'patch', style: { bold: true } } };
}

beforeEach(() => {
  vi.clearAllMocks();
  useEditorStore.getState().setResourceBridge(null);
  const layer = createRasterLayer({ id: 'text', name: 'Text', width: 80, height: 40 });
  // A mask keeps the layer's size, and a canvas without tile access can give it no other.
  layer.hasMask = true;
  layer.text = { ...createTextContent(80, 40), content: 'Hello world', boxWidth: 40, boxHeight: 20, runs: [{ start: 0, end: 11, style: { color: '#ff0000' } }] };
  useEditorStore.getState().setDocument(createDocument({ name: 'Text format', width: 80, height: 40, layers: [layer], activeLayerId: layer.id }));
});
afterEach(() => useEditorStore.getState().setResourceBridge(null));

describe('native selected-text formatting ownership', () => {
  it('renders the selected runs once and replays the retained native sources', () => {
    const install = vi.fn(() => true);
    useEditorStore.getState().setResourceBridge(bridge(install));
    const captured = request();
    expect(useEditorStore.getState().commitTextRunStyle('text', captured)).toBe('committed');
    const after = useEditorStore.getState().document!;
    expect(after.layers[0]!.text!.content).toBe('Hello world');
    expect(after.layers[0]!.text!.runs).toEqual([
      { start: 0, end: 5, style: { color: '#ff0000', bold: true, fontWeight: 700 } },
      { start: 5, end: 11, style: { color: '#ff0000' } },
    ]);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(install).toHaveBeenCalledTimes(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(captured.expectedDocument);
    expect(install).toHaveBeenCalledTimes(1);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document).toBe(after);
    expect(install).toHaveBeenCalledTimes(2);
    expect(vi.mocked(renderTextToPixels).mock.calls.map(call => call[0])).toEqual([after.layers[0]!.text]);
  });

  it.each(['document', 'epoch', 'text', 'range', 'resource', 'unchanged'] as const)('refuses %s drift or no-op before raster entry', kind => {
    const captured = request();
    const state = useEditorStore.getState();
    const candidate: TextRunStyleCommitRequest = {
      ...captured,
      ...(kind === 'document' ? { expectedDocument: { ...captured.expectedDocument } } : {}),
      ...(kind === 'epoch' ? { replacementEpoch: captured.replacementEpoch + 1 } : {}),
      ...(kind === 'text' ? { expectedText: { ...captured.expectedText } } : {}),
      ...(kind === 'range' ? { end: 0 } : {}),
      ...(kind === 'unchanged' ? { change: { kind: 'patch', style: {} } as const } : {}),
    };
    const expected = { document: 'document-stale', epoch: 'document-stale', text: 'target-unavailable',
      range: 'invalid-range', resource: 'resource-unavailable', unchanged: 'unchanged' } as const;
    expect(state.commitTextRunStyle('text', candidate)).toBe(expected[kind]);
    expect(useEditorStore.getState().document).toBe(state.document);
    expect(useEditorStore.getState().history).toBe(state.history);
    expect(renderTextToPixels).not.toHaveBeenCalled();
  });

  it('reports a checked-install refusal as unconfirmed and publishes no model command', () => {
    const install = vi.fn(() => false);
    useEditorStore.getState().setResourceBridge(bridge(install));
    const state = useEditorStore.getState();
    expect(state.commitTextRunStyle('text', request())).toBe('publication-unconfirmed');
    expect(install).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().document).toBe(state.document);
    expect(useEditorStore.getState().history).toBe(state.history);
  });

  it('does not publish a command when installation reentrantly substitutes its source', () => {
    const install = vi.fn(() => {
      useEditorStore.setState({ document: { ...useEditorStore.getState().document!, name: 'Foreign replacement' } });
      return true;
    });
    useEditorStore.getState().setResourceBridge(bridge(install));
    const state = useEditorStore.getState();
    expect(state.commitTextRunStyle('text', request())).toBe('publication-unconfirmed');
    expect(install).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().document!.name).toBe('Foreign replacement');
    expect(useEditorStore.getState().document!.layers[0]!.text).toBe(state.document!.layers[0]!.text);
    expect(useEditorStore.getState().history).toBe(state.history);
  });
});
