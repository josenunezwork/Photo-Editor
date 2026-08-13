export const AGENT_PREVIEW_MAX_BYTES = 1024 * 1024;
/** ADR 0033 fidelity raise: 768 → 1024, matching `MAX_AGENT_PREVIEW_EDGE_V1`. */
export const AGENT_PREVIEW_INITIAL_EDGE = 1024;
/** Below this edge, Agent Run previews no longer retain enough useful scene context. */
export const AGENT_PREVIEW_MIN_EDGE = 128;

export interface AdaptivePreviewCapture<TCapture extends { readonly blob: Blob }> {
  /**
   * Canvas owns bounded PNG encoding. It reads the composite once, then tries
   * smaller encodes from that same readback when needed.
   */
  readonly capture: () => Promise<TCapture | null>;
  /** Must prove the exact document object, ID, and revision are still current. */
  readonly isCurrent: () => boolean;
}

export type AdaptivePreviewCaptureResult<TCapture> =
  | { readonly kind: 'success'; readonly capture: TCapture; readonly attempts: 1 }
  | { readonly kind: 'unavailable'; readonly reason: 'capture-unavailable' | 'document-stale' | 'minimum-edge-exceeded'; readonly attempts: number };

type AdaptivePreviewUnavailableReason = Extract<AdaptivePreviewCaptureResult<never>, { kind: 'unavailable' }>['reason'];

function createExactAdaptivePreviewSuccess<TCapture>(capture: TCapture): AdaptivePreviewCaptureResult<TCapture> {
  const result = Object.create(null) as AdaptivePreviewCaptureResult<TCapture>;
  Object.defineProperties(result, {
    attempts: { configurable: false, enumerable: true, value: 1, writable: false },
    capture: { configurable: false, enumerable: true, value: capture, writable: false },
    kind: { configurable: false, enumerable: true, value: 'success', writable: false },
  });
  return Object.freeze(result);
}

function createExactAdaptivePreviewUnavailable(
  reason: AdaptivePreviewUnavailableReason,
  attempts: number,
): AdaptivePreviewCaptureResult<never> {
  const result = Object.create(null) as AdaptivePreviewCaptureResult<never>;
  Object.defineProperties(result, {
    attempts: { configurable: false, enumerable: true, value: attempts, writable: false },
    kind: { configurable: false, enumerable: true, value: 'unavailable', writable: false },
    reason: { configurable: false, enumerable: true, value: reason, writable: false },
  });
  return Object.freeze(result);
}

function ownCaptureBlob<TCapture extends { readonly blob: Blob }>(capture: TCapture): Blob | null {
  const descriptor = Object.getOwnPropertyDescriptor(capture, 'blob');
  return descriptor && 'value' in descriptor && descriptor.value instanceof Blob ? descriptor.value : null;
}

/**
 * Validates the one bounded Canvas capture used for an Agent Run preview.
 * Canvas retries PNG encodes from one GPU readback, so this boundary never
 * repeats a full composite readback merely to satisfy the transfer budget.
 */
export async function captureAdaptiveAgentPreview<TCapture extends { readonly blob: Blob }>(
  request: AdaptivePreviewCapture<TCapture>,
): Promise<AdaptivePreviewCaptureResult<TCapture>> {
  if (!request.isCurrent()) return createExactAdaptivePreviewUnavailable('document-stale', 0);
  const capture = await request.capture();
  if (!request.isCurrent()) return createExactAdaptivePreviewUnavailable('document-stale', 1);
  if (!capture) return createExactAdaptivePreviewUnavailable('capture-unavailable', 1);
  const blob = ownCaptureBlob(capture);
  if (!blob) return createExactAdaptivePreviewUnavailable('capture-unavailable', 1);
  if (blob.size > AGENT_PREVIEW_MAX_BYTES) {
    return createExactAdaptivePreviewUnavailable('minimum-edge-exceeded', 1);
  }
  return createExactAdaptivePreviewSuccess(capture);
}
