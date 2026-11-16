/**
 * What the canvas says when the GPU is unavailable, and how the panel that
 * says it should behave.
 *
 * Four of the five states reached one panel with one treatment: a red border,
 * `role="alert"` and a Reload button. Two of them are not failures at all —
 * a lost context and a restoring context are waits, and dressing a wait as a
 * verdict tells the user the session is over when it is about to resume. The
 * fifth, an absent WebGL2, IS terminal (GIMPshop Web has no software
 * fallback), and it was the only one that said nothing about what would fix it.
 */

export type EngineErrorKind =
  /** The browser has no WebGL2 at all. Terminal, and worth a remedy. */
  | 'unsupported'
  /** The GPU dropped the context. The browser is expected to give it back. */
  | 'lost'
  /** The context is back; the last exact raw checkpoint is being verified. */
  | 'validating'
  /** The context is back but exact recovery was not, so the session degraded. */
  | 'degraded'
  /** Any other engine failure: init, a render, or a GPU memory release. */
  | 'failed';

export interface EngineErrorState {
  body: string;
  kind: EngineErrorKind;
}

export interface EngineErrorPresentation {
  /** Where Reload sits: the only way out, an offered one, or not offered. */
  reload: 'primary' | 'secondary';
  /** `wait` is a spinner and a status region; `error` is the danger frame. */
  tone: 'error' | 'wait';
}

/**
 * Thrown verbatim by `createGLContext` when `getContext('webgl2')` returns
 * null. Matched, not re-thrown, so the shipped sentence stays byte-identical
 * while the panel adds the half it was missing.
 */
export const WEBGL2_REQUIRED_SENTENCE = 'WebGL2 is required for GIMPshop Web.';

/** The two things a person can actually do about an absent WebGL2. */
export const WEBGL2_REMEDY_SENTENCE =
  'Turn on hardware acceleration in your browser settings, or open GIMPshop Web in a browser that supports WebGL2.';

export const ENGINE_CONTEXT_LOST_BODY = 'WebGL context was lost. Waiting for the browser to restore it…';

export const ENGINE_CONTEXT_VALIDATING_BODY = 'WebGL context restored. Validating the last exact raw GPU checkpoint…';

const ENGINE_ERROR_PRESENTATION: Record<EngineErrorKind, EngineErrorPresentation> = {
  degraded: { reload: 'primary', tone: 'error' },
  failed: { reload: 'primary', tone: 'error' },
  // A wait still offers the way out, but never as the headline action.
  lost: { reload: 'secondary', tone: 'wait' },
  // The person who just enabled hardware acceleration needs this button.
  unsupported: { reload: 'secondary', tone: 'error' },
  validating: { reload: 'secondary', tone: 'wait' },
};

export function engineErrorPresentation(kind: EngineErrorKind): EngineErrorPresentation {
  return ENGINE_ERROR_PRESENTATION[kind];
}

export function engineContextLostState(): EngineErrorState {
  return { body: ENGINE_CONTEXT_LOST_BODY, kind: 'lost' };
}

export function engineContextValidatingState(): EngineErrorState {
  return { body: ENGINE_CONTEXT_VALIDATING_BODY, kind: 'validating' };
}

export function engineDegradedState(reason: string): EngineErrorState {
  return {
    body: `WebGL context restored, but exact GPU recovery was unavailable: ${reason} Reload the page to use per-tab crash recovery; recovered tabs use 8-bit pixels and start with empty undo history.`,
    kind: 'degraded',
  };
}

export function engineFailureState(message: string): EngineErrorState {
  return { body: message, kind: 'failed' };
}

/**
 * An engine that never started is either a browser without WebGL2 — which the
 * user can act on — or a genuine failure, which they cannot. Only the first
 * earns the remedy sentence.
 */
export function engineInitFailureState(message: string): EngineErrorState {
  return message.includes(WEBGL2_REQUIRED_SENTENCE)
    ? { body: `${WEBGL2_REQUIRED_SENTENCE} ${WEBGL2_REMEDY_SENTENCE}`, kind: 'unsupported' }
    : engineFailureState(message);
}

export const rendererFirstUseFailure = 'The photo renderer could not be initialized. Try opening the photo again.';
