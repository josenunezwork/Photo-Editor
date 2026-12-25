import { exportedNames, freeExportName } from '@/lib/export/exportedNames';
import { canonicalExportFileName } from '@/lib/export/exportFormats';
import { exportOperation, exportReplaceKey } from '@/lib/export/exportOperation';
import { exportOutputDimensions } from '@/lib/export/exportOptions';
import { loadLastExportMetadata, loadLastExportPreset, quickExportScale } from '@/lib/export/quickPresets';
import { operationNotificationPolicy } from '@/lib/platform/notifications';
import { OPEN_PROJECTS_FOR_STORAGE } from '@/lib/platform/storageFullCopy';
import { openProjectsForStorage } from '@/lib/shell/projectHub';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { QUICK_EXPORT_COPY } from './quickExportCopy';

let active = false;
/** The shortcut reuses local settings; every invocation still starts with the person's own gesture. */
export async function runQuickExport(actions: CanvasActions, openSettings: () => void): Promise<void> {
  if (active) return;
  const preset = loadLastExportPreset();
  if (!preset) { openSettings(); return; }
  const { document, documentReplacementEpoch } = useEditorStore.getState();
  if (!document) return;
  if (preset.scope === 'selection' && !document.selection?.bounds) { openSettings(); return; }
  if (preset.scope === 'active-layer') {
    const layer = activeLayerOf(document);
    if (!layer || layer.type === 'adjustment') { openSettings(); return; }
  }
  const askedName = preset.sourceName === document.name ? preset.fileName : undefined;
  const scale = preset.scopedScale ?? quickExportScale(preset, document.width, document.height);
  const size = preset.size.kind === 'square' ? { width: preset.size.pixels, height: preset.size.pixels }
    : exportOutputDimensions(document.width, document.height, { scale });
  // A selection's or a layer's size is known only once it is read; its second file gets a number.
  const named = (preset.scope ?? 'document') === 'document' ? size : { width: 0, height: 0 };
  const wanted = canonicalExportFileName(askedName ?? document.name, preset.format);
  const free = freeExportName(wanted, (name) => [{ fileName: name, ...named }], exportedNames());
  const fileName = free === wanted ? askedName : free;
  const replaceKey = exportReplaceKey(document.id);
  const failed = { ...operationNotificationPolicy(document.id, 'error', exportOperation(document.id, { ...preset, fileName })), replaceKey };
  active = true;
  const controller = new AbortController();
  const timer = window.setTimeout(() => actions.showToast(QUICK_EXPORT_COPY.preparing, 'info', {
    label: QUICK_EXPORT_COPY.cancel, run: () => controller.abort(),
  }, undefined, { ...operationNotificationPolicy(document.id, 'info'), replaceKey }), 500);
  try {
    const result = await actions.exportCompositeWithMetadata({
      fileName,
      maxBytes: preset.maxBytes, format: preset.format, quality: preset.quality, background: preset.background,
      metadataPolicy: preset.metadataPolicy,
      metadata: loadLastExportMetadata({ documentId: document.id, replacementEpoch: documentReplacementEpoch }),
      scope: preset.scope, bitDepth: preset.bitDepth,
      scale,
      ...(preset.size.kind === 'square' ? { squareSize: preset.size.pixels } : {}),
      reduceToFit: true,
      signal: controller.signal,
      sourceExpectation: { document: new WeakRef(document), replacementEpoch: documentReplacementEpoch, retired: false },
    });
    if (result.status !== 'download-requested') {
      const message = controller.signal.aborted ? QUICK_EXPORT_COPY.canceled : result.reason ?? QUICK_EXPORT_COPY.failed;
      const room = !controller.signal.aborted && result.storageFull ? { label: OPEN_PROJECTS_FOR_STORAGE, run: openProjectsForStorage }
        // Over the largest file size: Export opens with the same settings and finds the quality that fits this photo.
        : !controller.signal.aborted && preset.maxBytes !== undefined ? { label: QUICK_EXPORT_COPY.openSettings, run: openSettings } : undefined;
      actions.showToast(message, 'error', room, undefined, failed);
    }
  } catch {
    if (controller.signal.aborted) actions.showToast(QUICK_EXPORT_COPY.canceled, 'info', undefined, undefined, { ...operationNotificationPolicy(document.id, 'info'), replaceKey });
    else actions.showToast(QUICK_EXPORT_COPY.failed, 'error', undefined, undefined, failed);
  } finally { window.clearTimeout(timer); active = false; }
}
