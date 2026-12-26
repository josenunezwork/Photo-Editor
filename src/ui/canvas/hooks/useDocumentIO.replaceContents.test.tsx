// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNewAdjustmentNode } from '@/engine/ops/registry';
import { createBlankDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { createHistoryState } from '@/state/history';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentIO } from './useDocumentIO';
import { clearDiagnostics, getDiagnostics } from '@/lib/platform/errorLog';
import { smartObjectPreviewCopy } from './smartObjectPreviewCopy';
import { REPLACE_CONTENTS_COPY } from './replaceContentsCopy';
import { openImageFile, probePlacedImageSourceSize } from '@/lib/image/open';
import * as admission from '@/lib/document/documentByteAdmission';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import { replacementMemoryReservation } from './replaceContentsMemory';

vi.mock('@/lib/image/open', async (original) => ({
  ...await original<typeof import('@/lib/image/open')>(),
  probePlacedImageSourceSize: vi.fn(async () => ({ width: 2, height: 2 })),
  openImageFile: vi.fn(async () => ({ bitmap: { width: 2, height: 2 }, pixels: { width: 2, height: 2, data: new Uint8Array(16).fill(9) } })),
}));
vi.mock('@/lib/image/sourceProvenance', async (original) => ({
  ...await original<typeof import('@/lib/image/sourceProvenance')>(),
  createRasterSourceProvenance: vi.fn(async () => undefined),
}));

let replayQuarantined = false;

afterEach(() => {
  if (replayQuarantined) return;
  useEditorStore.setState({ resourceBridge: null });
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ history: createHistoryState() });
});

function setup(withOriginal = false) {
  const back = createRasterLayer({ name: 'Background', width: 8, height: 8 });
  const group = createGroupLayer({ name: 'Mockup', width: 8, height: 8 });
  const target = createRasterLayer({ name: 'Product', width: 4, height: 4, offset: { x: 3, y: 2 }, rotation: 12, parentId: group.id });
  if (withOriginal) target.smartObject = { version: 1, name: 'Original', originalSourceId: 'embedded-source' };
  const clip = createRasterLayer({ name: 'Clipped lighting', width: 4, height: 4, clipToBelow: true, parentId: group.id });
  const foreground = createRasterLayer({ name: 'Foreground', width: 8, height: 8 });
  const before = { ...createBlankDocument(8, 8, 'Scene'), layers: [foreground, group, clip, target, back], activeLayerId: target.id, ...(withOriginal ? { originalEmbeddedSources: { 'embedded-source': new Blob([new Uint8Array([1, 2, 3])]) } } : {}) };
  useEditorStore.getState().setDocument(before);
  const bridge = { disposeBackup: vi.fn() };
  useEditorStore.setState({ resourceBridge: bridge as never });
  const raw = (width: number, height: number, value: number) => ({ version: 1 as const, role: 'resource-color' as const,
    width, height, origin: 'webgl-lower-left' as const, storage: 'rgba8' as const, data: new Uint8Array(width * height * 4).fill(value) });
  const original = { id: target.id, source: raw(4, 4, 71), mask: null };
  const resources = new Map([[target.id, original]]);
  const compositor = {
    caps: { maxTextureSize: 4096 },
    captureLayerResourceWitness: () => ({}),
    readLayerSampleSrgb: () => null,
    layerResourceWitnessMatches: () => resources.get(target.id) === original,
    layerResourceAbsent: (id: string) => !resources.has(id),
    installLayerPixelsChecked: (layer: typeof target, width: number, height: number, pixels: Uint8Array) => {
      resources.set(layer.id, { id: layer.id, source: { ...raw(width, height, 0), data: pixels.slice() }, mask: null });
      return true;
    },
    copyLayerForUndo: (id: string, to: string) => { resources.set(to, resources.get(id)!); },
    returnLayerFromBackup: (held: string, id: string) => { resources.set(id, resources.get(held)!); resources.delete(held); },
    captureLayerHistoryResourceProof: (id: string) => { const shown = resources.get(id); return () => resources.get(id) === shown; },
    disposeBackupResource: (id: string) => { resources.delete(id); },
  };
  const showToast = vi.fn();
  const { result } = renderHook(() => useDocumentIO({
    compositorRef: { current: compositor }, isPhotoshop: () => false, isOpenable: () => true, showToast,
  } as never));
  return { back, group, target, clip, foreground, before, bridge, original, resources, compositor, result, showToast };
}

describe('Replace Contents on a layered scene', () => {
  it('changes only the selected source and keeps the scene through undo and redo', async () => {
    const { target, group, clip, foreground, back, before, original, resources, result } = setup();
    await result.current.replaceLayerContents(new File(['image'], 'new.png', { type: 'image/png' }));
    const after = useEditorStore.getState().document!;
    expect(after.revision).toBe(before.revision + 1);
    expect(after.layers.map(layer => layer.id)).toEqual(before.layers.map(layer => layer.id));
    expect(after.layers[0]).toBe(foreground);
    expect(after.layers[1]).toBe(group);
    expect(after.layers[2]).toBe(clip);
    expect(after.layers[4]).toBe(back);
    expect(after.layers[3]).toMatchObject({ id: target.id, offset: target.offset, rotation: target.rotation, sourceSize: { w: 2, h: 2 } });
    expect(resources.get(target.id)?.source.data).toEqual(new Uint8Array(16).fill(9));
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(before);
    expect(resources.get(target.id)?.source.data).toEqual(original.source.data);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document?.layers.map(layer => layer.id)).toEqual(before.layers.map(layer => layer.id));
    expect(resources.get(target.id)?.source.data).toEqual(new Uint8Array(16).fill(9));
  });

  it('takes off a step fitted to the old picture, says so, and Undo brings it back', async () => {
    const { target, result, showToast } = setup();
    target.effects = [createNewAdjustmentNode('sepia'), createNewAdjustmentNode('smooth-skin')];
    const types = () => useEditorStore.getState().document!.layers[3]!.effects.map(({ type }) => type);
    await result.current.replaceLayerContents(new File(['image'], 'new.png', { type: 'image/png' }));
    expect(types()).toEqual(['sepia']);
    expect(showToast.mock.lastCall![0]).toContain('Smooth Skin was fitted to the old photo');
    useEditorStore.getState().undo();
    expect(types()).toEqual(['sepia', 'smooth-skin']);
  });

  it('lets three 24 megapixel photos follow one another in an A4 poster at 300 dpi', () => {
    const poster = 2480 * 3508 * 8, photo = { w: 6000, h: 4000, mask: false }, layer = 6000 * 4000 * 8;
    let history = 0;
    for (const before of [{ w: 2496, h: 1664, mask: false }, photo, photo]) {
      const { initial, replay, retained } = replacementMemoryReservation(before, photo, { width: 6000, height: 4000 });
      expect(poster + layer + history + retained + initial).toBeLessThan(admission.DOCUMENT_BYTE_ADMISSION_CEILING_BYTES);
      history += retained;
      expect(poster + layer + history + replay).toBeLessThan(admission.DOCUMENT_BYTE_ADMISSION_CEILING_BYTES);
    }
  });

  it('uses the bounded reservation for same-size unmasked replacement and replay', async () => {
    const { result } = setup();
    vi.mocked(probePlacedImageSourceSize).mockImplementationOnce(async file => ({ file, width: 4, height: 4, source: { width: 4, height: 4 } }));
    vi.mocked(openImageFile).mockImplementationOnce(async () => ({ bitmap: { width: 4, height: 4 }, pixels: { width: 4, height: 4, data: new Uint8Array(64).fill(9) } }) as never);
    const check = vi.spyOn(admission, 'admitPredictedDocumentByteGrowth');
    const file = new File(['image'], 'new.png', { type: 'image/png' });
    try {
      await result.current.replaceLayerContents(file);
      const size = { w: 4, h: 4, mask: false };
      const reservation = replacementMemoryReservation(size, size, { width: 4, height: 4 });
      expect(check.mock.calls[0]![0].additionalCommandHistoryBytes).toBe(reservation.retained);
      expect(check.mock.calls[0]![0].predictedAfterRetainedBytes - estimateDocumentRetainedBytes(useEditorStore.getState().document!)).toBe(reservation.initial);
      check.mockClear(); const current = useEditorStore.getState().document!;
      useEditorStore.getState().undo();
      expect(check.mock.calls[0]![0].predictedAfterRetainedBytes - estimateDocumentRetainedBytes(current)).toBe(reservation.replay);
    } finally { check.mockRestore(); }
  });

  it.each(['masked', 'rescaled', 'different-size'] as const)('reserves what a %s input holds', async mode => {
    const { result, target, before } = setup();
    if (mode === 'masked') target.hasMask = true;
    const width = mode === 'different-size' ? 3 : 4, height = 4;
    vi.mocked(probePlacedImageSourceSize).mockImplementationOnce(async file => ({ file, width, height, source: { width: mode === 'rescaled' ? 8 : width, height } }));
    const reject = vi.spyOn(admission, 'admitPredictedDocumentByteGrowth').mockReturnValueOnce({
      admitted: false, refusal: { code: 'document-bytes-over-ceiling', message: 'capacity refused', predictedBytes: 2_000_000_000, ceilingBytes: 1_073_741_824 },
    });
    const file = new File(['image'], 'new.png', { type: 'image/png' });
    try {
      await expect(result.current.replaceLayerContents(file)).rejects.toThrow('capacity refused');
      const after = { ...before, layers: before.layers.map(layer => layer === target ? { ...target, sourceProvenance: undefined, sourceSize: { w: width, h: height } } : layer) };
      const mask = mode === 'masked';
      const expected = replacementMemoryReservation({ w: 4, h: 4, mask }, { w: width, h: height, mask }, { width: mode === 'rescaled' ? 8 : width, height });
      expect(reject.mock.calls[0]![0].predictedAfterRetainedBytes - estimateDocumentRetainedBytes(after)).toBe(expected.initial);
    } finally { reject.mockRestore(); }
  });

  it('refuses an over-cap reservation before image decode or native capture', async () => {
    const { compositor, result, resources, target, original } = setup();
    const reject = vi.spyOn(admission, 'admitPredictedDocumentByteGrowth').mockReturnValueOnce({
      admitted: false, refusal: { code: 'document-bytes-over-ceiling', message: 'capacity refused', predictedBytes: 2_000_000_000, ceilingBytes: 1_073_741_824 },
    });
    const capture = vi.spyOn(compositor, 'copyLayerForUndo');
    const decode = vi.mocked(openImageFile); decode.mockClear();
    try {
      await expect(result.current.replaceLayerContents(new File(['image'], 'new.png', { type: 'image/png' }))).rejects.toThrow('capacity refused');
      expect(decode).not.toHaveBeenCalled(); expect(capture).not.toHaveBeenCalled(); expect(resources.get(target.id)).toBe(original);
    } finally { reject.mockRestore(); capture.mockRestore(); }
  });

  it.each(['replaced', 'owner changed', 'too large'] as const)('lets go of the pixels its size check kept: %s', async ending => {
    const { result } = setup();
    const release = vi.fn();
    vi.mocked(probePlacedImageSourceSize).mockImplementationOnce(async file => {
      if (ending === 'owner changed') useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Other'));
      const side = ending === 'too large' ? 100_000 : 2;
      return { file, width: side, height: side, source: { width: side, height: side }, kept: { take: () => null, release } };
    });
    const work = result.current.replaceLayerContents(new File(['image'], 'new.heic', { type: 'image/heic' }));
    if (ending === 'replaced') await work;
    else await expect(work).rejects.toThrow();
    expect(release).toHaveBeenCalledOnce();
  });

  it('rejects a stale document after the image probe without allocating a stage', async () => {
    const { before, original, resources, result } = setup();
    let release!: (value: never) => void;
    vi.mocked(probePlacedImageSourceSize).mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const work = result.current.replaceLayerContents(new File(['image'], 'new.png', { type: 'image/png' }));
    await waitFor(() => expect(typeof release).toBe('function'));
    const replacement = createBlankDocument(8, 8, 'Other');
    useEditorStore.getState().setDocument(replacement);
    release({ width: 2, height: 2 } as never);
    await expect(work).rejects.toThrow('changed');
    expect(useEditorStore.getState().document).toBe(replacement);
    expect(resources.get(before.activeLayerId!)).toBe(original);
    expect(resources.size).toBe(1);
  });

  it('reports unchanged original bytes only after successful publication', async () => {
    const { before, target, result, showToast } = setup(true);
    await result.current.replaceLayerContents(new File(['image'], 'new.png', { type: 'image/png' }));
    const after = useEditorStore.getState().document!;
    expect(after.layers.map(layer => layer.id)).toEqual(before.layers.map(layer => layer.id));
    expect(after.originalEmbeddedSources['embedded-source']).toBe(before.originalEmbeddedSources['embedded-source']);
    expect(after.layers.find(layer => layer.id === target.id)?.smartObject?.originalSourceId).toBe('embedded-source');
    expect(showToast).toHaveBeenCalledWith(smartObjectPreviewCopy.replacedOriginal, 'success', expect.objectContaining({ label: 'Undo' }), undefined,
      expect.objectContaining({ undoCommand: expect.any(WeakRef) }));
  });

  it('does not announce original-source success when publication fails', async () => {
    const { result, showToast } = setup(true);
    const publication = vi.spyOn(useEditorStore.getState(), 'commitCompletedDocumentResourceCommand')
      .mockImplementationOnce(() => { throw new Error('publication refused'); });
    try {
      await expect(result.current.replaceLayerContents(new File(['image'], 'new.png', { type: 'image/png' }))).rejects.toThrow('publication refused');
      expect(showToast.mock.calls.some(([message, tone]) => message === smartObjectPreviewCopy.replacedOriginal && tone === 'success')).toBe(false);
    } finally { publication.mockRestore(); }
  });

  it('tells the person when a picked file could not replace the contents', async () => {
    const { result, showToast } = setup();
    const file = new File(['image'], 'new.png', { type: 'image/png' });
    const publish = vi.spyOn(useEditorStore.getState(), 'commitCompletedDocumentResourceCommand').mockImplementationOnce(() => { throw new Error('publication refused'); });
    clearDiagnostics();
    try { await result.current.openPickedFiles([file], 'replace-contents'); } finally { publish.mockRestore(); }
    expect(getDiagnostics()).toContainEqual(expect.objectContaining({ kind: 'error', errorFamily: 'Error' }));
    expect(showToast).toHaveBeenCalledExactlyOnceWith(REPLACE_CONTENTS_COPY.failed('new.png'), 'error');
  });

  it('shows a refusal in its own words when the picked layer cannot take new contents', async () => {
    const { result, showToast, target } = setup();
    target.locked = true;
    await result.current.openPickedFiles([new File(['image'], 'new.png', { type: 'image/png' })], 'replace-contents');
    expect(showToast).toHaveBeenCalledExactlyOnceWith('"Product" is locked. Unlock it, then try again.', 'error');
  });

  it('retains the existing success notice for ordinary raster layers', async () => {
    const { result, target, showToast } = setup();
    await result.current.replaceLayerContents(new File(['image'], 'new.png', { type: 'image/png' }));
    expect(showToast).toHaveBeenCalledWith(REPLACE_CONTENTS_COPY.success(target.name), 'success', expect.objectContaining({ label: 'Undo' }), undefined,
      expect.objectContaining({ undoCommand: expect.any(WeakRef) }));
  });

  it('restores the exact source if publication fails with the original owner intact', async () => {
    const { before, target, original, resources, result } = setup();
    const publication = vi.spyOn(useEditorStore.getState(), 'commitCompletedDocumentResourceCommand')
      .mockImplementationOnce(() => { throw new Error('publication refused'); });
    try {
      await expect(result.current.replaceLayerContents(new File(['image'], 'new.png', { type: 'image/png' })))
        .rejects.toThrow('publication refused');
      expect(useEditorStore.getState().document).toBe(before);
      expect(resources.get(target.id)).toBe(original);
      expect(resources.size).toBe(1);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    } finally { publication.mockRestore(); }
  });


  it('keeps history and pixels in sync when an undo restore fails and is retried', async () => {
    const { target, original, resources, compositor, result } = setup();
    await result.current.replaceLayerContents(new File(['image'], 'new.png', { type: 'image/png' }));
    const restore = vi.spyOn(compositor, 'returnLayerFromBackup');
    restore.mockImplementationOnce(() => { throw new Error('restore failed'); });
    expect(() => useEditorStore.getState().undo()).toThrow('restore failed');
    expect(resources.get(target.id)?.source.data).toEqual(new Uint8Array(16).fill(9));
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(resources.get(target.id)?.source.data).toEqual(original.source.data);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(1);
  });

  it('does not overwrite another owner after a live restore changes ownership', async () => {
    const { target, resources, compositor, result } = setup();
    const foreignHistory = createHistoryState();
    const restore = vi.spyOn(compositor, 'returnLayerFromBackup');
    restore.mockImplementationOnce((held, id) => {
      resources.set(id, resources.get(held)!); resources.delete(held);
      useEditorStore.setState({ history: foreignHistory });
    });
    await expect(result.current.replaceLayerContents(new File(['image'], 'new.png', { type: 'image/png' })))
      .rejects.toThrow('changed');
    expect(useEditorStore.getState().history).toBe(foreignHistory);
    expect(resources.get(target.id)?.source.data).toEqual(new Uint8Array(16).fill(9));
    expect(restore).toHaveBeenCalledTimes(1);
  });


  it('retains the before state when redo fails and permits a clean retry', async () => {
    const { target, original, resources, compositor, result } = setup();
    await result.current.replaceLayerContents(new File(['image'], 'new.png', { type: 'image/png' }));
    useEditorStore.getState().undo();
    const restore = vi.spyOn(compositor, 'returnLayerFromBackup');
    restore.mockImplementationOnce(() => { throw new Error('redo failed'); });
    expect(() => useEditorStore.getState().redo()).toThrow('redo failed');
    expect(resources.get(target.id)?.source.data).toEqual(original.source.data);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(1);
    useEditorStore.getState().redo();
    expect(resources.get(target.id)?.source.data).toEqual(new Uint8Array(16).fill(9));
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it('keeps the undo cursor synchronized after a post-publication subscriber throws', async () => {
    const { before, target, original, resources, result } = setup();
    await result.current.replaceLayerContents(new File(['image'], 'new.png', { type: 'image/png' }));
    let shouldThrow = true;
    const stop = useEditorStore.subscribe((state) => {
      if (shouldThrow && state.document === before) {
        shouldThrow = false;
        throw new Error('subscriber failed');
      }
    });
    try {
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document).toBe(before);
      expect(resources.get(target.id)?.source.data).toEqual(original.source.data);
      expect(useEditorStore.getState().history.redoStack).toHaveLength(1);
    } finally { stop(); }
  });


  it('admits enough replay memory for native restoration and both verification readbacks', async () => {
    const { result } = setup();
    await result.current.replaceLayerContents(new File(['image'], 'new.png', { type: 'image/png' }));
    const check = vi.spyOn(admission, 'admitPredictedDocumentByteGrowth');
    try {
      const beforeUndo = useEditorStore.getState().document!;
      useEditorStore.getState().undo();
      const request = check.mock.calls[0]![0];
      const unmaskedWorstTargetBytes = 56 * 4 * 4;
      expect(request.predictedAfterRetainedBytes - estimateDocumentRetainedBytes(beforeUndo))
        .toBeGreaterThanOrEqual(unmaskedWorstTargetBytes);
    } finally { check.mockRestore(); }
  });

  it('leaves the photo, its pixels and History alone when Undo or Redo would pass the memory limit, and says so', async () => {
    const { target, original, resources, result } = setup();
    await result.current.replaceLayerContents(new File(['image'], 'new.png', { type: 'image/png' }));
    const store = () => useEditorStore.getState();
    const refusal = { code: 'document-bytes-over-ceiling', message: '', predictedBytes: 2, ceilingBytes: 1 } as const;
    const pressAtLimit = (step: 'undo' | 'redo') => {
      const { document, history } = store();
      const pixels = resources.get(target.id);
      const limit = vi.spyOn(admission, 'admitPredictedDocumentByteGrowth').mockReturnValue({ admitted: false, refusal });
      try { store()[step]('press'); } finally { limit.mockRestore(); }
      expect(store()).toMatchObject({ document, history, automationIsolationQuarantine: null });
      expect(resources.get(target.id)).toBe(pixels);
      expect(store().documentByteAdmissionWarning?.message).toContain('still in History');
    };
    pressAtLimit('undo');
    store().undo('press');
    expect(resources.get(target.id)?.source.data).toEqual(original.source.data);
    pressAtLimit('redo');
    store().redo('press');
    expect(resources.get(target.id)?.source.data).toEqual(new Uint8Array(16).fill(9));
  });

  it('does not compensate through a foreign bridge after undo loses its owner', async () => {
    const { compositor, resources, target, result } = setup();
    await result.current.replaceLayerContents(new File(['image'], 'new.png', { type: 'image/png' }));
    const foreignBridge = { disposeBackup: vi.fn() };
    const restore = vi.spyOn(compositor, 'returnLayerFromBackup');
    restore.mockImplementationOnce(() => {
      useEditorStore.setState({ resourceBridge: foreignBridge as never });
      throw new Error('undo lost owner');
    });
    replayQuarantined = true;
    expect(() => useEditorStore.getState().undo()).toThrow();
    expect(useEditorStore.getState().resourceBridge).toBe(foreignBridge);
    expect(restore).toHaveBeenCalledTimes(1);
    expect(resources.get(target.id)?.source.data).toEqual(new Uint8Array(16).fill(9));
  });

});
