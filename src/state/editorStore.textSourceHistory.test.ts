import { initializeCanvas, writePsdUint8Array, type Psd } from 'ag-psd';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { parsePhotoshopBuffer } from '@/lib/project/photoshop';
import { DOCUMENT_BYTE_ADMISSION_CEILING_BYTES } from '@/lib/document/documentByteAdmission';
import { renderTextToPixels } from '@/lib/text/text';
import type { TextContent } from '@/model/Layer';

import { useEditorStore, type LayerResourceBridge } from './editorStore';

vi.mock('@/lib/text/text', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/text/text')>(),
  renderTextToPixels: vi.fn((_text: TextContent, width: number, height: number) => new Uint8Array(width * height * 4).fill(37)),
}));
vi.mock('@/lib/text/textSelection', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/text/textSelection')>(),
  textToSelection: () => ({ bounds: { x: 0, y: 0, w: 1, h: 1 } }),
}));

beforeAll(() => {
  initializeCanvas(
    () => { throw new Error('Unexpected canvas request in raw-image-data PSD test.'); },
    (width, height) => ({ colorSpace: 'srgb', data: new Uint8ClampedArray(width * height * 4), height, width } as ImageData),
  );
});
afterEach(() => {
  useEditorStore.getState().clearHistory();
  useEditorStore.getState().setResourceBridge(null);
  vi.clearAllMocks();
});

function setup() {
  const source = new Uint8Array([80, 110, 140, 255, 84, 114, 144, 255]);
  const fixture: Psd = {
    width: 4,
    height: 3,
    children: [{
      id: 21, name: 'Title', left: 1, top: 1,
      imageData: { data: source, width: 2, height: 1 },
      mask: { defaultColor: 255, left: 1, top: 1,
        imageData: { data: new Uint8Array([73, 73, 73, 255, 211, 211, 211, 255]), width: 2, height: 1 } },
      text: {
        paragraphStyle: { justification: 'center' },
        style: { fauxBold: true, fillColor: { r: 255, g: 32, b: 16 }, font: { name: 'Inter Bold' }, fontSize: 18, leading: 22, tracking: 50 },
        text: 'Hello PSD', transform: [1, 0, 0, 1, 2, 2],
      },
    }],
  };
  const imported = parsePhotoshopBuffer(writePsdUint8Array(fixture, { noBackground: true }));
  const layer = imported.document.layers.find((item) => item.name === 'Title')!;
  expect(layer.text?.content).toBe('Hello PSD');
  expect(layer.hasMask).toBe(true);
  expect(Array.from(imported.layerAssets[layer.id]!.data)).toEqual(Array.from(source));
  const document = { ...imported.document, activeLayerId: layer.id };
  useEditorStore.getState().setResourceBridge(null);
  useEditorStore.getState().setDocument(document);
  const sources = new Map<string, Uint8Array>([[layer.id, source.slice()]]);
  const mask = imported.maskAssets[layer.id]!.data.slice();
  const maskBefore = mask.slice();
  const maskOperations = vi.fn();
  const dispose = vi.fn((id: string) => { sources.delete(id); });
  const copy = vi.fn((from: string, to: string) => {
    const pixels = sources.get(from);
    if (!pixels) return false;
    sources.set(to, pixels.slice());
    return true;
  });
  const restore = vi.fn((from: string, to: string) => {
    const pixels = sources.get(from);
    if (!pixels) return false;
    sources.set(to, pixels.slice());
    return true;
  });
  const replace = vi.fn<NonNullable<LayerResourceBridge['replaceLayerPixelsChecked']>>((target, _w, _h, pixels) => {
    sources.set(target.id, pixels.slice());
    return true;
  });
  const bridge: LayerResourceBridge = {
    applyCoverage: () => {}, applyCoverageRegion: () => {}, applyDisplacementWarp: () => {}, applyImage: () => {}, applyMask: () => {},
    captureCompositeSample: () => null, captureHistogram: () => null, clearLayer: () => {}, copyLayer: () => {}, copyMask: () => {}, createLayer: () => {},
    createMask: maskOperations, deleteMask: maskOperations, disposeBackup: dispose, disposeLayer: () => {}, duplicateLayer: () => {}, flipLayer: () => {},
    getPerfStats: () => null, invalidateEffectCache: () => {}, invalidateEffectCaches: () => {},
    copyLayerChecked: copy, restoreLayerChecked: restore, replaceLayer: () => {}, replaceLayerPixelsChecked: replace,
    replaceMask: maskOperations, resampleDrawable: () => {}, restoreLayer: () => {}, restoreMask: maskOperations, rotateLayer: () => {}, runBenchmark: () => null, uploadMask: maskOperations,
  };
  useEditorStore.getState().setResourceBridge(bridge);
  return { source, document, layer, sources, bridge, copy, restore, replace, dispose, mask, maskBefore, maskOperations };
}

const actions = {
  'text content': (id: string) => useEditorStore.getState().setTextContent(id, { content: 'New' }),
  'text splices': (id: string) => {
    const document = useEditorStore.getState().document!;
    expect(useEditorStore.getState().commitTextSplices(id, {
      documentId: document.id, expectedDocument: document, baseRevision: document.revision,
      baseContent: 'Hello PSD', splices: [{ start: 0, end: 9, insert: 'New' }], finalContent: 'New',
    })).toBe('committed');
  },
  'text run formatting': (id: string) => {
    const state = useEditorStore.getState();
    expect(state.commitTextRunStyle(id, { expectedDocument: state.document!, expectedText: state.document!.layers[0]!.text!,
      revision: state.document!.revision, replacementEpoch: state.documentReplacementEpoch,
      start: 0, end: 5, change: { kind: 'patch', style: { italic: true } },
    })).toBe('committed');
  },
  'text style preset': () => useEditorStore.getState().applyTextStylePreset('text-hero'),
  'center text': (id: string) => useEditorStore.getState().centerTextLayer(id),
  'fit text width': (id: string) => useEditorStore.getState().fitTextLayerToWidth(id),
  'fit text bounds': (id: string) => useEditorStore.getState().fitTextLayerToBounds(id),
};

describe('native text source history', () => {
  it.each(Object.entries(actions))('restores the cached PSD source exactly for %s', (_name, action) => {
    const { source, document, layer, sources, copy, restore, replace, mask, maskBefore, maskOperations } = setup();
    action(layer.id);
    const after = useEditorStore.getState().document!;
    expect(after).not.toBe(document);
    expect(copy).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledTimes(1);
    expect(vi.mocked(renderTextToPixels)).toHaveBeenCalledTimes(1);
    expect(mask).toEqual(maskBefore);
    expect(maskOperations).not.toHaveBeenCalled();
    expect(sources.get(layer.id)).not.toEqual(source);
    const edited = sources.get(layer.id)!.slice();
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(document);
    expect(sources.get(layer.id)).toEqual(source);
    expect(restore).toHaveBeenCalledTimes(1);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document).toBe(after);
    expect(sources.get(layer.id)).toEqual(edited);
    expect(replace).toHaveBeenCalledTimes(2);
    expect(vi.mocked(renderTextToPixels)).toHaveBeenCalledTimes(1);
    expect(after.layers[0]).toMatchObject({ offset: layer.offset, size: layer.size, sourceSize: layer.sourceSize,
      rotation: layer.rotation, hasMask: layer.hasMask, styles: layer.styles, parentId: layer.parentId, clipToBelow: layer.clipToBelow });
    expect(useEditorStore.getState().history.estimatedMemoryBytes).toBe(24);
  });

  it('refuses a failed native copy before rendering or changing the source', () => {
    const { source, document, layer, sources, copy, replace } = setup();
    copy.mockReturnValueOnce(false);
    expect(() => useEditorStore.getState().setTextContent(layer.id, { content: 'New' })).toThrow();
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(sources.get(layer.id)).toEqual(source);
    expect(replace).not.toHaveBeenCalled();
    expect(renderTextToPixels).not.toHaveBeenCalled();
  });

  it('admits memory before making a source copy or rendering', () => {
    const { source, document, layer, sources, copy, replace } = setup();
    useEditorStore.setState({ history: { ...useEditorStore.getState().history,
      estimatedMemoryBytes: DOCUMENT_BYTE_ADMISSION_CEILING_BYTES } });
    const before = useEditorStore.getState().history;
    expect(() => actions['text content'](layer.id)).not.toThrow();
    expect(useEditorStore.getState().documentByteAdmissionWarning).not.toBeNull();
    expect(useEditorStore.getState().history).toBe(before);
    expect(useEditorStore.getState().document).toBe(document);
    expect(sources.get(layer.id)).toEqual(source);
    expect(copy).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(renderTextToPixels).not.toHaveBeenCalled();
  });

  it('does not retain resources for an unchanged text update', () => {
    const { document, layer, copy, replace } = setup();
    const normalized = { ...document, layers: [{ ...layer, text: { ...layer.text!, overflow: 'visible' as const } }] };
    useEditorStore.setState({ document: normalized });
    useEditorStore.getState().setTextContent(layer.id, { content: 'Hello PSD' });
    expect(useEditorStore.getState().document).toBe(normalized);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(copy).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(renderTextToPixels).not.toHaveBeenCalled();
  });

  it('releases a captured source when rendering fails', () => {
    const { source, document, layer, sources, dispose, replace } = setup();
    vi.mocked(renderTextToPixels).mockImplementationOnce(() => { throw new Error('renderer failed'); });
    expect(() => actions['text content'](layer.id)).toThrow('renderer failed');
    expect(dispose).toHaveBeenCalledOnce();
    expect(sources.get(layer.id)).toEqual(source);
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(replace).not.toHaveBeenCalled();
  });

  it('reports owner substitution during installation without publishing the draft', () => {
    const { document, layer, replace } = setup();
    replace.mockImplementationOnce(() => {
      useEditorStore.setState({ document: { ...document, name: 'Other owner' } });
      return true;
    });
    expect(useEditorStore.getState().commitTextSplices(layer.id, {
      documentId: document.id, expectedDocument: document, baseRevision: document.revision,
      baseContent: 'Hello PSD', splices: [{ start: 0, end: 9, insert: 'New' }], finalContent: 'New',
    })).toBe('publication-unconfirmed');
    expect(useEditorStore.getState().document?.name).toBe('Other owner');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('preserves the history witness when a subscriber throws after document publication', () => {
    const { document, layer, sources, source } = setup();
    let threw = false;
    const unsubscribe = useEditorStore.subscribe((state) => {
      if (!threw && state.document?.layers[0]?.text?.content === 'New') {
        threw = true;
        throw new Error('subscriber failed');
      }
    });
    try {
      expect(useEditorStore.getState().commitTextSplices(layer.id, {
        documentId: document.id, expectedDocument: document, baseRevision: document.revision,
        baseContent: 'Hello PSD', splices: [{ start: 0, end: 9, insert: 'New' }], finalContent: 'New',
      })).toBe('committed');
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
      useEditorStore.getState().undo();
      expect(sources.get(layer.id)).toEqual(source);
    } finally {
      unsubscribe();
    }
  });

  it('reconciles Undo when a subscriber throws after the native source and model are published', () => {
    const { document, layer, sources, source, restore } = setup();
    actions['text content'](layer.id);
    const after = useEditorStore.getState().document;
    let notified = false;
    const unsubscribe = useEditorStore.subscribe((state) => {
      if (!notified && state.document === document) {
        notified = true;
        throw new Error('Undo subscriber failed after publication');
      }
    });
    try {
      expect(() => useEditorStore.getState().undo()).not.toThrow();
      expect(useEditorStore.getState().document).toBe(document);
      expect(sources.get(layer.id)).toEqual(source);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      expect(useEditorStore.getState().history.redoStack).toHaveLength(1);
      useEditorStore.getState().undo();
      expect(restore).toHaveBeenCalledTimes(1);
      useEditorStore.getState().redo();
      expect(useEditorStore.getState().document).toBe(after);
    } finally {
      unsubscribe();
    }
  });

  it('reconciles Redo when a subscriber throws after the native source and model are published', () => {
    const { document, layer, sources, source, replace } = setup();
    actions['text content'](layer.id);
    const after = useEditorStore.getState().document;
    const edited = sources.get(layer.id)!.slice();
    useEditorStore.getState().undo();
    let notified = false;
    const unsubscribe = useEditorStore.subscribe((state) => {
      if (!notified && state.document === after) {
        notified = true;
        throw new Error('Redo subscriber failed after publication');
      }
    });
    try {
      expect(() => useEditorStore.getState().redo()).not.toThrow();
      expect(useEditorStore.getState().document).toBe(after);
      expect(sources.get(layer.id)).toEqual(edited);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
      expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
      useEditorStore.getState().redo();
      expect(replace).toHaveBeenCalledTimes(2);
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document).toBe(document);
      expect(sources.get(layer.id)).toEqual(source);
    } finally {
      unsubscribe();
    }
  });

  it.each(['undo', 'redo'] as const)('does not treat direct document substitution during %s resource failure as publication', (direction) => {
    const { document, layer, restore, replace } = setup();
    actions['text content'](layer.id);
    const after = useEditorStore.getState().document!;
    if (direction === 'redo') useEditorStore.getState().undo();
    const target = direction === 'undo' ? document : after;
    const history = useEditorStore.getState().history;
    const substitute = () => {
      useEditorStore.setState({ document: target });
      throw new Error('resource callback failed before native publication');
    };
    if (direction === 'undo') restore.mockImplementationOnce(substitute);
    else replace.mockImplementationOnce(substitute);
    expect(() => useEditorStore.getState()[direction]()).toThrow('resource callback failed before native publication');
    expect(useEditorStore.getState().history).toBe(history);
  });

  it('keeps Undo in place on a refused restore and permits a later retry', () => {
    const { source, layer, sources, restore } = setup();
    actions['text content'](layer.id);
    const after = useEditorStore.getState().document;
    const edited = sources.get(layer.id)!.slice();
    restore.mockReturnValueOnce(false);
    expect(() => useEditorStore.getState().undo()).toThrow();
    expect(useEditorStore.getState().document).toBe(after);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(sources.get(layer.id)).toEqual(edited);
    useEditorStore.getState().undo();
    expect(sources.get(layer.id)).toEqual(source);
  });

  it('keeps Redo in place on a refused replacement and permits a later retry', () => {
    const { source, layer, sources, replace } = setup();
    actions['text content'](layer.id);
    const edited = sources.get(layer.id)!.slice();
    useEditorStore.getState().undo();
    const before = useEditorStore.getState().document;
    replace.mockReturnValueOnce(false);
    expect(() => useEditorStore.getState().redo()).toThrow();
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(1);
    expect(sources.get(layer.id)).toEqual(source);
    useEditorStore.getState().redo();
    expect(sources.get(layer.id)).toEqual(edited);
  });

  it('uses the current bridge when replaying an existing source', () => {
    const { source, layer, sources, bridge, restore } = setup();
    actions['text content'](layer.id);
    const currentRestore = vi.fn(bridge.restoreLayerChecked!);
    useEditorStore.getState().setResourceBridge({ ...bridge, copyLayerChecked: undefined, restoreLayerChecked: currentRestore });
    useEditorStore.getState().undo();
    expect(currentRestore).toHaveBeenCalledOnce();
    expect(restore).toHaveBeenCalledOnce();
    expect(sources.get(layer.id)).toEqual(source);
  });

  it('renders model-only history when a resource bridge is attached later', () => {
    const { layer, bridge, replace } = setup();
    useEditorStore.getState().setResourceBridge(null);
    actions['text content'](layer.id);
    expect(replace).not.toHaveBeenCalled();
    useEditorStore.getState().setResourceBridge(bridge);
    useEditorStore.getState().undo();
    useEditorStore.getState().redo();
    expect(replace.mock.calls.map(call => call[0].text?.content)).toEqual(['Hello PSD', 'New']);
  });

  it('stages edited pixels safely on a bridge with only checked installation', () => {
    const { source, layer, sources, bridge, dispose } = setup();
    const install = vi.fn<NonNullable<LayerResourceBridge['installLayerPixelsChecked']>>((target, _w, _h, pixels) => {
      if (sources.has(target.id)) return false;
      sources.set(target.id, pixels.slice());
      return true;
    });
    useEditorStore.getState().setResourceBridge({ ...bridge, replaceLayerPixelsChecked: undefined, installLayerPixelsChecked: install });
    actions['text content'](layer.id);
    const edited = sources.get(layer.id)!.slice();
    expect(install).toHaveBeenCalledOnce();
    expect(install.mock.calls[0]![0].id).not.toBe(layer.id);
    expect(dispose).toHaveBeenCalledOnce();
    useEditorStore.getState().undo();
    expect(sources.get(layer.id)).toEqual(source);
    useEditorStore.getState().redo();
    expect(sources.get(layer.id)).toEqual(edited);
    expect(install).toHaveBeenCalledTimes(2);
    expect(dispose).toHaveBeenCalledTimes(2);
  });

  it('preserves native low-alpha source values without an 8-bit readback', () => {
    const { layer, bridge } = setup();
    const original = new Float32Array([0.0000152587890625, 0.123456, 0.654321, 0.000030517578125, 0.3, 0.2, 0.1, 1]);
    const textures = new Map<string, Float32Array>([[layer.id, original.slice()]]);
    useEditorStore.getState().setResourceBridge({
      ...bridge,
      copyLayerChecked: (from, to) => { const texture = textures.get(from); if (!texture) return false; textures.set(to, texture.slice()); return true; },
      restoreLayerChecked: (from, to) => { const texture = textures.get(from); if (!texture) return false; textures.set(to, texture.slice()); return true; },
      replaceLayerPixelsChecked: (target) => { textures.set(target.id, new Float32Array(8).fill(0.5)); return true; },
    });
    actions['text content'](layer.id);
    useEditorStore.getState().undo();
    expect(textures.get(layer.id)).toEqual(original);
  });

  it('retires a backup only after the command leaves history', () => {
    const { layer, sources, copy, dispose } = setup();
    actions['text content'](layer.id);
    const backupId = copy.mock.calls[0]![1];
    expect(sources.has(backupId)).toBe(true);
    useEditorStore.getState().undo();
    useEditorStore.getState().redo();
    expect(dispose).not.toHaveBeenCalled();
    useEditorStore.getState().clearHistory();
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(dispose).toHaveBeenCalledWith(backupId);
    expect(sources.has(backupId)).toBe(false);
  });

  it('releases a redo backup when a divergent edit replaces it', () => {
    const { layer, sources, copy, dispose } = setup();
    actions['text content'](layer.id);
    const firstBackup = copy.mock.calls[0]![1];
    useEditorStore.getState().undo();
    useEditorStore.getState().setTextContent(layer.id, { content: 'Another edit' });
    expect(dispose).toHaveBeenCalledWith(firstBackup);
    expect(sources.has(firstBackup)).toBe(false);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
    useEditorStore.getState().undo();
    expect(sources.get(layer.id)).toEqual(new Uint8Array([80, 110, 140, 255, 84, 114, 144, 255]));
  });

  it('ignores setTextContent and applyTextStylePreset on a locked text layer', () => {
    const { source, layer, sources, copy, replace } = setup();
    useEditorStore.getState().setLayerLocked(layer.id, true);
    const lockedDocument = useEditorStore.getState().document!;
    const historyBefore = useEditorStore.getState().history;
    vi.clearAllMocks();

    useEditorStore.getState().setTextContent(layer.id, { color: '#112233', bold: false });
    useEditorStore.getState().applyTextStylePreset('text-hero');

    expect(useEditorStore.getState().document).toBe(lockedDocument);
    expect(useEditorStore.getState().history).toBe(historyBefore);
    expect(sources.get(layer.id)).toEqual(source);
    expect(copy).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(renderTextToPixels).not.toHaveBeenCalled();
  });
});
