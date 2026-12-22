import { getAskAreaRawState, subscribeAskAreaState } from './askAreaState';

/**
 * A Point mark lands at once with the outline the object finder has, and that outline is read again up close behind
 * it. This holds the one refinement in flight, so a request sent meanwhile can wait for it: a request binds to the
 * mark's exact mask, and must never see it change halfway through.
 */
interface Refinement { readonly mask: Float32Array; readonly abort: AbortController; readonly done: Promise<void> }
let current: Refinement | null = null;

/** The longest a request waits for the outline; past it the refinement is dropped and the mark is used as it is. */
export const ASK_AREA_REFINE_WAIT_MS = 6_000;

/**
 * Starts `run` for `mask`, replacing any older refinement. Call it just before the mark is applied, so a request that
 * the mark itself completes already waits. A mark cleared, redrawn or replaced aborts it.
 */
export function startAskAreaRefinement(mask: Float32Array, run: (signal: AbortSignal) => Promise<void>): void {
  current?.abort.abort();
  const abort = new AbortController();
  let applied = false;
  const unsubscribe = subscribeAskAreaState(() => {
    if (getAskAreaRawState().entry?.featheredMask === mask) applied = true;
    else if (applied) abort.abort();
  });
  const done = Promise.resolve().then(() => (abort.signal.aborted ? undefined : run(abort.signal))).catch(() => undefined).finally(() => {
    unsubscribe();
    if (current === refinement) current = null;
  });
  const refinement: Refinement = { mask, abort, done };
  current = refinement;
}

/** A newer click or stroke needs the object finder now: the older mark keeps the outline it has. */
export function cancelAskAreaRefinement(): void {
  current?.abort.abort();
  current = null;
}

export function askAreaRefinementRunning(): boolean { return current !== null; }

/**
 * Resolves once no refinement can change the live mark: at once when none runs, else when it finishes, `signal`
 * aborts or the wait runs out (which drops it).
 */
export async function settleAskAreaRefinement(signal?: AbortSignal, waitMs = ASK_AREA_REFINE_WAIT_MS): Promise<void> {
  const refinement = current;
  if (!refinement) return;
  await new Promise<void>((resolve) => {
    const stop = () => { refinement.abort.abort(); finish(); };
    const timer = setTimeout(stop, waitMs);
    const finish = () => { clearTimeout(timer); signal?.removeEventListener('abort', finish); resolve(); };
    if (signal?.aborted) { finish(); return; }
    signal?.addEventListener('abort', finish, { once: true });
    void refinement.done.then(finish);
  });
}
