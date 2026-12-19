/*
 * CR8 §3.5 / §5.2 — the Guard's one visible surface.
 *
 * ONE COMPOSITE, ONE CONTROL. The status line, `Approve <command label>`,
 * `Back to Review` and the suppression button are one focus-within /
 * pointer-within composite: moving among its children does not return the
 * committed canvas, and the return happens only when focus AND pointer have
 * both left, or Escape is handled here. There is exactly one actionable control
 * per candidate, its accessible name states the COMMIT rather than the
 * audition, and there is no control labelled "Preview" — AX33 §3.5 requires the
 * press that resolves a decision to carry the action in its name.
 *
 * PRESENTATIONAL ONLY. This component owns no evidence, no evaluator, no store
 * read and no commit. It receives already-decided props and calls back. That is
 * what lets the controller's tests drive every branch and lets this file's own
 * tests be about roles, names, focus and gesture semantics.
 *
 * NOT AN ALERT. `role="alert"` would interrupt a screen-reader user mid-task
 * for an advisory measurement about an edit they just made deliberately. The
 * line is an ordinary labelled group; the controller writes any announcement
 * into cr1's single preview channel.
 *
 * TOUCH. The first tap on `Approve …` stages the preview and nothing else; a
 * second tap on the same still-current control commits. A staged preview that
 * drifts is dropped by the controller, and the next tap starts again at
 * audition. No swipe, fling, drag or long press resolves anything.
 */
import { useCallback, useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';

import {
  EDITOR_GUARD_COPY_V1,
  editorGuardApproveLabelV1,
  editorGuardStagedLineV1,
  editorGuardSuppressLabelV1,
} from './EditorGuardLine.copy';
import type { EditorGuardLineCodeV1 } from './editorGuardTypes';

export interface EditorGuardOfferPropsV1 {
  /** The shipped command's own History label. Never retyped by this file. */
  readonly commandLabel: string;
  /** True once the candidate is showing on the canvas. */
  readonly staged: boolean;
}

export interface EditorGuardLinePropsV1 {
  /** `Guard · <measured clause>`, or the not-measured line. Never empty. */
  readonly statusText: string;
  /** Expanded measurement detail, already rendered by the evaluator. */
  readonly detail?: readonly string[];
  /** Present only when a candidate passed every gate in §3.5. */
  readonly offer?: EditorGuardOfferPropsV1 | null;
  /** Why there is no control, when there is a reason worth stating. */
  readonly refusalText?: string | null;
  /** The condition this line is about; absent when there is nothing to suppress. */
  readonly suppressibleCode?: EditorGuardLineCodeV1 | null;
  /** True when at least one suppression row is live. */
  readonly suppressionsActive?: boolean;
  readonly onStage?: () => void;
  readonly onCommit?: () => void;
  readonly onReturn?: () => void;
  readonly onSuppress?: (code: EditorGuardLineCodeV1) => void;
  readonly onClearSuppressions?: () => void;
  /** A commit is in flight; the control stays mounted and stops resolving. */
  readonly busy?: boolean;
}

const STATUS_CLASS = 'text-[12px] leading-5 text-primary';
const DETAIL_CLASS = 'text-[11px] leading-4 text-secondary';
const BUTTON_CLASS = 'btn btn-quiet focus-ring mo-press min-h-11 rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium text-primary hover:bg-button-fill-hover';

export function EditorGuardLine(props: EditorGuardLinePropsV1): ReactNode {
  const offer = props.offer ?? null;
  const containerRef = useRef<HTMLDivElement | null>(null);
  // A touch that has not yet staged must audition, not resolve. The ref is per
  // control instance and is cleared whenever the offer stops being staged.
  const touchAuditionRef = useRef(false);

  const leaveComposite = useCallback((next: Node | null) => {
    const container = containerRef.current;
    if (!container || (next && container.contains(next))) return;
    touchAuditionRef.current = false;
    props.onReturn?.();
  }, [props]);

  const stage = useCallback(() => {
    if (props.busy) return;
    props.onStage?.();
  }, [props]);

  const approvePointerDown = useCallback((event: PointerEvent<HTMLButtonElement>) => {
    if (event.pointerType !== 'touch') return;
    if (offer?.staged) return;
    // First tap: audition only. The click this pointerdown produces is
    // swallowed below, so one tap can never resolve a decision.
    touchAuditionRef.current = true;
    stage();
  }, [offer?.staged, stage]);

  const approveClick = useCallback(() => {
    if (props.busy) return;
    if (touchAuditionRef.current) {
      touchAuditionRef.current = false;
      return;
    }
    if (!offer?.staged) {
      // A click with no prior hover or focus (synthetic input, a programmatic
      // activation) stages rather than commits: the operator must have seen
      // the pixels before they can approve them.
      stage();
      return;
    }
    props.onCommit?.();
  }, [offer?.staged, props, stage]);

  const onKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    // Scoped to this composite. No document or window listener is added, and
    // the canvas tool key owner stays authoritative.
    // `isComposing` is not on React's synthetic keyboard event; the native one
    // carries it, and `keyCode === 229` is the older IME signal. Reading the
    // synthetic field alone would silently let every composition through.
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.key !== 'Escape' || event.repeat) return;
    if (!offer?.staged) return;
    event.preventDefault();
    event.stopPropagation();
    touchAuditionRef.current = false;
    props.onReturn?.();
  }, [offer?.staged, props]);

  return (
    <div
      aria-label="Guard"
      className="flex flex-col gap-1 rounded border border-border bg-panel p-2"
      onBlur={(event) => leaveComposite(event.relatedTarget)}
      onKeyDown={onKeyDown}
      onPointerLeave={(event) => leaveComposite(event.relatedTarget as Node | null)}
      ref={containerRef}
      role="group"
    >
      <p className={STATUS_CLASS}>
        {offer?.staged ? editorGuardStagedLineV1(offer.commandLabel) : props.statusText}
      </p>
      {(props.detail ?? []).map((line) => (
        <p className={DETAIL_CLASS} key={line}>{line}</p>
      ))}
      {props.refusalText ? <p className={DETAIL_CLASS}>{props.refusalText}</p> : null}
      <p className={DETAIL_CLASS}>{EDITOR_GUARD_COPY_V1.authorityDisclosure}</p>
      {offer ? (
        <div className="flex flex-wrap gap-2">
          <button
            className={BUTTON_CLASS}
            onClick={approveClick}
            onFocus={stage}
            onPointerDown={approvePointerDown}
            onPointerEnter={stage}
            type="button"
          >
            {editorGuardApproveLabelV1(offer.commandLabel)}
          </button>
          {offer.staged ? (
            <button className={BUTTON_CLASS} onClick={() => props.onReturn?.()} type="button">
              {EDITOR_GUARD_COPY_V1.backToReview}
            </button>
          ) : null}
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {props.suppressibleCode ? (
          <button
            className={BUTTON_CLASS}
            onClick={() => props.onSuppress?.(props.suppressibleCode as EditorGuardLineCodeV1)}
            type="button"
          >
            {editorGuardSuppressLabelV1(props.suppressibleCode)}
          </button>
        ) : null}
        {props.suppressionsActive ? (
          <button className={BUTTON_CLASS} onClick={() => props.onClearSuppressions?.()} type="button">
            {EDITOR_GUARD_COPY_V1.clearSuppressions}
          </button>
        ) : null}
      </div>
    </div>
  );
}
