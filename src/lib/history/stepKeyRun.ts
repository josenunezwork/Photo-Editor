/** How long after the last tap a run of step keys still takes another. */
const RUN_IDLE_MS = 1000;
const STEP_KEYS = new Set(['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp']);

/**
 * Taps of a step key on one slider are one History step, as a drag is. Each tap still commits when its key is
 * released, so nothing waits to be saved; the store merges a commit made while a step key is down into the run's entry.
 * The control says what its keys do; `control` is any object that is the same for its whole life.
 */
let run: { readonly control: object; readonly key: string; readonly held: Set<string> } | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;
let runs = 0;

export function pressStepKey(control: object, key: string): void {
  if (!STEP_KEYS.has(key)) {
    // Shift and Alt only size the step. Any other key may edit something else.
    if (key !== 'Shift' && key !== 'Alt') endStepKeyRun(control);
    return;
  }
  clearTimeout(idle);
  if (run?.control !== control) {
    runs += 1;
    run = { control, key: 'step-keys:' + runs.toString(36), held: new Set() };
  }
  run.held.add(key);
}

/** Call after the control committed: a commit joins the run only while its key counts as down. */
export function releaseStepKey(control: object, key: string): void {
  if (run?.control !== control || !run.held.delete(key) || run.held.size > 0) return;
  clearTimeout(idle);
  idle = setTimeout(() => { endStepKeyRun(control); }, RUN_IDLE_MS);
}

export function endStepKeyRun(control: object): void {
  if (run?.control !== control) return;
  clearTimeout(idle);
  run = null;
}

/** The merge key for a commit made now, or undefined when no step key is down. */
export function heldStepKeyRun(): string | undefined {
  return run && run.held.size > 0 ? run.key : undefined;
}
