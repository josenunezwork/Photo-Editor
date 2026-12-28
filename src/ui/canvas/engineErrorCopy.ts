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
  /** How often the engine failed to start. The panel comes in anew each time, so a second try is answered too. */
  attempt?: number;
}

export interface EngineErrorPresentation {
  /** Where Reload sits: the only way out, an offered one, or not offered. */
  reload: 'primary' | 'secondary';
  /** `wait` is a spinner and a status region; `error` is the danger frame. */
  tone: 'error' | 'wait';
}

/** The sentence createGL throws, word for word. Written here again because the engine loads later than this file. */
export const WEBGL2_REQUIRED_SENTENCE = `WebGL2 is required for ${APP_NAME}.`;

export const ENGINE_CONTEXT_LOST_BODY = 'The photo display was interrupted. Your saved files are unchanged. Waiting for the browser to restore the display…';

export const ENGINE_CONTEXT_VALIDATING_BODY = 'The display is back. Checking whether the editor can resume with all your edits…';

const RECOVERY_AFTER_RELOAD = 'Reload to check for a recovery copy. Restored tabs start with no Undo history.';
/** The only message a person gets when they open a photo here, so it says what is wrong, that the photo is fine, and what helps. */
export const ENGINE_UNSUPPORTED_BODY = 'Photos can’t be opened in this browser, because its graphics support (WebGL2) is off or missing. Your photos are fine and unchanged. '
  + 'Turn on graphics acceleration in the browser’s settings and restart it, or use another browser.';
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
/** The photo is whole, but the copies some steps need for Undo did not come back. */
export function engineStepsLostNotice(resumedAtCheckpoint: boolean): string {
  return resumedAtCheckpoint
    ? 'The photo display was reset, so your last few seconds of edits were undone, and some older steps can no longer be undone.'
    : 'The photo display was reset, and your photo is as you left it, but some older steps can no longer be undone.';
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

export const promisesRecoveryCopy = ({ body }: EngineErrorState): boolean => body.endsWith(RECOVERY_AFTER_RELOAD);

/** The same panel once it is known how many of the `unsaved` photos have a recovery copy. */
export function withReloadAdvice(shown: EngineErrorState, unsaved: number, copied: number): EngineErrorState {
  if (unsaved > 0 && copied === unsaved) return shown;
  const advice = unsaved === 0 ? 'Reload, then open your photos again.'
    : copied === 0 ? 'There is no recovery copy, so the changes you did not save are lost. Reload to keep working.'
      : 'Only some of your unsaved photos have a recovery copy. Reload to get those back. Restored tabs start with no Undo history.';
  return { ...shown, body: shown.body.replace(RECOVERY_AFTER_RELOAD, advice) };
}

export function engineFailureState(failure: 'display' | 'idle-cleanup' = 'display'): EngineErrorState {
  return { body: failure === 'idle-cleanup' ? ENGINE_IDLE_CLEANUP_BODY : ENGINE_FAILURE_BODY, kind: 'failed' };
}

/**
 * An engine that never started is either a browser without WebGL2 — which the
 * user can act on — or a genuine failure, which they cannot. Only the first
 * earns a remedy. `shown` is what the panel says now.
 */
export function engineInitFailureState(message: string, shown: EngineErrorState | null = null): EngineErrorState {
  const state: EngineErrorState = message === WEBGL2_REQUIRED_SENTENCE ? { body: ENGINE_UNSUPPORTED_BODY, kind: 'unsupported' } : engineFailureState();
  return { ...state, attempt: (shown?.attempt ?? 0) + 1 };
}

/** For a place that gives its own reason, such as a project page. When the canvas has `told` why, trying again is no help, so it is not advised. */
export function rendererFirstUseFailure(told: boolean): string {
  return `The photo display could not start. Your photos are fine and unchanged.${told ? '' : ' Try opening the photo again.'}`;
}
/** The display's own code did not arrive: no connection, or a newer version of the app has replaced it. */
export const rendererLoadFailure = 'The photo display could not load. Your photos are safe and unchanged; reload the page, or check your internet connection and try again.';
