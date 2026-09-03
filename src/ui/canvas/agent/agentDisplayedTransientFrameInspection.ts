/**
 * Reading back the pixels the canvas is **actually showing**, not the pixels
 * the store has committed.
 *
 * ## Why this exists at all
 * `inspectImage` samples `useEditorStore.getState().document`. That is right
 * for every shipped caller and wrong for a speculative frame: while the
 * strength rail displays a 170% proposal, the store still holds the committed
 * 100% document. A result labelled "the displayed 170% frame" that silently
 * carried committed pixels would be a lie — and the consumer this seam exists
 * for (CR8's critic) would draw its findings on the wrong image.
 *
 * ## The one rule
 * **There is no fallback.** A stale, replaced, or unproveable frame resolves
 * `null` or a closed code. This module never reads the editor store, never
 * reuses a cached sample, and never substitutes the committed document. If you
 * are here to add "…and otherwise inspect the current document", stop: that is
 * exactly the mutation CR3's verification script neutralises to prove this
 * guard is load-bearing.
 *
 * ## Shape
 * Ports are injected, so the whole flow is testable without a canvas, a
 * compositor, or React. `CanvasView` supplies the three real ports; nothing
 * here imports the store, the compositor, the DOM, or an agent module that
 * could turn a reading into an authority.
 *
 * ## Scope
 * Only `document` and `rect` are exposed. `active-layer` is a *different*
 * render (the sampler rebuilds a filtered document), and `selection` masks the
 * sample with a selection that was never itself the displayed frame; neither is
 * the composite the operator looked at, so both refuse here and stay on the
 * ordinary store-bound `inspectImage`.
 */
import type {
  AgentImageInspectionMetric,
  AgentImageInspectionPixels,
  AgentImageInspectionRect,
  AgentImageInspectionV1,
} from '@/lib/automation/agent/agentImageInspection';

/**
 * The Canvas-minted record that one exact speculative frame was presented.
 *
 * `lease` is a frozen object minted per presentation: identity is the proof. An
 * equal-looking copy is a different object and fails every check, which is what
 * makes this usable as a release token's opaque `displayedFrameProof`.
 *
 * It deliberately carries **no proposal fingerprint**: `CanvasView` is
 * agent-agnostic and is handed a `Document`, never a proposal. The caller that
 * asked for the frame is the one that knows which variant it derived, and binds
 * the two on its own side.
 */
export interface DisplayedTransientFrameV1 {
  readonly lease: object;
  readonly ownerToken: string;
  readonly leaseToken: string;
  /** Monotonic per canvas mount; distinguishes two presentations of one lease. */
  readonly frameSequence: number;
  readonly documentId: string;
  /** The committed revision the speculative frame was derived from. */
  readonly sourceRevision: number;
  /** The negative transient revision the compositor actually rendered. */
  readonly transientRenderRevision: number;
}

export interface DisplayedTransientFrameInspectionRequestV1 {
  readonly metrics: readonly AgentImageInspectionMetric[];
  /** Composite scopes only — see the module docblock. */
  readonly scope: 'document' | 'rect';
  readonly rect?: AgentImageInspectionRect;
}

/** The bounded inspection primitive, injected so this module imports no store. */
export type DisplayedTransientFrameEvaluatorV1 = (
  request: unknown,
  capture: Readonly<{
    isCurrent: () => boolean;
    readPixels: () => AgentImageInspectionPixels;
  }>,
) => Promise<AgentImageInspectionV1 | null>;

export interface DisplayedTransientFrameInspectionPortsV1 {
  /** The frame the compositor most recently presented, or `null`. */
  readonly liveFrame: () => DisplayedTransientFrameV1 | null;
  /**
   * Resolves the evaluator for this request's scope, or `null` when the bounded
   * inspection module is unavailable. Awaited *before* the repaint is queued,
   * so module setup can never sit between the render and the capture.
   */
  readonly loadEvaluator: (
    scope: 'document' | 'rect',
  ) => Promise<DisplayedTransientFrameEvaluatorV1 | null>;
  /**
   * Queues ONE repaint of this exact frame and captures immediately after that
   * render returns, in the same animation-frame call stack. Resolves `null` if
   * the frame is replaced before the tick, or the readback is unavailable.
   */
  readonly captureOnFrame: (
    frame: DisplayedTransientFrameV1,
  ) => Promise<AgentImageInspectionPixels | null>;
}

const COMPOSITE_SCOPES = new Set<string>(['document', 'rect']);

function isFrameShaped(value: unknown): value is DisplayedTransientFrameV1 {
  if (typeof value !== 'object' || value === null) return false;
  const frame = value as Partial<DisplayedTransientFrameV1>;
  return typeof frame.lease === 'object'
    && frame.lease !== null
    && typeof frame.ownerToken === 'string'
    && frame.ownerToken.length > 0
    && typeof frame.leaseToken === 'string'
    && frame.leaseToken.length > 0
    && Number.isSafeInteger(frame.frameSequence)
    && typeof frame.documentId === 'string'
    && frame.documentId.length > 0
    && Number.isSafeInteger(frame.sourceRevision)
    && Number.isSafeInteger(frame.transientRenderRevision);
}

/**
 * Whether `frame` still describes what the canvas is showing.
 *
 * Object identity on the lease is the load-bearing half: a replaced slot mints
 * a new lease, so an ABA presentation carrying the same tokens and revisions is
 * still a different frame and still fails.
 */
export function displayedTransientFrameIsLiveV1(
  frame: DisplayedTransientFrameV1 | null | undefined,
  live: DisplayedTransientFrameV1 | null | undefined,
): boolean {
  if (!frame || !live) return false;
  if (frame === live) return true;
  return frame.lease === live.lease
    && frame.ownerToken === live.ownerToken
    && frame.leaseToken === live.leaseToken
    && frame.frameSequence === live.frameSequence
    && frame.documentId === live.documentId
    && frame.sourceRevision === live.sourceRevision
    && frame.transientRenderRevision === live.transientRenderRevision;
}

function validRequest(
  request: DisplayedTransientFrameInspectionRequestV1 | null | undefined,
): request is DisplayedTransientFrameInspectionRequestV1 {
  if (typeof request !== 'object' || request === null) return false;
  if (!COMPOSITE_SCOPES.has(request.scope)) return false;
  if (!Array.isArray(request.metrics) || request.metrics.length === 0) return false;
  if (request.scope === 'rect' && (typeof request.rect !== 'object' || request.rect === null)) {
    return false;
  }
  return true;
}

/**
 * Inspects the exact displayed speculative frame, or refuses.
 *
 * The token is re-validated four times — before the evaluator loads, after it
 * loads, after the capture returns, and after the CPU evaluation — because each
 * of those is a place a newer preview, a committed edit, or a lost context can
 * replace what is on screen. Any one of them failing returns `null`; none of
 * them falls through to the store.
 */
export async function inspectDisplayedTransientFrameV1(
  frame: DisplayedTransientFrameV1,
  request: DisplayedTransientFrameInspectionRequestV1,
  ports: DisplayedTransientFrameInspectionPortsV1,
): Promise<AgentImageInspectionV1 | null> {
  if (!isFrameShaped(frame) || !validRequest(request)) return null;
  if (typeof ports?.liveFrame !== 'function') return null;
  if (typeof ports.loadEvaluator !== 'function' || typeof ports.captureOnFrame !== 'function') {
    return null;
  }
  const stillLive = () => displayedTransientFrameIsLiveV1(frame, ports.liveFrame());
  if (!stillLive()) return null;

  // Deferred module setup happens BEFORE the repaint is queued: a dynamic
  // import resolving between the render and the readback would put an
  // arbitrary task in the one call stack that has to stay tight.
  let evaluator: DisplayedTransientFrameEvaluatorV1 | null;
  try {
    evaluator = await ports.loadEvaluator(request.scope);
  } catch {
    return null;
  }
  if (!evaluator || !stillLive()) return null;

  let pixels: AgentImageInspectionPixels | null;
  try {
    pixels = await ports.captureOnFrame(frame);
  } catch {
    return null;
  }
  if (!pixels || !stillLive()) return null;
  const captured = pixels;

  let result: AgentImageInspectionV1 | null;
  try {
    result = await evaluator(
      {
        scope: request.scope,
        metrics: request.metrics,
        ...(request.scope === 'rect' && request.rect ? { rect: request.rect } : {}),
      },
      { isCurrent: stillLive, readPixels: () => captured },
    );
  } catch {
    return null;
  }
  return stillLive() ? result : null;
}
