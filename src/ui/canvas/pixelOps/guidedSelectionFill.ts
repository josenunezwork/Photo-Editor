import { analyzeHoleForGuidedFill } from '@/lib/fill/guidedFillPolicy';
import {
  miganModelAllowed,
  miganModelDeclinedToday,
  withdrawMiganModelYes,
} from '@/lib/segmentation/miganModelChoice';
import {
  askForInpaintModel,
  promptInpaintModelConsent,
  updateInpaintModelDownloadProgress,
} from '@/lib/shell/inpaintModelRequest';
import type { PreparedSelectionFill } from './selectionFill';
import { runSelectionFillWorker, type SelectionFillOutcome, type SelectionFillRunOptions } from './selectionFillWorkerHost';

type FillRegionInput = Pick<PreparedSelectionFill, 'kind' | 'region' | 'pixels' | 'state'>;

/**
 * Shared fill entry behind Edit ▸ Content-Aware Fill, Ask's Remove and large Healing Brush strokes.
 *
 * - Small holes, narrow scratches/wires, and even single-surface surrounds go straight to classical fill.
 * - Devices without WebGPU (or where WebGPU fails to compile) stay on classical fill without asking.
 * - Holes touching a staying face or body stay on classical fill without asking.
 * - When `options.mayAsk === false` (dialog preview), runs cached weights if present or classical fill without asking/downloading.
 * - Larger structured holes ask once for the 16 MB model; "Not Now" runs classical fill immediately and
 *   suppresses asking again that calendar day; Cancel withdraws any uncached yes and leaves nothing behind.
 */
export async function runGuidedOrClassicalSelectionFill(
  createWorker: () => Worker,
  prepared: FillRegionInput,
  options: SelectionFillRunOptions,
): Promise<SelectionFillOutcome> {
  const { signal, onProgress, mayAsk = true } = options;
  if (signal.aborted) return { kind: 'cancelled' };

  const classical = () => runSelectionFillWorker(createWorker, prepared, options);

  // Only texture fills on large, structured holes benefit from MI-GAN.
  if (prepared.kind !== 'texture') return classical();
  const { w: width, h: height } = prepared.region;
  const decision = analyzeHoleForGuidedFill(width, height, prepared.pixels, prepared.state);
  if (!decision.useGuided) return classical();

  // Quick device check before loading the lazy segmentation chunk.
  if (typeof Worker === 'undefined' || typeof navigator === 'undefined' || !('gpu' in navigator)) {
    return classical();
  }

  let client: typeof import('@/ui/canvas/segmentation-lazy/miganFillClient');
  try {
    client = await import('@/ui/canvas/segmentation-lazy/miganFillClient');
  } catch {
    return classical();
  }
  if (signal.aborted) return { kind: 'cancelled' };
  if (!client.canUseMiganOnThisDevice()) return classical();

  const cached = await client.isMiganCachedLocally();
  if (signal.aborted) return { kind: 'cancelled' };

  // Live previews (e.g. Edit ▸ Fill… modal) must never open a download prompt behind the dialog or fetch 16 MB.
  if (!mayAsk && !cached) return classical();

  let personChecked = false;
  let askedThisCall = false;

  if (!cached && !miganModelAllowed()) {
    // Declined earlier today -> today's fill at once, no second question that day.
    if (miganModelDeclinedToday()) return classical();

    // Check bundled person-touch guard BEFORE asking to download 16 MB, so portraits never nag unnecessarily.
    const touchesPerson = await client.checkHoleTouchesStayingPerson({
      width,
      height,
      pixels: prepared.pixels,
      state: prepared.state,
      signal,
    });
    if (signal.aborted) return { kind: 'cancelled' };
    if (touchesPerson) return classical();
    personChecked = true;

    const consent = await promptInpaintModelConsent(signal, 'ask');
    if (consent === 'cancelled' || signal.aborted) return { kind: 'cancelled' };
    if (consent === 'decline') return classical();
    askedThisCall = true;
  }

  const withdrawIfUncached = async () => {
    if (askedThisCall && !(await client.isMiganCachedLocally())) {
      withdrawMiganModelYes();
    }
  };

  // Run MI-GAN + full-res texture synthesis in the worker; loop only if the user explicitly retries a failed download.
  for (;;) {
    // User may have clicked Cancel in the microtask between clicking Download and entering this loop.
    if (!cached && !miganModelAllowed()) {
      askForInpaintModel(null);
      return { kind: 'cancelled' };
    }
    const downloadAbort = new AbortController();
    const combined = AbortSignal.any([signal, downloadAbort.signal]);
    let downloadCancelledByUser = false;
    const cancelDownload = () => {
      downloadCancelledByUser = true;
      downloadAbort.abort();
    };
    if (!cached) {
      updateInpaintModelDownloadProgress({ loaded: 0, total: 0 }, cancelDownload);
    }

    const result = await client.runMiganGuidedFillInWorker({
      width,
      height,
      pixels: prepared.pixels,
      state: prepared.state,
      mayDownload: mayAsk && (cached || miganModelAllowed()),
      personChecked,
      signal: combined,
      onDownloadProgress: (progress) => {
        updateInpaintModelDownloadProgress(progress, cancelDownload);
      },
      onFillProgress: (fraction) => {
        askForInpaintModel(null);
        onProgress?.(fraction);
      },
    });
    askForInpaintModel(null);

    if (result.kind === 'ok') return { kind: 'ok', pixels: result.pixels };
    if (result.kind === 'cancelled' || downloadCancelledByUser || signal.aborted) {
      await withdrawIfUncached();
      return { kind: 'cancelled' };
    }

    // If the user JUST clicked Download and the network download failed, withdraw consent before offering Try Again or Not Now.
    if (askedThisCall && (result.reason === 'offline' || result.reason === 'download-failed' || result.reason === 'corrupt')) {
      await withdrawIfUncached();
      const retry = await promptInpaintModelConsent(signal, result.reason === 'offline' ? 'offline' : 'failed');
      if (retry === 'cancelled' || signal.aborted) {
        await withdrawIfUncached();
        return { kind: 'cancelled' };
      }
      if (retry === 'allow') continue;
      return classical();
    }

    // Any other fallback (touches-person, webgpu-unavailable, not-allowed, runtime error) withdraws uncached yes and runs classical fill quietly.
    await withdrawIfUncached();
    return classical();
  }
}
