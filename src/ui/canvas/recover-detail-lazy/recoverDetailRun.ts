/**
 * Headless command and Repeat Last Filter entry points for Recover Detail.
 * Both share the exact worker pipeline and atomic History commit with `RecoverDetailDialog`.
 */
import type { PhotoBlur } from '@/lib/photoBlurShape';
import type { ShowNotification } from '@/lib/platform/notifications';
import { setRecoverDetailRepeating } from '@/lib/shell/recoverDetailState';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { activeLayerOf, layerSourceSize } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import { RECOVER_DETAIL_COPY as COPY } from './recoverDetailCopy';
import {
  commitRecoverDetailPixels,
  prepareRecoverDetailTarget,
  readActiveLayerBlur,
  recoverDetailCoverage,
  RecoverDetailEngine,
  type RecoverDetailEngineDeps,
} from './recoverDetailSession';

export type RecoverDetailCommandOutcome =
  | { readonly kind: 'applied'; readonly revisionAfter: number }
  | { readonly kind: 'nothing'; readonly reason: string }
  | { readonly kind: 'refused'; readonly reason: string };

/**
 * Runs Recover Detail headlessly (`editor.filter.recover-detail` with `{ strength }`) on the whole
 * active raster layer: detects the blur, computes full-size pixels, and commits one Undo step.
 */
export async function runRecoverDetailCommand(
  strength: number,
  signal: AbortSignal,
  showToast?: ShowNotification,
  engineDeps?: RecoverDetailEngineDeps,
): Promise<RecoverDetailCommandOutcome> {
  if (strength <= 0) {
    return { kind: 'refused', reason: 'With a strength of 0 there is nothing to keep. Send a higher strength.' };
  }
  const target = await prepareRecoverDetailTarget(signal);
  if (!target.ok) return { kind: 'refused', reason: target.reason };
  const { compositor, document, layer } = target;
  const engine = new RecoverDetailEngine(engineDeps);
  try {
    const found = await readActiveLayerBlur(compositor, document, layer, engine, signal);
    if (!found) return { kind: 'refused', reason: COPY.unread };
    if (found === 'sharp' || found === 'rims') {
      return { kind: 'nothing', reason: COPY.noBlur };
    }
    const sourcePixels = await compositor.readLayerPixelsSrgbAsync(layer, signal);
    if (!sourcePixels || signal.aborted) return { kind: 'refused', reason: COPY.unread };
    const loaded = await engine.loadSource(sourcePixels.data, sourcePixels.width, sourcePixels.height, signal);
    if (!loaded || signal.aborted) return { kind: 'refused', reason: COPY.unread };
    const computed = await engine.compute({
      blur: found.blur,
      baseAmount: found.amount,
      strength,
      coverage: 'whole',
      preserveAlpha: layer.transparencyLocked === true,
      wantPreview: false,
      signal,
    });
    if (!computed || signal.aborted) return { kind: 'refused', reason: COPY.failed };
    const committed = await commitRecoverDetailPixels({
      compositor,
      document,
      layer,
      width: sourcePixels.width,
      height: sourcePixels.height,
      output: computed.output,
      coverage: 'whole',
      blur: found.blur,
      amount: found.amount,
      strength,
      signal,
      showToast,
    });
    if (!committed.ok) return { kind: 'refused', reason: committed.reason };
    return { kind: 'applied', revisionAfter: committed.revisionAfter };
  } finally {
    engine.dispose();
  }
}

/** Single-flight gate so pressing Cmd+F repeatedly never starts concurrent runs racing on the same layer. */
let activeRepeat: AbortController | null = null;

/**
 * Repeats a recorded Recover Detail step using the exact blur it was made with, respecting any
 * active selection on the layer so repeating gives the same result again. Single-flight, shows
 * cancellable progress on the canvas notice bar, and aborts automatically if the document or active
 * layer changes.
 */
export async function repeatRecoverDetail(
  step: Readonly<{ blur: PhotoBlur; amount: number; strength: number }>,
  showToast?: ShowNotification,
  engineDeps?: RecoverDetailEngineDeps,
): Promise<boolean> {
  if (activeRepeat !== null) return false;
  const notify = showToast ?? shopReadyPort()?.notify;
  const stop = new AbortController();
  activeRepeat = stop;
  let cancelledByUser = false;
  let cancelledByChange = false;
  let engine: RecoverDetailEngine | null = null;

  const cancelByUser = () => {
    if (stop.signal.aborted) return;
    cancelledByUser = true;
    engine?.cancelWork();
    stop.abort();
  };

  let trackedDocumentId: string | null = useEditorStore.getState().document?.id ?? null;
  let trackedLayerId: string | null = activeLayerOf(useEditorStore.getState().document)?.id ?? null;
  const unsubscribe = useEditorStore.subscribe((state) => {
    if (stop.signal.aborted) return;
    const liveDocId = state.document?.id ?? null;
    const liveLayerId = activeLayerOf(state.document)?.id ?? null;
    if ((trackedDocumentId !== null && liveDocId !== trackedDocumentId)
      || (trackedLayerId !== null && liveLayerId !== trackedLayerId)) {
      cancelledByChange = true;
      engine?.cancelWork();
      stop.abort();
    }
  });

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.repeat || event.isComposing
      || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    cancelByUser();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', onKeyDown, true);
  }
  setRecoverDetailRepeating({ cancel: cancelByUser });

  try {
    const target = await prepareRecoverDetailTarget(stop.signal);
    if (stop.signal.aborted) {
      if (cancelledByUser) notify?.(COPY.canceled, 'info');
      else if (cancelledByChange) notify?.(COPY.changed, 'info');
      return false;
    }
    if (!target.ok) {
      notify?.(target.reason, 'info');
      return false;
    }
    const { compositor, document, layer } = target;
    trackedDocumentId = document.id;
    trackedLayerId = layer.id;
    const { w: width, h: height } = layerSourceSize(layer);
    const coverage = recoverDetailCoverage(layer, { width, height }, document.selection, 'selection');
    if (coverage === 'none') {
      notify?.('The selection does not overlap the active layer.', 'info');
      return false;
    }
    engine = new RecoverDetailEngine(engineDeps);
    const sourcePixels = await compositor.readLayerPixelsSrgbAsync(layer, stop.signal);
    if (stop.signal.aborted) {
      if (cancelledByUser) notify?.(COPY.canceled, 'info');
      else if (cancelledByChange) notify?.(COPY.changed, 'info');
      return false;
    }
    if (!sourcePixels) {
      notify?.(COPY.unread, 'error');
      return false;
    }
    const loaded = await engine.loadSource(sourcePixels.data, sourcePixels.width, sourcePixels.height, stop.signal);
    if (stop.signal.aborted) {
      if (cancelledByUser) notify?.(COPY.canceled, 'info');
      else if (cancelledByChange) notify?.(COPY.changed, 'info');
      return false;
    }
    if (!loaded) {
      notify?.(COPY.unread, 'error');
      return false;
    }
    const computed = await engine.compute({
      blur: step.blur,
      baseAmount: step.amount,
      strength: step.strength,
      coverage,
      preserveAlpha: layer.transparencyLocked === true,
      wantPreview: false,
      signal: stop.signal,
    });
    if (stop.signal.aborted) {
      if (cancelledByUser) notify?.(COPY.canceled, 'info');
      else if (cancelledByChange) notify?.(COPY.changed, 'info');
      return false;
    }
    if (!computed) {
      notify?.(COPY.failed, 'error');
      return false;
    }
    const committed = await commitRecoverDetailPixels({
      compositor,
      document,
      layer,
      width: sourcePixels.width,
      height: sourcePixels.height,
      output: computed.output,
      coverage,
      blur: step.blur,
      amount: step.amount,
      strength: step.strength,
      signal: stop.signal,
      showToast: notify,
    });
    if (!committed.ok) {
      notify?.(committed.reason, cancelledByUser ? 'info' : 'error');
      return false;
    }
    return true;
  } finally {
    unsubscribe();
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', onKeyDown, true);
    }
    engine?.dispose();
    if (activeRepeat === stop) {
      activeRepeat = null;
      setRecoverDetailRepeating(null);
    }
  }
}
