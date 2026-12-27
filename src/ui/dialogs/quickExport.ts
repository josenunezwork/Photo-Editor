import { isWebpRefusalText } from '@/lib/export/exportDeliveryCopy';
import { exportedNames, freeExportName } from '@/lib/export/exportedNames';
import { canonicalExportFileName, offeredExportFormat } from '@/lib/export/exportFormats';
import { exportOperation, exportReplaceKey } from '@/lib/export/exportOperation';
import { exportOutputDimensions } from '@/lib/export/exportOptions';
import { loadLastExportMetadata, loadLastExportPreset, ofSizes, quickExportPpi, quickExportScale, type QuickExportPreset } from '@/lib/export/quickPresets';
import type { ExportMetadata } from '@/lib/export/metadata';
import { operationNotificationPolicy } from '@/lib/platform/notifications';
import { OPEN_PROJECTS_FOR_STORAGE } from '@/lib/platform/storageFullCopy';
import { openProjectsForStorage } from '@/lib/shell/projectHub';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { everyLayerHidden, QUICK_EXPORT_COPY } from './quickExportCopy';

type Ports = Pick<CanvasActions, 'exportCompositeWithMetadata' | 'showToast'>;

let active = false;
let announceActive: (() => void) | null = null;
/** The shortcut reuses local settings; every invocation still starts with the person's own gesture. `format`: this once, one file in another format. */
export async function runQuickExport(actions: Ports, openSettings: () => void, format?: 'png' | 'jpeg'): Promise<void> {
  if (active) {
    announceActive?.();
    return;
  }
  active = true;
  try { await repeatLastExport(actions, openSettings, format); } finally { active = false; }
}

export interface RepeatExportOverride {
  readonly preset: QuickExportPreset;
  readonly metadata?: ExportMetadata;
  /** Fit lossy quality per file to `preset.maxBytes` starting from `wantedQuality ?? file.quality`. */
  readonly fitQualityToLimit?: boolean;
}

/** `alone`: only this photo, also where it last went out with its other sizes. */
export async function repeatLastExport(
  actions: Ports,
  openSettings: () => void,
  format?: 'png' | 'jpeg',
  alone = false,
  override?: RepeatExportOverride,
): Promise<void> {
  const { document, documentReplacementEpoch } = useEditorStore.getState();
  const last = override?.preset ?? loadLastExportPreset(document?.id);
  if (!last) { openSettings(); return; }
  const preset = format ? { ...last, format, files: undefined } : last;
  if (!document) return;
  const replaceKey = exportReplaceKey(document.id);
  let onRepeat = () => {
    actions.showToast(QUICK_EXPORT_COPY.preparing, 'info', undefined, undefined, { ...operationNotificationPolicy(document.id, 'info'), replaceKey });
  };
  const notifyActive = () => onRepeat();
  // Register only for the outermost runQuickExport call so direct exportSizes calls never overwrite or leak it.
  if (active && announceActive === null) announceActive = notifyActive;
  try {
    if (last.withSizes && !alone && !format && await ofSizes.exports?.sendAll()) return;
    // Export says it and shows the empty picture; a white file nobody asked for would only be found later.
    if ((preset.scope ?? 'document') === 'document' && everyLayerHidden(document)) { openSettings(); return; }
    if (preset.scope === 'selection' && !document.selection?.bounds) { openSettings(); return; }
    if (preset.scope === 'active-layer') {
      const layer = activeLayerOf(document);
      if (!layer || layer.type === 'adjustment') { openSettings(); return; }
    }
    const sourceExpectation = { document: new WeakRef(document), replacementEpoch: documentReplacementEpoch, retired: false };
    const askedName = preset.sourceName === document.name ? preset.fileName : undefined;
    const wanted = canonicalExportFileName(askedName ?? document.name, preset.format);
    const scaleOf = (value: typeof preset) => value.scopedScale ?? quickExportScale(value, document.width, document.height);
    // Only an export of several files needs the dialog's naming, which loads with the dialog.
    const set = preset.files ? (await import('./lastExportFiles')).planRepeatedExport(preset, scaleOf, Math.max(document.width, document.height), wanted, exportedNames()) : null;
    const size = preset.size.kind === 'square' ? { width: preset.size.pixels, height: preset.size.pixels }
      : exportOutputDimensions(document.width, document.height, { scale: scaleOf(preset) });
    // A selection's or a layer's size is known only once it is read; its second file gets a number.
    const named = (preset.scope ?? 'document') === 'document' ? size : { width: 0, height: 0 };
    const free = freeExportName(wanted, (name) => [{ fileName: name, ...named }], exportedNames());
    const files = set?.files ?? [{ ...preset, scale: scaleOf(preset), fileName: free === wanted ? askedName : free }];
    const total = files.length;

    let sent = 0;
    const operation = exportOperation(document.id, { ...preset, fileName: files[0]!.fileName });
    const policy = (kind: 'error' | 'success') => ({ ...operationNotificationPolicy(document.id, kind, operation), replaceKey });
    const controller = new AbortController();
    let progressShown = false;
    let tried = 0;
    let refused: string | null = null;
    let timer: number | undefined;
    const clearProgressTimer = () => {
      if (timer !== undefined) { window.clearTimeout(timer); timer = undefined; }
    };
    const showProgress = () => {
      clearProgressTimer();
      progressShown = true;
      actions.showToast(set ? set.progress(tried) : QUICK_EXPORT_COPY.preparing, 'info', {
        label: QUICK_EXPORT_COPY.cancel, run: () => controller.abort(),
      }, undefined, { ...operationNotificationPolicy(document.id, 'info'), replaceKey });
    };
    onRepeat = showProgress;
    timer = window.setTimeout(showProgress, 500);
    try {
      for (const file of files) {
        if (progressShown && tried > 0) showProgress();
        const fitToLimit = Boolean(override?.fitQualityToLimit && preset.maxBytes !== undefined);
        const quality = fitToLimit && file.format === preset.format ? (preset.wantedQuality ?? file.quality) : file.quality;
        const result = await actions.exportCompositeWithMetadata({
          fileName: file.fileName,
          maxBytes: preset.maxBytes,
          ...(fitToLimit ? { fitQualityToLimit: true as const } : {}),
          format: file.format, quality, background: file.background,
          metadataPolicy: preset.metadataPolicy,
          metadata: override ? override.metadata : loadLastExportMetadata({ documentId: document.id, replacementEpoch: documentReplacementEpoch }),
          scope: preset.scope, bitDepth: preset.bitDepth,
          scale: file.scale,
          // A layer's or a selection's own size is not known here: it is written at the plain print resolution.
          ppi: (preset.scope ?? 'document') === 'document' ? quickExportPpi({ ...preset, size: file.size }, document.width, document.height, file.scale) : preset.ppi,
          ...(file.size.kind === 'square' ? { squareSize: file.size.pixels } : {}),
          reduceToFit: true,
          signal: controller.signal,
          sourceExpectation,
          // One notice for the set, below.
          ...(set ? { outcomeShown: true as const } : {}),
        });
        if (result.status !== 'download-requested') {
          if (set?.refused(result.reason) && !controller.signal.aborted) {
            // One file over the limit does not keep back the others.
            refused ??= `${result.fileName}: ${result.reason!}`;
            tried += 1;
            continue;
          }
          const reason = controller.signal.aborted ? QUICK_EXPORT_COPY.canceled : result.reason ?? QUICK_EXPORT_COPY.failed;
          const other = offeredExportFormat(document) === 'jpeg' ? 'jpeg' : 'png';
          const room = !controller.signal.aborted && result.storageFull ? { label: OPEN_PROJECTS_FOR_STORAGE, run: openProjectsForStorage }
            : !controller.signal.aborted && !set && isWebpRefusalText(reason) ? { label: QUICK_EXPORT_COPY.saveAs[other], run: () => void runQuickExport(actions, openSettings, other) }
            // Over the largest file size: Export opens with the same settings and finds the quality that fits this photo.
            : !controller.signal.aborted && preset.maxBytes !== undefined ? { label: QUICK_EXPORT_COPY.openSettings, run: openSettings } : undefined;
          actions.showToast(set && sent > 0 ? set.outcome(sent, reason) : reason, 'error', room, undefined, policy('error'));
          return;
        }
        sent += 1;
        tried += 1;
      }
      if (set && refused !== null) actions.showToast(set.outcome(sent, refused), 'error', { label: QUICK_EXPORT_COPY.openSettings, run: openSettings }, undefined, policy('error'));
      else if (set) actions.showToast(set.outcome(total), 'success', undefined, undefined, policy('success'));
    } catch {
      if (controller.signal.aborted) actions.showToast(QUICK_EXPORT_COPY.canceled, 'info', undefined, undefined, { ...operationNotificationPolicy(document.id, 'info'), replaceKey });
      else actions.showToast(QUICK_EXPORT_COPY.failed, 'error', undefined, undefined, policy('error'));
    } finally { clearProgressTimer(); }
  } finally {
    if (announceActive === notifyActive) announceActive = null;
  }
}
