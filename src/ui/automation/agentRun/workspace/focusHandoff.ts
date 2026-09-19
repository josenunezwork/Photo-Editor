import { useCallback, useEffect, useRef } from 'react';

import { OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR } from '@/lib/shell/focusLayer';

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
 * Two rules live here rather than at the call sites, because an agent run is
 * asynchronous and its surfaces mount on the agent's clock, not the operator's:
 *
 * 1. **A handoff never interrupts typing.** By default a handoff whose moment
 *    arrives while the operator is composing in a field is declined, not
 *    deferred and not forced; the caller learns that from the outcome and can
 *    keep the way back to the waiting surface visible instead.
 * 2. **A focused target is never left off-screen.** Suppressing the browser's
 *    focus scroll implies a `block: "nearest"` scroll instead, so focus and the
 *    viewport never disagree about where the operator is.
 * 3. **A nested focus layer remains the topmost decision.** An asynchronous
 *    plan, preview, or recovery handoff cannot pull focus out of an open
 *    Dialog, Select, or Dropdown; its existing wayfinder remains available
 *    after that layer closes.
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
   *
   * Suppressing the browser's scroll would otherwise leave focus on a target
   * below the fold — visible to the accessibility tree, invisible to the
   * operator — so it implies the gentlest possible scroll instead; see
   * `scrollIntoView`.
   */
  readonly preventScroll?: boolean;
  /**
   * Scrolls the focused target into view after focusing it. Defaults to
   * `{ block: "nearest" }` whenever `preventScroll` is set, which moves the
   * viewport only when the target is actually out of view. Pass `false` for
   * the rare handoff that must not move the viewport at all.
   */
  readonly scrollIntoView?: ScrollIntoViewOptions | false;
  /** Constrain scrolling to a containing panel so outer editor chrome stays put. */
  readonly scrollWithin?: string;
  /**
   * What to do when the operator is typing somewhere else at handoff time.
   *
   * Defaults to `"protect"`. A run is asynchronous: a proposal can land, a
   * plan can arrive, and a recovery notice can mount while the operator is
   * mid-sentence in the goal or feedback field. Yanking focus out of a field
   * loses the caret, can lose the keystroke in flight, and is exactly the
   * behaviour WCAG 3.2 warns about. Handoffs that the operator asked for by
   * pressing a key or clicking a control are unaffected in practice — the
   * Agent Run keymap refuses to fire at all while a text entry has focus, so
   * the active element at gesture time is never a field.
   *
   * `"steal"` opts one handoff back into unconditional focus movement.
   */
  readonly whileTyping?: FocusHandoffTypingPolicy;
}

export type FocusHandoffTypingPolicy = 'protect' | 'steal';

/**
 * Why a handoff did or did not move focus.
 *
 * Protected typing and nested focus layers leave the current control in charge.
 * Decision callers retain a route to the waiting review through
 * `usePendingDecisionNotice`; a notice gesture only navigates, never accepts.
 */
export type FocusHandoffOutcome =
  | 'moved'
  | 'no-request'
  | 'no-target'
  | 'kept-typing'
  | 'kept-focus-layer';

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
const animationFrameFocusScheduler: FocusHandoffScheduler = (
  callback,
) => {
  window.requestAnimationFrame(callback);
};

function focusHandoffRequest<Name extends string>(
  input: FocusHandoffInput<Name>,
): FocusHandoffRequest<Name> | null {
  if (input === null) return null;
  return typeof input === 'string' ? { target: input } : input;
}

/**
 * The minimal structural view of the focused element the typing guard reads.
 * Real `Element`s satisfy it; tests pass plain objects.
 */
export interface FocusHandoffActiveElement {
  readonly closest?: (selector: string) => unknown;
  readonly isContentEditable?: boolean;
  readonly readOnly?: boolean;
  readonly tagName?: string;
  readonly type?: string;
}

/**
 * Input types whose focused state means "the operator is composing text".
 * Buttons, checkboxes, radios, files, and colour wells are focusable `<input>`s
 * that nobody types into, so a handoff may take focus from them.
 */
const TYPING_INPUT_TYPES: ReadonlySet<string> = new Set([
  'date',
  'datetime-local',
  'email',
  'month',
  'number',
  'password',
  'search',
  'tel',
  'text',
  'time',
  'url',
  'week',
]);

/**
 * Whether the currently focused element is one a person types into. A
 * read-only field is not: nothing is lost by taking focus from it.
 *
 * `<select>` is deliberately excluded — it is a focusable control, not a
 * composition surface, and a handoff that waits for a closed select would
 * simply never happen.
 */
export function focusHandoffTypingActive(
  active: FocusHandoffActiveElement | null | undefined,
): boolean {
  if (!active) return false;
  if (active.isContentEditable === true) return true;
  if (active.readOnly === true) return false;
  const tag = active.tagName?.toUpperCase();
  if (tag === 'TEXTAREA') return true;
  if (tag !== 'INPUT') return false;
  return TYPING_INPUT_TYPES.has((active.type ?? 'text').toLowerCase());
}

/** The default: whatever the document says has focus, or nothing outside a DOM. */
const documentActiveElementReader = (): FocusHandoffActiveElement | null =>
  typeof document === 'undefined' ? null : document.activeElement;

function focusHandoffLayerActive(
  active: FocusHandoffActiveElement | null | undefined,
): boolean {
  return active?.closest?.(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR) != null;
}

export interface FocusHandoffOptions {
  /** Overridable so the typing guard is testable without a real focus ring. */
  readonly readActiveElement?: () => FocusHandoffActiveElement | null;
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
    typeof request.target === 'string' ? [request.target] : request.target;
  for (const name of names) {
    const target = read(name);
    if (target) return target;
  }
  return null;
}

/**
 * Focuses the first mounted candidate of one handoff and says what happened.
 *
 * Callers that only need "did focus move?" use `applyFocusHandoff`; a caller
 * that must tell "there was nowhere to go" from "the operator was mid-sentence
 * so we left them alone" reads the outcome, because those two want different
 * follow-ups — the second one still has a decision waiting for the operator
 * and should surface a way back to it.
 */
export function resolveFocusHandoff<Name extends string>(
  input: FocusHandoffInput<Name>,
  read: FocusHandoffReader<Name>,
  options?: FocusHandoffOptions,
): FocusHandoffOutcome {
  const request = focusHandoffRequest(input);
  if (!request) return 'no-request';
  const target = readFocusHandoffTarget(input, read);
  if (!target) return 'no-target';
  const active = (options?.readActiveElement ?? documentActiveElementReader)();
  if ((active as unknown) !== (target as unknown)) {
    if (
      (request.whileTyping ?? 'protect') === 'protect' &&
      focusHandoffTypingActive(active)
    ) {
      return 'kept-typing';
    }
    // An open nested Dialog/Select is a stronger focus owner than an
    // asynchronous run handoff, including gestures that normally opt out of
    // the typing guard. Its close action will restore focus to the sheet.
    if (focusHandoffLayerActive(active)) return 'kept-focus-layer';
  }
  if (request.preventScroll || request.scrollWithin) target.focus({ preventScroll: true });
  else target.focus();
  // A suppressed browser scroll would otherwise strand focus off-screen.
  const scroll =
    request.scrollIntoView ??
    (request.preventScroll ? { block: 'nearest' as const } : undefined);
  if (scroll) {
    const container = request.scrollWithin && typeof HTMLElement !== 'undefined' && target instanceof HTMLElement
      ? target.closest<HTMLElement>(request.scrollWithin)
      : null;
    if (container && target instanceof HTMLElement) {
      const bounds = container.getBoundingClientRect();
      const targetBounds = target.getBoundingClientRect();
      const top = targetBounds.top - bounds.top - container.clientTop;
      const bottom = targetBounds.bottom - bounds.top - container.clientTop - container.clientHeight;
      container.scrollTop += scroll.block === 'start' ? top
        : scroll.block === 'center' ? (top + bottom) / 2
          : scroll.block === 'end' ? bottom
            : top < 0 ? top : bottom > 0 ? bottom : 0;
    } else target.scrollIntoView?.(scroll);
  }
  return 'moved';
}

/**
 * Focuses the first mounted candidate of one handoff. Returns whether focus
 * moved, so a caller can fall back without re-reading the registry.
 */
export function applyFocusHandoff<Name extends string>(
  input: FocusHandoffInput<Name>,
  read: FocusHandoffReader<Name>,
  options?: FocusHandoffOptions,
): boolean {
  return resolveFocusHandoff(input, read, options) === 'moved';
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
  /** Moves focus now. Returns whether focus actually moved. */
  readonly now: (input: FocusHandoffInput<Name>) => boolean;
  /** Moves focus now and reports why it did or did not. */
  readonly resolve: (input: FocusHandoffInput<Name>) => FocusHandoffOutcome;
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
  options?: FocusHandoffOptions,
): FocusHandoffs<Name> {
  const nodesRef = useRef(new Map<Name, FocusHandoffTarget>());
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  const bindersRef = useRef(
    new Map<Name, (node: FocusHandoffTarget | null) => void>(),
  );
  const scheduleRef = useRef(schedule);
  scheduleRef.current = schedule;
  const optionsRef = useRef(options);
  optionsRef.current = options;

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
  const resolve = useCallback(
    (input: FocusHandoffInput<Name>) =>
      resolveFocusHandoff(input, read, optionsRef.current),
    [read],
  );
  const now = useCallback(
    (input: FocusHandoffInput<Name>) => resolve(input) === 'moved',
    [resolve],
  );
  const afterFrame = useCallback(
    (input: FocusHandoffInput<Name> | (() => FocusHandoffInput<Name>)) => {
      scheduleRef.current(() => {
        if (!mountedRef.current) return;
        resolve(typeof input === 'function' ? input() : input);
      });
    },
    [resolve],
  );
  // Held in a ref rather than a memo: callers put this handle in effect and
  // callback dependency lists, so its identity must be stable for the
  // component's whole lifetime, not merely usually stable.
  const handleRef = useRef<FocusHandoffs<Name> | null>(null);
  if (!handleRef.current)
    handleRef.current = { afterFrame, bind, now, peek, resolve };
  return handleRef.current;
}
