/**
 * The one rule for who owns the cold (paged) tab resources across WebGL
 * context losses, and when a context restore counts as finished.
 *
 * - `owner` always names the resource manager that holds the cold pages right
 *   now. Every page transfer updates it in the same synchronous step
 *   ({@link noteContextPagesMoved}); it is never cleared while pages may exist.
 * - A loss while a restore is pending never replaces the owner: by the rule
 *   above it is already right, and the new context may hold none of the pages.
 * - `pending` (and the render halt) clears only for a restore that finished on
 *   a context that is still live. Anything else leaves both set, so the next
 *   `webglcontextrestored` retries from the current owner.
 *
 * CanvasView calls these from handleContextLost, from the checkpoint path in
 * its renderer initializer and from the async re-open's settle; the helpers
 * hold no state of their own.
 */

export interface ContextRestoreRefs<Owner> {
  readonly pending: { current: boolean };
  readonly halted: { current: boolean };
  readonly owner: { current: Owner | null };
}

/** A context was lost. `liveOwner` is the lost compositor's resource manager, if any. */
export function noteContextLost<Owner extends { suspendPaging(): void }>(
  refs: ContextRestoreRefs<Owner>,
  liveOwner: Owner | null,
): void {
  refs.halted.current = true;
  if (!refs.pending.current) refs.owner.current = liveOwner;
  refs.pending.current = true;
  refs.owner.current?.suspendPaging();
}

/** Called in the same synchronous step as a successful page transfer to `target`. */
export function noteContextPagesMoved<Owner>(refs: ContextRestoreRefs<Owner>, target: Owner): void {
  refs.owner.current = target;
}

/**
 * Settles a restore attempt. Returns true when the context resumed: the
 * restore finished and its context is live. Otherwise the restore stays
 * pending and rendering halted for the next restore to retry.
 */
export function settleContextRestore<Owner>(
  refs: ContextRestoreRefs<Owner>,
  restored: boolean,
  contextLost: boolean,
): boolean {
  if (restored && !contextLost) {
    refs.pending.current = false;
    refs.halted.current = false;
    return true;
  }
  refs.pending.current = true;
  refs.halted.current = true;
  return false;
}
