// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { createAdjustmentLayer } from '@/model/Layer';
import { createFullSelection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { EXPORT_DELIVERY_COPY } from '@/lib/export/exportDeliveryCopy';
import { QUICK_EXPORT_PRESETS, ofSizes, saveLastExportPreset } from '@/lib/export/quickPresets';
import type { CanvasActions, InteractiveExportRequest } from '@/ui/canvas/CanvasActionsContext';
import { repeatLastExport, runQuickExport } from './quickExport';
import { QUICK_EXPORT_COPY } from './quickExportCopy';

const original = useEditorStore.getState();
afterEach(() => { localStorage.clear(); vi.useRealTimers(); useEditorStore.setState(original, true); });
const actionsFor = (exporter = vi.fn().mockResolvedValue({ status: 'download-requested', fileName: 'Photo.jpg' })) => ({
  exportCompositeWithMetadata: exporter, showToast: vi.fn(),
}) as unknown as CanvasActions;

describe('Quick Export', () => {
  it('shows recovery copy when an export throws an internal error', async () => {
    useEditorStore.getState().setDocument(createBlankDocument(2, 2, 'Photo'));
    saveLastExportPreset(QUICK_EXPORT_PRESETS[1]!);
    const actions = actionsFor(vi.fn().mockRejectedValue(new Error('GPU texture failed at /private/cache')));
    await runQuickExport(actions, vi.fn());
    expect(actions.showToast).toHaveBeenLastCalledWith(QUICK_EXPORT_COPY.failed, 'error', undefined, undefined, expect.objectContaining({ operation: expect.any(String) }));
  });
  it('goes on as PNG in one click when the photo cannot be saved as WebP', async () => {
    useEditorStore.getState().setDocument(createBlankDocument(2, 2, 'Photo'));
    saveLastExportPreset(QUICK_EXPORT_PRESETS.find(({ format }) => format === 'webp')!);
    const exporter = vi.fn().mockResolvedValue({ status: 'not-requested', fileName: 'Photo.webp', reason: EXPORT_DELIVERY_COPY.webpNotLoaded });
    const actions = actionsFor(exporter);
    await runQuickExport(actions, vi.fn());
    const [message, , action] = vi.mocked(actions.showToast).mock.lastCall!;
    expect([message, action?.label]).toEqual([EXPORT_DELIVERY_COPY.webpNotLoaded, QUICK_EXPORT_COPY.saveAs.png]);
    void action!.run();
    expect(exporter.mock.calls.map(([request]) => (request as InteractiveExportRequest).format)).toEqual(['webp', 'png']);
  });
  it('opens settings when no successful export has been saved', async () => {
    const actions = actionsFor(), open = vi.fn();
    await runQuickExport(actions, open);
    expect(open).toHaveBeenCalledOnce();
    expect(actions.exportCompositeWithMetadata).not.toHaveBeenCalled();
  });
  it('shows the preparing toast once if Quick Export is pressed again before 500 ms, and cleans up after direct calls', async () => {
    vi.useFakeTimers();
    useEditorStore.getState().setDocument(createBlankDocument(2, 2, 'Photo'));
    saveLastExportPreset(QUICK_EXPORT_PRESETS[0]!);
    const directActions = actionsFor();
    await repeatLastExport(directActions, vi.fn(), undefined, true);
    let release!: () => void;
    const actions = actionsFor(vi.fn(() => new Promise((resolve) => {
      release = () => resolve({ status: 'download-requested', fileName: 'Photo.jpg' });
    })));
    const first = runQuickExport(actions, vi.fn());
    await runQuickExport(actions, vi.fn());
    expect(actions.showToast).toHaveBeenCalledTimes(1);
    expect(actions.showToast).toHaveBeenCalledWith(QUICK_EXPORT_COPY.preparing, 'info', expect.objectContaining({ label: QUICK_EXPORT_COPY.cancel }), undefined, expect.anything());
    await vi.advanceTimersByTimeAsync(600);
    expect(actions.showToast).toHaveBeenCalledTimes(1);
    expect(directActions.showToast).not.toHaveBeenCalled();
    release();
    await first;
  });
  it('notifies immediately when Quick Export is pressed again while linked sizes are still preparing', async () => {
    const doc = createBlankDocument(2, 2, 'Photo');
    useEditorStore.getState().setDocument(doc);
    saveLastExportPreset({ ...QUICK_EXPORT_PRESETS[0]!, withSizes: true }, undefined, doc.id);
    let releaseSizes!: () => void;
    const prev = ofSizes.exports;
    ofSizes.exports = {
      read: () => null, write: () => undefined,
      sendAll: () => new Promise<boolean>((resolve) => { releaseSizes = () => resolve(true); }),
      Button: () => null,
    };
    try {
      const actions = actionsFor();
      const first = runQuickExport(actions, vi.fn());
      await runQuickExport(actions, vi.fn());
      expect(actions.showToast).toHaveBeenCalledWith(QUICK_EXPORT_COPY.preparing, 'info', undefined, undefined, expect.anything());
      releaseSizes();
      await first;
    } finally { ofSizes.exports = prev; }
  });
  it('repeats the saved format, size, name and privacy choice with no document edit', async () => {
    const document = createBlankDocument(6000, 4000, 'Photo');
    useEditorStore.getState().setDocument(document);
    const before = useEditorStore.getState();
    saveLastExportPreset({ ...QUICK_EXPORT_PRESETS[1]!, fileName: 'Photo-shop.jpg', sourceName: 'Photo', metadataPolicy: 'strip-all' });
    const actions = actionsFor(), open = vi.fn();
    await runQuickExport(actions, open);
    expect(open).not.toHaveBeenCalled();
    expect(actions.exportCompositeWithMetadata).toHaveBeenCalledWith(expect.objectContaining({
      format: 'jpeg', quality: .92, squareSize: 2000, scale: 1 / 3, background: 'white',
      fileName: 'Photo-shop.jpg', metadataPolicy: 'strip-all', signal: expect.any(AbortSignal), reduceToFit: true,
    }));
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().document?.revision).toBe(before.document?.revision);
  });
  it('repeats every file of the last export, each under its own name', async () => {
    useEditorStore.getState().setDocument(createBlankDocument(4000, 3000, 'Photo'));
    const file = { format: 'jpeg', quality: .82, background: 'white' } as const;
    saveLastExportPreset({ ...QUICK_EXPORT_PRESETS[0]!, files: [
      { ...file, suffix: '-web', size: { kind: 'long-edge', pixels: 2000 } },
      { ...file, suffix: '-small', size: { kind: 'scale', value: .25 } },
    ] });
    const exporter = vi.fn().mockResolvedValue({ status: 'download-requested', fileName: 'x' });
    const actions = actionsFor(exporter);
    await runQuickExport(actions, vi.fn());
    expect(exporter.mock.calls.map(([request]) => [request.fileName, request.scale]))
      .toEqual([['Photo-web.jpg', .5], ['Photo-small.jpg', .25]]);
    expect(actions.showToast).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('2 files'), 'success', undefined, undefined, expect.anything());
  });
  it('writes the paper size again, for the pixels of the new photo', async () => {
    useEditorStore.getState().setDocument(createBlankDocument(6000, 4000, 'Photo'));
    saveLastExportPreset({ ...QUICK_EXPORT_PRESETS.find(({ id }) => id === 'print')!, paper: 'photo-4-6' });
    const actions = actionsFor();
    await runQuickExport(actions, vi.fn());
    expect(actions.exportCompositeWithMetadata).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ scale: .3, ppi: 300 }));
  });
  it('treats a legacy remembered long edge as a maximum for a smaller photo', async () => {
    useEditorStore.getState().setDocument(createBlankDocument(320, 320, 'Photo'));
    localStorage.setItem('gimpshop:export-last-used:v1', JSON.stringify({
      ...QUICK_EXPORT_PRESETS[2], scope: 'document', size: { kind: 'long-edge', pixels: 400 },
    }));
    const actions = actionsFor();
    await runQuickExport(actions, vi.fn());
    expect(actions.exportCompositeWithMetadata).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ scale: 1 }));
  });
  it.each([.5, 1.25])('reuses the remembered %s scale on the new photo', async (value) => {
    useEditorStore.getState().setDocument(createBlankDocument(320, 320, 'Photo'));
    expect(saveLastExportPreset({ ...QUICK_EXPORT_PRESETS[2]!, size: { kind: 'scale', value } })).toBe(true);
    const actions = actionsFor();
    await runQuickExport(actions, vi.fn());
    expect(actions.exportCompositeWithMetadata).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ scale: value }));
  });
  it('ignores legacy Last used metadata even when the current photo has the same name', async () => {
    useEditorStore.getState().setDocument(createBlankDocument(2, 2, 'Photo'));
    localStorage.setItem('gimpshop:export-last-used:v1', JSON.stringify({
      ...QUICK_EXPORT_PRESETS[2], sourceName: 'Photo', metadataPolicy: 'keep',
      metadata: { author: 'Previous author' },
    }));
    const actions = actionsFor();
    await runQuickExport(actions, vi.fn());
    expect(actions.exportCompositeWithMetadata).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      format: 'jpeg', metadataPolicy: 'keep', metadata: undefined,
    }));
  });
  it('repeats authored metadata only for the same installation of the exporting document', async () => {
    useEditorStore.getState().setDocument(createBlankDocument(2, 2, 'Photo'));
    const { document, documentReplacementEpoch } = useEditorStore.getState();
    const values = { author: 'Current author' };
    saveLastExportPreset({ ...QUICK_EXPORT_PRESETS[2]!, metadataPolicy: 'keep' }, {
      documentId: document!.id, replacementEpoch: documentReplacementEpoch, values,
    });
    const actions = actionsFor();

    await runQuickExport(actions, vi.fn());
    expect(actions.exportCompositeWithMetadata).toHaveBeenLastCalledWith(expect.objectContaining({ metadata: values }));

    useEditorStore.getState().setDocument({ ...document! });
    await runQuickExport(actions, vi.fn());
    expect(actions.exportCompositeWithMetadata).toHaveBeenLastCalledWith(expect.objectContaining({ metadata: undefined }));
    expect(actions.exportCompositeWithMetadata).toHaveBeenCalledTimes(2);
  });
  it('offers Cancel after 500 ms and forwards it to the running encoder', async () => {
    vi.useFakeTimers();
    useEditorStore.getState().setDocument(createBlankDocument(2, 2, 'Photo'));
    saveLastExportPreset(QUICK_EXPORT_PRESETS[2]!);
    let finish!: () => void;
    const exporter = vi.fn((request: InteractiveExportRequest) => new Promise(resolve => {
      finish = () => resolve({ status: 'not-requested', reason: 'Export canceled.' });
      request.signal?.addEventListener('abort', finish);
    }));
    const actions = actionsFor(exporter);
    const running = runQuickExport(actions, vi.fn());
    await vi.advanceTimersByTimeAsync(499);
    expect(actions.showToast).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    const call = vi.mocked(actions.showToast).mock.calls[0]!;
    expect(call[0]).toBe(QUICK_EXPORT_COPY.preparing);
    expect(call[2]?.label).toBe(QUICK_EXPORT_COPY.cancel);
    call[2]!.run();
    await running;
    expect(exporter.mock.calls[0]![0].signal?.aborted).toBe(true);
    expect(actions.showToast).toHaveBeenLastCalledWith(QUICK_EXPORT_COPY.canceled, 'error', undefined, undefined, expect.objectContaining({ operation: expect.any(String) }));
  });
  it('opens settings instead of erroring when remembered scope is selection and no selection exists', async () => {
    useEditorStore.getState().setDocument(createBlankDocument(40, 30, 'Photo'));
    saveLastExportPreset({ ...QUICK_EXPORT_PRESETS[2]!, scope: 'selection' });
    const actions = actionsFor(), open = vi.fn();
    await runQuickExport(actions, open);
    expect(open).toHaveBeenCalledOnce();
    expect(actions.exportCompositeWithMetadata).not.toHaveBeenCalled();
    expect(actions.showToast).not.toHaveBeenCalled();
  });
  it('exports normally when remembered scope is selection and a selection exists', async () => {
    const doc = createBlankDocument(40, 30, 'Photo');
    doc.selection = createFullSelection(40, 30);
    useEditorStore.getState().setDocument(doc);
    saveLastExportPreset({ ...QUICK_EXPORT_PRESETS[2]!, scope: 'selection' });
    const actions = actionsFor(), open = vi.fn();
    await runQuickExport(actions, open);
    expect(open).not.toHaveBeenCalled();
    expect(actions.exportCompositeWithMetadata).toHaveBeenCalledWith(expect.objectContaining({ scope: 'selection' }));
  });
  it('opens settings instead of erroring when remembered scope is active-layer and active layer is missing or an adjustment', async () => {
    const missingLayerDoc = createBlankDocument(40, 30, 'Photo');
    missingLayerDoc.layers = [];
    missingLayerDoc.activeLayerId = null;
    useEditorStore.getState().setDocument(missingLayerDoc);
    saveLastExportPreset({ ...QUICK_EXPORT_PRESETS[2]!, scope: 'active-layer' });
    const actions = actionsFor(), open = vi.fn();
    await runQuickExport(actions, open);
    expect(open).toHaveBeenCalledTimes(1);
    expect(actions.exportCompositeWithMetadata).not.toHaveBeenCalled();
    expect(actions.showToast).not.toHaveBeenCalled();

    const adjustment = createAdjustmentLayer({ name: 'Levels', width: 40, height: 30, effects: [] });
    const adjustmentDoc = createBlankDocument(40, 30, 'Photo');
    adjustmentDoc.layers = [...adjustmentDoc.layers, adjustment];
    adjustmentDoc.activeLayerId = adjustment.id;
    useEditorStore.getState().setDocument(adjustmentDoc);
    await runQuickExport(actions, open);
    expect(open).toHaveBeenCalledTimes(2);
    expect(actions.exportCompositeWithMetadata).not.toHaveBeenCalled();
    expect(actions.showToast).not.toHaveBeenCalled();
  });
});
