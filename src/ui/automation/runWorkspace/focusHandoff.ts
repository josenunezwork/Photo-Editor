import { useCallback, useRef } from "react";

/**
 * Cross-surface focus handoffs for the Agent Run workspace.
 *
 * Restoring focus after a dialog closes, a tab swaps, or a review surface
 * mounts has to wait for the frame that mounts (or unmounts) the target, so
 * each handoff used to be an ad-hoc
 * `window.requestAnimationFrame(() => someRef.current?.focus(…))` paired with
 * its own element ref. This module states that scheduling rule once and keeps
 * a named registry of focus targets, so the rule is unit-testable without a
 * browser and a handoff can name a fallback target instead of re-implementing
 * the `??` chain at every call site.
 *
 * It is presentation-only: it moves focus and nothing else. It never reads or
 * grants run, consent, or execution authority.
 */

/** The minimum surface a handoff needs from a mounted element. */
export interface FocusHandoffTarget {
  focus: (options?: FocusOptions) => void;
  scrollIntoView?: (options?: ScrollIntoViewOptions) => void;
}

/**
 * One handoff: the ordered candidate targets plus how the browser should
 * treat scrolling. Focus lands on the first candidate that is mounted.
 */
export interface FocusHandoffRequest<Name extends string> {
  readonly target: Name | readonly Name[];
  /**
   * Mirrors the DOM focus option. Omitting it issues a plain `focus()`, which
   * lets the browser scroll the target into view the way it normally would.
   */
  readonly preventScroll?: boolean;
  /** Scrolls the focused target into view after focusing it. */
  readonly scrollIntoView?: ScrollIntoViewOptions;
}

export type FocusHandoffInput<Name extends string> =
  | Name
  | FocusHandoffRequest<Name>
  | null;

/** Reads the element currently mounted under one registered name. */
export type FocusHandoffReader<Name extends string> = (
  name: Name,
) => FocusHandoffTarget | null | undefined;

export type FocusHandoffScheduler = (callback: () => void) => void;

/** The default: hand focus over on the frame that settles the new surface. */
export const animationFrameFocusScheduler: FocusHandoffScheduler = (
  callback,
) => {
  window.requestAnimationFrame(callback);
};

function focusHandoffRequest<Name extends string>(
  input: FocusHandoffInput<Name>,
): FocusHandoffRequest<Name> | null {
  if (input === null) return null;
  return typeof input === "string" ? { target: input } : input;
}

/**
 * The first mounted candidate of one handoff, or null when none is mounted.
 * Callers that must observe "is there anywhere to hand focus to?" before they
 * mutate their own bookkeeping use this rather than `applyFocusHandoff`.
 */
export function readFocusHandoffTarget<Name extends string>(
  input: FocusHandoffInput<Name>,
  read: FocusHandoffReader<Name>,
): FocusHandoffTarget | null {
  const request = focusHandoffRequest(input);
  if (!request) return null;
  const names =
    typeof request.target === "string" ? [request.target] : request.target;
  for (const name of names) {
    const target = read(name);
    if (target) return target;
  }
  return null;
}

/**
 * Focuses the first mounted candidate of one handoff. Returns whether focus
 * moved, so a caller can fall back without re-reading the registry.
 */
export function applyFocusHandoff<Name extends string>(
  input: FocusHandoffInput<Name>,
  read: FocusHandoffReader<Name>,
): boolean {
  const request = focusHandoffRequest(input);
  const target = readFocusHandoffTarget(input, read);
  if (!request || !target) return false;
  if (request.preventScroll) target.focus({ preventScroll: true });
  else target.focus();
  if (request.scrollIntoView) target.scrollIntoView?.(request.scrollIntoView);
  return true;
}

export interface FocusHandoffs<Name extends string> {
  /**
   * A stable ref callback registering `name`'s mounted element. The callback
   * identity is memoized per name, so binding one never re-runs on re-render.
   */
  readonly bind: <T extends FocusHandoffTarget>(
    name: Name,
  ) => (node: T | null) => void;
  /** The first mounted candidate of `input`, without moving focus. */
  readonly peek: (input: FocusHandoffInput<Name>) => FocusHandoffTarget | null;
  /** Moves focus now. Returns whether any candidate was mounted. */
  readonly now: (input: FocusHandoffInput<Name>) => boolean;
  /**
   * Moves focus on the next scheduled frame. The handoff is resolved inside
   * that frame, so a caller may pass a thunk that decides the target (and
   * consumes its own pending-handoff bookkeeping) only once the surface has
   * actually settled.
   */
  readonly afterFrame: (
    input: FocusHandoffInput<Name> | (() => FocusHandoffInput<Name>),
  ) => void;
}

/**
 * Registry + scheduler for one component's focus handoffs. Everything it
 * returns is referentially stable for the component's lifetime, so it is safe
 * in effect and callback dependency lists.
 */
export function useFocusHandoffs<Name extends string>(
  schedule: FocusHandoffScheduler = animationFrameFocusScheduler,
): FocusHandoffs<Name> {
  const nodesRef = useRef(new Map<Name, FocusHandoffTarget>());
  const bindersRef = useRef(
    new Map<Name, (node: FocusHandoffTarget | null) => void>(),
  );
  const scheduleRef = useRef(schedule);
  scheduleRef.current = schedule;

  const read = useCallback<FocusHandoffReader<Name>>(
    (name) => nodesRef.current.get(name) ?? null,
    [],
  );
  const bind = useCallback(
    <T extends FocusHandoffTarget>(name: Name) => {
      const existing = bindersRef.current.get(name);
      if (existing) return existing as (node: T | null) => void;
      const binder = (node: FocusHandoffTarget | null) => {
        if (node) nodesRef.current.set(name, node);
        else nodesRef.current.delete(name);
      };
      bindersRef.current.set(name, binder);
      return binder as (node: T | null) => void;
    },
    [],
  );
  const peek = useCallback(
    (input: FocusHandoffInput<Name>) => readFocusHandoffTarget(input, read),
    [read],
  );
  const now = useCallback(
    (input: FocusHandoffInput<Name>) => applyFocusHandoff(input, read),
    [read],
  );
  const afterFrame = useCallback(
    (input: FocusHandoffInput<Name> | (() => FocusHandoffInput<Name>)) => {
      scheduleRef.current(() => {
        applyFocusHandoff(typeof input === "function" ? input() : input, read);
      });
    },
    [read],
  );
  // Held in a ref rather than a memo: callers put this handle in effect and
  // callback dependency lists, so its identity must be stable for the
  // component's whole lifetime, not merely usually stable.
  const handleRef = useRef<FocusHandoffs<Name> | null>(null);
  if (!handleRef.current) handleRef.current = { afterFrame, bind, now, peek };
  return handleRef.current;
}
