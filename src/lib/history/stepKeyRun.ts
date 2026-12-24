/** How long after the last tap a run of step keys still takes another. */
const RUN_IDLE_MS = 1000;
const STEP_KEYS = new Set(['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp']);
/** These throw the value to an end, so Undo must give back exactly what stood there: each is a run of its own. */
const JUMP_KEYS = new Set(['End', 'Home']);

/**
 * Taps of a step key on one control are one History step, as a drag is. Each tap still commits when its key is
 * released, so nothing waits to be saved; the store merges a commit made while a step key is down into the run's entry.
 * The control is the element the keys go to, so a panel and the slider inside it may both report the same key.
 */
let run: { readonly control: EventTarget; readonly key: string; readonly jump: boolean; readonly held: Set<string> } | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;
let runs = 0;

export function pressStepKey(control: EventTarget, key: string): void {
  if (!STEP_KEYS.has(key)) {
    // Shift and Alt only size the step. Any other key may edit something else.
    if (key !== 'Shift' && key !== 'Alt') endStepKeyRun(control);
    return;
  }
  clearTimeout(idle);
  const jump = JUMP_KEYS.has(key);
  if (run?.control !== control || (jump && run.held.size === 0)) {
    runs += 1;
    run = { control, key: 'step-keys:' + runs.toString(36), jump, held: new Set() };
  }
  run.held.add(key);
}

/** Call after the control committed: a commit joins the run only while its key counts as down. */
export function releaseStepKey(control: EventTarget, key: string): void {
  if (run?.control !== control || !run.held.delete(key) || run.held.size > 0) return;
  clearTimeout(idle);
  if (run.jump) run = null;
  else idle = setTimeout(() => { endStepKeyRun(control); }, RUN_IDLE_MS);
}

export function endStepKeyRun(control: EventTarget): void {
  if (run?.control !== control) return;
  clearTimeout(idle);
  run = null;
}

/** The merge key for a commit made now, or undefined when no step key is down. */
export function heldStepKeyRun(): string | undefined {
  // A control that left the page never hears its key come up.
  if (!run || run.held.size === 0 || (run.control as Partial<Node>).isConnected === false) return undefined;
  return run.key;
}

/**
 * For an element around controls that read step keys themselves. The press is heard first and the release last, so
 * every commit in between joins the run.
 */
export const STEP_KEY_RUN_HANDLERS = {
  onBlur: (event: { readonly target: EventTarget }) => { endStepKeyRun(event.target); },
  onKeyDownCapture: (event: { readonly key: string; readonly target: EventTarget }) => { pressStepKey(event.target, event.key); },
  onKeyUp: (event: { readonly key: string; readonly target: EventTarget }) => { releaseStepKey(event.target, event.key); },
};
