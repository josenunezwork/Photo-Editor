import { loadLastExportMetadata, loadLastExportPreset, quickExportScale } from '@/lib/export/quickPresets';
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
  active = true;
  const controller = new AbortController();
  const timer = window.setTimeout(() => actions.showToast(QUICK_EXPORT_COPY.preparing, 'info', {
    label: QUICK_EXPORT_COPY.cancel, run: () => controller.abort(),
  }), 500);
  try {
    const result = await actions.exportCompositeWithMetadata({
      fileName: preset.sourceName === document.name ? preset.fileName : undefined,
      maxBytes: preset.maxBytes, format: preset.format, quality: preset.quality, background: preset.background,
      metadataPolicy: preset.metadataPolicy,
      metadata: loadLastExportMetadata({ documentId: document.id, replacementEpoch: documentReplacementEpoch }),
      scope: preset.scope, bitDepth: preset.bitDepth,
      scale: preset.scopedScale ?? quickExportScale(preset, document.width, document.height),
      ...(preset.size.kind === 'square' ? { squareSize: preset.size.pixels } : {}),
      reduceToFit: true,
      signal: controller.signal,
      sourceExpectation: { document: new WeakRef(document), replacementEpoch: documentReplacementEpoch, retired: false },
    });
    if (result.status !== 'download-requested') {
      const message = controller.signal.aborted ? QUICK_EXPORT_COPY.canceled : result.reason ?? QUICK_EXPORT_COPY.failed;
      if (!controller.signal.aborted && result.storageFull) {
        actions.showToast(message, 'error', { label: OPEN_PROJECTS_FOR_STORAGE, run: openProjectsForStorage });
      } else actions.showToast(message, 'error');
    }
  } catch { actions.showToast(controller.signal.aborted ? QUICK_EXPORT_COPY.canceled : QUICK_EXPORT_COPY.failed, controller.signal.aborted ? 'info' : 'error');
  } finally { window.clearTimeout(timer); active = false; }
}
