/**
 * What the canvas says when the GPU is unavailable, and how the panel that
 * says it should behave.
 *
 * Four of the five states reached one panel with one treatment: a red border,
 * `role="alert"` and a Reload button. Two of them are not failures at all —
 * a lost context and a restoring context are waits, and dressing a wait as a
 * verdict tells the user the session is over when it is about to resume. The
 * fifth, an absent WebGL2, IS terminal (the app has no software
 * fallback), and it was the only one that said nothing about what would fix it.
 */
import { APP_NAME } from '@/lib/brand';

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

/** The sentence createGL throws, word for word. Written here again because the engine loads later than this file. */
export const WEBGL2_REQUIRED_SENTENCE = `WebGL2 is required for ${APP_NAME}.`;

export const WEBGL2_REMEDY_SENTENCE =
  'Turn on hardware acceleration in your browser settings, then reload. You can also try another browser that supports WebGL2.';

export const ENGINE_CONTEXT_LOST_BODY = 'The photo display was interrupted. Your saved files are unchanged. Waiting for the browser to restore the display…';

export const ENGINE_CONTEXT_VALIDATING_BODY = 'The display is back. Checking whether the editor can resume with all your edits…';

const RECOVERY_AFTER_RELOAD = 'Reload to check for a recovery copy. Restored tabs start with no Undo history.';
export const ENGINE_UNSUPPORTED_BODY = 'This browser could not start the photo display. Your files are unchanged.';
export const ENGINE_DEGRADED_BODY = `The photo display returned, but the editor could not resume this session. Your saved files are unchanged. ${RECOVERY_AFTER_RELOAD}`;
export const ENGINE_FAILURE_BODY = `The editor could not display the photo. Your saved files are unchanged. ${RECOVERY_AFTER_RELOAD}`;
/**
 * The display came back and the editor resumed at its last checkpoint instead
 * of the live state: the edits made in the few seconds before the reset are gone.
 */
export const ENGINE_RESUMED_AT_CHECKPOINT_NOTICE = 'The photo display was reset, so your last few seconds of edits were undone. You can keep editing.';
export const ENGINE_RESUMED_WITHOUT_UNDO_NOTICE = 'The photo display was reset, so your last few seconds of edits were undone. Undo history was cleared in the affected photos. You can keep editing.';

export function engineResumedAtCheckpointNotice(undoCleared: boolean): string {
  return undoCleared ? ENGINE_RESUMED_WITHOUT_UNDO_NOTICE : ENGINE_RESUMED_AT_CHECKPOINT_NOTICE;
}
export const ENGINE_IDLE_CLEANUP_BODY = 'The editor could not free unused display memory. You can keep editing. Save your work and reload if the editor slows down.';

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

export function engineDegradedState(): EngineErrorState {
  return { body: ENGINE_DEGRADED_BODY, kind: 'degraded' };
}

export function engineFailureState(failure: 'display' | 'idle-cleanup' = 'display'): EngineErrorState {
  return { body: failure === 'idle-cleanup' ? ENGINE_IDLE_CLEANUP_BODY : ENGINE_FAILURE_BODY, kind: 'failed' };
}

/**
 * An engine that never started is either a browser without WebGL2 — which the
 * user can act on — or a genuine failure, which they cannot. Only the first
 * earns the remedy sentence.
 */
export function engineInitFailureState(message: string): EngineErrorState {
  return message === WEBGL2_REQUIRED_SENTENCE
    ? { body: `${ENGINE_UNSUPPORTED_BODY} ${WEBGL2_REMEDY_SENTENCE}`, kind: 'unsupported' }
    : engineFailureState();
}

export const rendererFirstUseFailure = 'The photo display could not start. Your files are unchanged. Try opening the photo again.';
