import { useCallback, type MutableRefObject } from 'react';
import { clampColorRangeFeather, clampColorRangeThreshold, colorRangeReference, colorRangeSampleReferences, type ColorRangeSettings } from '@/lib/color/colorRange';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import type { Selection } from '@/model/Selection';
import { attachSelectionBlockSummary, buildSelectionBlockSummary } from '@/model/selectionBlockSummary';
import { useEditorStore } from '@/state/editorStore';
import type { SelectionSourceCache } from '@/tools/select/selectionSourceCache';
import type { WandSelectWorkerHost } from '@/tools/select/wandSelectWorkerHost';
import { wandSelectionBusyLabel } from '@/ui/canvas/busyOverlayCopy';
import type { WholeLayerRunPorts } from '@/ui/canvas/pixelOps/wholeLayerPixelOpRun';

interface WandSelectionWorkPorts
  extends Pick<WholeLayerRunPorts, 'compositorRef' | 'deferHeavyWorkRef' | 'setBusyLabel' | 'setCancellableBusyWork'> {
  readonly selectionSourceCacheRef: { readonly current: SelectionSourceCache };
  /** Set while the view is torn down, so a host that finishes loading late is dropped. */
  readonly wandWorkerClosedRef: { readonly current: boolean };
  readonly wandWorkerHostRef: MutableRefObject<WandSelectWorkerHost | null>;
}

/** The Magic Wand's worker, its Cancel overlay, and Color Range, which selects on the same worker. */
export function useWandSelectionWork({
  compositorRef, deferHeavyWorkRef, selectionSourceCacheRef, setBusyLabel, setCancellableBusyWork, wandWorkerClosedRef, wandWorkerHostRef,
}: WandSelectionWorkPorts) {
  const resolveWandWorkerHost = useCallback(async (): Promise<WandSelectWorkerHost | null> => {
    const existing = wandWorkerHostRef.current;
    if (existing) {
      return existing;
    }
    try {
      const { createWandSelectWorkerHost } = await import('@/tools/select/wandSelectWorkerFactory');
      const host = createWandSelectWorkerHost();
      if (wandWorkerClosedRef.current) {
        host.dispose();
        return null;
      }
      wandWorkerHostRef.current ??= host;
      if (wandWorkerHostRef.current !== host) {
        host.dispose();
      }
      return wandWorkerHostRef.current;
    } catch {
      return null;
    }
  }, [wandWorkerClosedRef, wandWorkerHostRef]);

  const beginWandBusyOverlay = useCallback((onCancel: () => void, label = wandSelectionBusyLabel): (() => void) => {
    const entry = {
      firstFrame: null as number | null,
      label,
      reject: onCancel,
      resolve: () => { /* settled by caller */ },
      secondFrame: null as number | null,
      settled: false,
      timer: null as number | null,
      dropOnLeaving: () => { onCancel(); finish(); },
    };
    const finish = () => {
      if (entry.settled) {
        return;
      }
      entry.settled = true;
      deferHeavyWorkRef.current.delete(entry);
      const remaining = Array.from(deferHeavyWorkRef.current);
      setBusyLabel(remaining[remaining.length - 1]?.label ?? null);
      setCancellableBusyWork((current) => current?.owner === entry ? null : current);
    };
    deferHeavyWorkRef.current.add(entry);
    setBusyLabel(label);
    setCancellableBusyWork({
      cancel: onCancel,
      label,
      owner: entry,
    });
    return finish;
  }, [deferHeavyWorkRef, setBusyLabel, setCancellableBusyWork]);

  const computeColorRangeSelectionAsync = useCallback(async (
    settings: ColorRangeSettings,
    signal: AbortSignal,
  ): Promise<Selection | null> => {
    const compositor = compositorRef.current;
    const expectedDocument = useEditorStore.getState().document;
    if (!compositor || !expectedDocument || signal.aborted) {
      return null;
    }

    const source = await readPixelOnlyDocumentOutput(
      'editor-composite-readback',
      expectedDocument,
      (target) => selectionSourceCacheRef.current.readCompositeAsync(compositor, target, signal),
    );
    if (!source || signal.aborted || useEditorStore.getState().document !== expectedDocument) {
      return null;
    }

    const host = await resolveWandWorkerHost();
    if (signal.aborted || useEditorStore.getState().document !== expectedDocument) {
      return null;
    }

    if (host) {
      const identity = host.nextIdentity(expectedDocument.id, expectedDocument.revision);
      const outcome = await host.run({
        identity,
        sourceKey: source.sourceKey,
        sourcePixels: source.pixels,
        expectedWidth: expectedDocument.width,
        expectedHeight: expectedDocument.height,
        operation: {
          kind: 'color-range',
          reference: colorRangeReference(settings.color),
          samples: colorRangeSampleReferences(settings.samples),
          antialias: settings.antialias,
          criterion: settings.criterion,
          threshold: clampColorRangeThreshold(settings.threshold),
          featherRadius: clampColorRangeFeather(settings.feather),
          buildBlockSummary: true,
        },
      }, signal);
      if (outcome.kind === 'ok') {
        return useEditorStore.getState().document === expectedDocument ? outcome.selection : null;
      }
      if (outcome.kind === 'cancelled') {
        return null;
      }
    }

    const { colorRangeSelectionFromPixels } = await import('@/ui/dialogs/colorRangeSelection');
    if (signal.aborted || useEditorStore.getState().document !== expectedDocument) return null;
    const fallback = colorRangeSelectionFromPixels(source.pixels, settings);
    attachSelectionBlockSummary(
      fallback,
      buildSelectionBlockSummary(fallback.width, fallback.height, fallback.data, fallback.bounds),
    );
    return useEditorStore.getState().document === expectedDocument && !signal.aborted ? fallback : null;
  }, [compositorRef, resolveWandWorkerHost, selectionSourceCacheRef]);

  return { beginWandBusyOverlay, computeColorRangeSelectionAsync, resolveWandWorkerHost };
}
