/** Runs Lens Correction's Auto bend fit off the main thread so busy photos never stall the UI. */
import { proposeAutoLensCorrection, type AutoLensCorrectionProposal, type LensCorrectionSample } from './autoLensCorrection';

export type AutoLensWorkerReply =
  | { readonly ok: true; readonly proposal: AutoLensCorrectionProposal | null }
  | { readonly ok: false };

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<LensCorrectionSample>) => void) | null;
  postMessage(message: AutoLensWorkerReply): void;
};

scope.onmessage = (event) => {
  try {
    scope.postMessage({ ok: true, proposal: proposeAutoLensCorrection(event.data) });
  } catch {
    scope.postMessage({ ok: false });
  }
};
