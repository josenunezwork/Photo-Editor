import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

import {
  CriticFrameVoices,
  type CanvasReplyMeasuredFrameV1,
} from '@/ui/automation/agentRun/workspace/CriticFrameVoices';
import { useAgentWorkspacePeek } from '@/ui/automation/agentRun/workspace/AgentWorkspacePeekContext';
import {
  AGENT_CANVAS_REPLY_BACK_TO_REVIEW_COPY,
  AGENT_CANVAS_REPLY_BUSY_COPY,
  AGENT_CANVAS_REPLY_DETAIL_COPY,
  AGENT_CANVAS_REPLY_FAILURE_COPY,
  AGENT_CANVAS_REPLY_FRAMES_LABEL_COPY,
  AGENT_CANVAS_REPLY_RESHOW_COPY,
  AGENT_CANVAS_REPLY_TRIGGER_COPY,
} from '@/ui/automation/agentRun/workspace/copy';

export const AGENT_CANVAS_REPLY_FRAMES_LISTBOX_ID = 'agent-canvas-reply-frames';

/**
 * CR8 § 3.2 — where the critics' readings for the displayed frame render.
 *
 * One id, because there is one displayed frame: the host points the displayed
 * option's `aria-describedby` here, so a screen reader hears the reading with
 * the option rather than as a stray paragraph elsewhere on the page.
 */
export const AGENT_CANVAS_REPLY_CRITIC_DESCRIPTION_ID = 'agent-canvas-reply-frame-critics';

export type AgentCanvasReplyStatus = 'idle' | 'busy' | 'showing' | 'failed';

/**
 * One frame the canvas can be showing.
 *
 * `onAudition` runs when the option merely becomes active (arrow keys, hover):
 * it may change the displayed frame and nothing else. `onCommit` runs when the
 * person selects it. Neither ever approves, keeps, or applies an edit — that
 * separation is what makes hover and focus safe here.
 */
export interface AgentCanvasReplyFrameDescriptor {
  readonly id: string;
  readonly label: string;
  /** Optional still for a frame that is not the live canvas (CR3, CR4, CR5). */
  readonly thumbnailUrl?: string;
  /**
   * A frame the person may still look at but may never choose.
   *
   * It is rendered and announced (`aria-disabled`), arrow navigation steps
   * over it, and `onCommit` is never called for it — by pointer, by Enter, or
   * by Space. A caller uses this to disclose a boundary in place rather than
   * accepting the selection and refusing inside its own callback, because a
   * refusal that happens after the press looks to the person like a broken
   * control.
   */
  readonly disabled?: boolean;
  readonly onAudition?: () => void;
  readonly onCommit: () => void;
}

/** The default press a hold must outlast before it auditions anything. */
export const AGENT_CANVAS_REPLY_HOLD_DELAY_MS = 250;

/**
 * A press-and-hold audition on the host's trigger, offered by one group.
 *
 * A hold shows a frame and stops there. It never opens the listbox, never
 * commits, never approves, and never resolves anything — AX33 §3.5: a captured
 * release resolves no decision, so this affordance can only ever *display*.
 * Every way a press can end — pointerup, pointercancel, lost capture, blur,
 * the tab going hidden, keyup, unmount — calls `onHoldEnd` exactly once, so
 * the caller can restore current pixels from one place.
 */
export interface AgentCanvasReplyFrameGroupHold {
  /** Which of the group's frames the hold shows; defaults to the first. */
  readonly frameId?: string;
  /** Defaults to `AGENT_CANVAS_REPLY_HOLD_DELAY_MS`. */
  readonly delayMs?: number;
  readonly onHoldStart: (frame: AgentCanvasReplyFrameDescriptor) => void;
  readonly onHoldEnd: () => void;
}

/**
 * One labelled button a group may mount beside the chip, scoped to that
 * group's currently selected frame.
 *
 * The host owns the rendering and nothing else: the label, the sentence, the
 * enabled state and what a press means all belong to the group. That split is
 * what lets a caller run a two-press confirmation here without the host
 * learning what is being confirmed. `onInvoke` receives the group's selected
 * frame, and the host refuses to invoke at all when the selection is not one
 * of this group's frames — a group action always acts on something the person
 * has chosen inside that group.
 */
export interface AgentCanvasReplyFrameGroupAction {
  readonly label: string;
  /** A sentence rendered beside the button and read as its description. */
  readonly description?: string;
  readonly disabled?: boolean;
  readonly onInvoke: (frame: AgentCanvasReplyFrameDescriptor) => void;
  /** The button lost focus. What that means is the group's decision. */
  readonly onDismiss?: () => void;
}

/**
 * A caller's ordered frames, rendered as one `role="group"` inside the single
 * listbox. CR1 contributes the first group; the strength rail, the run-history
 * filmstrip, and the refusal fan append their own. A later lane adds a group —
 * it never changes this host's button/listbox semantics, and it never makes
 * focus or hover select a commit.
 */
export interface AgentCanvasReplyFrameGroup {
  readonly id: string;
  readonly label: string;
  readonly frames: readonly AgentCanvasReplyFrameDescriptor[];
  /** At most one group owns the trigger's hold; the first that offers one. */
  readonly hold?: AgentCanvasReplyFrameGroupHold;
  readonly action?: AgentCanvasReplyFrameGroupAction;
}

/**
 * A labelled control the phone peek strip renders. It is deliberately NOT
 * rendered on the desktop column: there the review card already owns the one
 * approval control, and this host is the chip-and-listbox twin only.
 */
export interface AgentCanvasReplyAction {
  readonly label: string;
  readonly onActivate: () => void;
}

/**
 * The accessible twin of the Canvas chip, and the program's single on-canvas
 * chip-and-listbox host.
 *
 * The chip CanvasView draws is visual only — `aria-hidden`, `pointer-events-none`,
 * never focusable — because the eager Canvas must not learn Agent copy, icons,
 * or components. Everything a keyboard or screen-reader user needs lives here,
 * in the lazy Agent tree, at the same decision seam.
 *
 * On a phone this portals into the Shell's peek host, so it is a sibling of the
 * review subtree rather than a descendant: in peek that subtree is `inert`, and
 * a control inside it would be a focus trap with no way out.
 *
 * The two presentations are deliberately not the same shape. On the desktop
 * column it is the chip trigger, its listbox, and the uncommitted-frame
 * sentence — §5.2's focusable twin, and nothing else. The three-control strip
 * — caller-supplied primary, fixed `Back to Review`, optional third — belongs
 * to effective phone peek alone (§4.3), because peek takes the whole review
 * column out of the tree and something has to stand in for it. Rendering that
 * primary on desktop too would put a second approval control on a card that
 * already has one, and this program adds no second consent surface.
 *
 * Nothing here approves by hover, focus, or gesture. The primary action fires
 * only through browser-native activation of its focused button, and the frame
 * chip's own native Enter opens the listbox instead.
 *
 * Three affordances a group may ask for, all of them generic — the host knows
 * what a hold, a button and an unselectable option are, and nothing about what
 * any caller means by them:
 *
 * 1. `hold` — press and hold the trigger past 250 ms and the group's nominated
 *    frame is shown for as long as the press lasts. It auditions and stops:
 *    no click, no commit, no approval (AX33 §3.5).
 * 2. `action` — one labelled button beside the chip, scoped to the group's
 *    selected frame. Rendered in both presentations, because it acts on a
 *    frame rather than on the review, so it is not a second consent control.
 * 3. `disabled` on a frame — shown, announced, stepped over by the arrows, and
 *    never committed.
 */
export function AgentCanvasReplyControls({
  detail,
  frameGroups,
  frameMeasurements,
  identity,
  onReturnToReview,
  primaryAction,
  secondaryAction,
  selectedFrameId,
  status,
  triggerAccessibleName,
}: {
  /**
   * CR4-mount — the desktop sentence, when the caller's seat is not a pending
   * proposal. Omitted, the host keeps CR1's own two sentences, which describe
   * an uncommitted view that Approve still has to resolve.
   */
  readonly detail?: string;
  readonly frameGroups: readonly AgentCanvasReplyFrameGroup[];
  /**
   * CR8 § 3.2 — per-frame critic evidence, keyed by the `frameId` above.
   *
   * The registering lane owns supplying it, because the reading must describe
   * the speculative document its frame displays and only that lane holds it.
   * Absent or empty, the critics render nothing at all: measurement is a thing
   * a caller opts into by having measured, never something this host captures
   * on its behalf.
   */
  readonly frameMeasurements?: readonly CanvasReplyMeasuredFrameV1[];
  /** The caller's identity/summary slot; the strip fixes no summary of its own. */
  readonly identity?: ReactNode;
  /**
   * Release the frame and go back to the review that owns it, or `null` when
   * there is no review to go back to.
   *
   * `null` is CR4-mount's seat (north-star § 11.21): the host is showing a
   * committed run-history group and nothing is pending, so the strip's fixed
   * second control is ABSENT rather than rendered over a no-op, and Escape
   * leaves the host alone instead of pretending to close something.
   */
  readonly onReturnToReview: (() => void) | null;
  readonly primaryAction: AgentCanvasReplyAction;
  /** An optional third control. The return control's label is fixed here. */
  readonly secondaryAction?: AgentCanvasReplyAction;
  readonly selectedFrameId: string;
  readonly status: AgentCanvasReplyStatus;
  readonly triggerAccessibleName: string;
}) {
  const { effectiveSheetMode, peekHost } = useAgentWorkspacePeek();
  const [open, setOpen] = useState(false);
  const [activeFrameId, setActiveFrameId] = useState(selectedFrameId);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listboxRef = useRef<HTMLDivElement>(null);
  const peekActive = effectiveSheetMode === 'peek' && peekHost !== null;

  const flatFrames = useMemo(
    () => frameGroups.flatMap((group) => group.frames),
    [frameGroups],
  );

  useEffect(() => {
    if (!open) setActiveFrameId(selectedFrameId);
  }, [open, selectedFrameId]);

  useEffect(() => {
    if (open) listboxRef.current?.focus({ preventScroll: true });
  }, [open]);

  const closeListbox = useCallback(() => {
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  }, []);

  const auditionFrame = useCallback((id: string) => {
    setActiveFrameId(id);
    flatFrames.find((frame) => frame.id === id)?.onAudition?.();
  }, [flatFrames]);

  const commitFrame = useCallback((id: string) => {
    const frame = flatFrames.find((candidate) => candidate.id === id);
    // A disabled frame is not a failed commit, it is not a commit at all: the
    // listbox stays open on the option whose own label says why.
    if (frame === undefined || frame.disabled === true) return;
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
    frame.onCommit();
  }, [flatFrames]);

  const step = useCallback((delta: number) => {
    if (flatFrames.length === 0) return;
    const from = Math.max(flatFrames.findIndex((frame) => frame.id === activeFrameId), 0);
    // Step over disabled frames instead of landing on one, and stop after a
    // full lap so an all-disabled group cannot spin here.
    for (let hop = 1; hop <= flatFrames.length; hop += 1) {
      const raw = from + delta * hop;
      const next = flatFrames[((raw % flatFrames.length) + flatFrames.length) % flatFrames.length]!;
      if (next.disabled === true) continue;
      auditionFrame(next.id);
      return;
    }
  }, [activeFrameId, auditionFrame, flatFrames]);

  // ---- Press and hold on the trigger (one group owns it) -------------------

  const holdTarget = useMemo(() => {
    const group = frameGroups.find((candidate) => candidate.hold !== undefined);
    const hold = group?.hold;
    if (group === undefined || hold === undefined) return null;
    const frame = hold.frameId === undefined
      ? group.frames[0]
      : group.frames.find((candidate) => candidate.id === hold.frameId);
    return frame === undefined ? null : { frame, hold };
  }, [frameGroups]);

  const holdTargetRef = useRef(holdTarget);
  const holdTimerRef = useRef<number | null>(null);
  const holdPointerRef = useRef<number | null>(null);
  /** The hold that is actually showing, so its own `onHoldEnd` is the one run. */
  const inFlightHoldRef = useRef<AgentCanvasReplyFrameGroupHold | null>(null);
  /** A hold happened, so the activation that follows this press is not a click. */
  const heldRef = useRef(false);
  const keyPressRef = useRef(false);

  useEffect(() => { holdTargetRef.current = holdTarget; }, [holdTarget]);

  const endHold = useCallback(() => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    const pointerId = holdPointerRef.current;
    holdPointerRef.current = null;
    const inFlight = inFlightHoldRef.current;
    inFlightHoldRef.current = null;
    // Exactly once: whichever release path arrives first clears the in-flight
    // hold, and the ones behind it find nothing left to end.
    if (inFlight === null) return;
    if (pointerId !== null) {
      try {
        triggerRef.current?.releasePointerCapture?.(pointerId);
      } catch {
        // The pointer is already gone; releasing it is a courtesy, not a step.
      }
    }
    inFlight.onHoldEnd();
  }, []);

  const beginHold = useCallback((pointerId: number | null) => {
    if (holdTargetRef.current === null) return;
    if (holdTimerRef.current !== null || inFlightHoldRef.current !== null) return;
    heldRef.current = false;
    holdPointerRef.current = pointerId;
    holdTimerRef.current = window.setTimeout(() => {
      holdTimerRef.current = null;
      const target = holdTargetRef.current;
      if (target === null) return;
      heldRef.current = true;
      inFlightHoldRef.current = target.hold;
      target.hold.onHoldStart(target.frame);
    }, holdTargetRef.current.hold.delayMs ?? AGENT_CANVAS_REPLY_HOLD_DELAY_MS);
  }, []);

  useEffect(() => {
    const onVisibilityChange = (): void => {
      if (document.visibilityState === 'hidden') endHold();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    // Unmounting mid-hold would otherwise strand the audition's pixels on the
    // canvas, where they read as the current document.
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      endHold();
    };
  }, [endHold]);

  const onTriggerPointerDown = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    if (holdTargetRef.current === null) return;
    try {
      // Capture here, not when the delay elapses: an uncaptured trigger never
      // sees the release of a press that wandered off it, and a hold nobody
      // ends leaves audition pixels standing in for the document.
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // Pointer capture is a browser enhancement; jsdom does not implement it.
    }
    beginHold(event.pointerId);
  }, [beginHold]);

  const onTriggerKeyDown = useCallback((event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (holdTargetRef.current === null) return;
    if (event.key !== ' ' && event.key !== 'Enter') return;
    // Suppress native activation for the whole press: Enter would otherwise
    // open the listbox on the first keydown, so no key could ever be *held*.
    event.preventDefault();
    if (event.repeat || keyPressRef.current) return;
    keyPressRef.current = true;
    beginHold(null);
  }, [beginHold]);

  const onTriggerKeyUp = useCallback((event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (!keyPressRef.current) return;
    if (event.key !== ' ' && event.key !== 'Enter') return;
    keyPressRef.current = false;
    const held = heldRef.current;
    heldRef.current = false;
    endHold();
    // A press shorter than the delay is the click it always was.
    if (!held) setOpen((current) => !current);
  }, [endHold]);

  const onTriggerBlur = useCallback(() => {
    keyPressRef.current = false;
    heldRef.current = false;
    endHold();
  }, [endHold]);

  const onTriggerClick = useCallback(() => {
    // The activation that trails a completed hold is the tail of the press,
    // not a separate press. It opens nothing.
    if (heldRef.current) {
      heldRef.current = false;
      return;
    }
    setOpen((current) => !current);
  }, []);

  // ---- Group-scoped actions ------------------------------------------------

  const groupActions = useMemo(
    () => frameGroups.flatMap((group) => {
      const action = group.action;
      if (action === undefined) return [];
      const frame = group.frames.find((candidate) => candidate.id === selectedFrameId);
      return [{ action, frame, group }];
    }),
    [frameGroups, selectedFrameId],
  );

  // ---- CR8 critic voices for the one displayed frame -----------------------

  // While the listbox is open the canvas is showing the ACTIVE option — that is
  // what arrowing auditions — so the readings follow it. Closed, the displayed
  // frame is the selected one. Either way it is exactly one frame (§ 3.2).
  const displayedFrameId = open ? activeFrameId : selectedFrameId;
  const criticFrames = useMemo(() => {
    if (frameMeasurements === undefined || frameMeasurements.length === 0) return null;
    if (!frameMeasurements.some((frame) => frame.frameId === displayedFrameId)) return null;
    const group = frameGroups.find(
      (candidate) => candidate.frames.some((frame) => frame.id === displayedFrameId),
    );
    return group === undefined ? null : group.frames;
  }, [displayedFrameId, frameGroups, frameMeasurements]);

  const triggerLabel = status === 'showing'
    ? AGENT_CANVAS_REPLY_TRIGGER_COPY
    : status === 'busy'
      ? AGENT_CANVAS_REPLY_BUSY_COPY
      : AGENT_CANVAS_REPLY_RESHOW_COPY;

  const frames = (
    <div
      aria-activedescendant={`agent-canvas-reply-frame-${activeFrameId}`}
      aria-label={AGENT_CANVAS_REPLY_FRAMES_LABEL_COPY}
      className="absolute bottom-full left-0 z-10 mb-1 w-[min(320px,calc(100vw-32px))] rounded border border-border bg-panel-raised p-1 shadow-xl shadow-black/40"
      id={AGENT_CANVAS_REPLY_FRAMES_LISTBOX_ID}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          // The listbox owns Escape while it is open. It must not also close
          // the preview, reject, revise, stop, or close the workspace.
          event.preventDefault();
          event.stopPropagation();
          closeListbox();
          return;
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          step(event.key === 'ArrowDown' ? 1 : -1);
          return;
        }
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          event.stopPropagation();
          commitFrame(activeFrameId);
        }
      }}
      ref={listboxRef}
      role="listbox"
      tabIndex={-1}
    >
      {frameGroups.map((group) => (
        <div aria-label={group.label} key={group.id} role="group">
          <p className="px-2 pb-0.5 pt-1.5 text-[11px] uppercase tracking-wide text-muted">{group.label}</p>
          {group.frames.map((frame) => (
            <div
              aria-describedby={criticFrames !== null && frame.id === displayedFrameId
                ? AGENT_CANVAS_REPLY_CRITIC_DESCRIPTION_ID
                : undefined}
              aria-disabled={frame.disabled === true}
              aria-selected={selectedFrameId === frame.id}
              className={`focus-ring flex min-h-11 cursor-default items-center gap-2 rounded px-2 text-[13px] ${
                activeFrameId === frame.id ? 'bg-hover text-primary' : 'text-secondary'
              } ${frame.disabled === true ? 'opacity-60' : ''}`}
              id={`agent-canvas-reply-frame-${frame.id}`}
              key={frame.id}
              onClick={() => commitFrame(frame.id)}
              onPointerEnter={() => auditionFrame(frame.id)}
              role="option"
            >
              {frame.thumbnailUrl ? (
                <img alt="" aria-hidden="true" className="h-8 w-8 shrink-0 rounded border border-border object-cover" src={frame.thumbnailUrl} />
              ) : null}
              <span className="min-w-0 truncate">{frame.label}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );

  const body = (
    <div
      className={peekActive
        // No fixed height: the strip is as tall as its own content, and the
        // Shell measures whatever that turns out to be at this zoom and width.
        ? 'relative flex w-full flex-wrap items-center gap-2 border-t border-strong px-3 py-3'
        : 'relative mt-3 flex flex-wrap items-center gap-2'}
      data-agent-canvas-reply-controls="true"
      data-agent-canvas-reply-status={status}
      // Editor shortcuts yield inside the workspace boundary; the marker has to
      // travel with the portal, since ownership is decided by DOM ancestry.
      data-automation-workspace-host="true"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || open || onReturnToReview === null) return;
        // Escape here means "stop showing this frame and return to review".
        // It never rejects, revises, stops, closes the workspace, or undoes.
        // With no review to return to it is not this host's key at all, and
        // swallowing it would take Escape away from whatever else owns it.
        event.preventDefault();
        event.stopPropagation();
        onReturnToReview();
      }}
    >
      {open ? frames : null}
      {identity ? <div className="min-w-0 basis-full text-[12px] text-muted">{identity}</div> : null}
      <button
        aria-controls={AGENT_CANVAS_REPLY_FRAMES_LISTBOX_ID}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label={`${triggerLabel} — ${triggerAccessibleName}`}
        className="focus-ring flex min-h-11 min-w-0 flex-1 items-center rounded border border-border bg-panel-raised px-3 text-[13px] text-primary transition-colors duration-150 ease-pro hover:bg-hover"
        data-agent-canvas-reply-trigger="true"
        onBlur={onTriggerBlur}
        onClick={onTriggerClick}
        onKeyDown={onTriggerKeyDown}
        onKeyUp={onTriggerKeyUp}
        onLostPointerCapture={endHold}
        onPointerCancel={endHold}
        onPointerDown={onTriggerPointerDown}
        onPointerUp={endHold}
        ref={triggerRef}
        type="button"
      >
        <span className="min-w-0 truncate">{triggerLabel}</span>
      </button>
      {groupActions.map(({ action, frame, group }) => {
        const unavailable = frame === undefined || action.disabled === true;
        return (
          <div className="flex w-full flex-wrap items-center gap-2" key={group.id}>
            {action.description === undefined ? null : (
              <p
                className="w-full text-[12px] leading-5 text-muted"
                id={`agent-canvas-reply-action-detail-${group.id}`}
              >
                {action.description}
              </p>
            )}
            <button
              aria-describedby={action.description === undefined
                ? undefined
                : `agent-canvas-reply-action-detail-${group.id}`}
              aria-disabled={unavailable}
              // The action is in the name and the group is the context, so the
              // press announces what it does and what it does it to.
              aria-label={`${action.label} — ${group.label}`}
              className={`focus-ring min-h-11 min-w-11 shrink-0 rounded border border-border bg-panel-raised px-3 text-[13px] text-primary transition-colors duration-150 ease-pro hover:bg-hover ${
                unavailable ? 'opacity-60' : ''
              }`}
              data-agent-canvas-reply-group-action="true"
              onBlur={() => { action.onDismiss?.(); }}
              onClick={() => {
                if (frame === undefined || action.disabled === true) return;
                action.onInvoke(frame);
              }}
              type="button"
            >
              {action.label}
            </button>
          </div>
        );
      })}
      {/*
        The three-control strip is PEEK-ONLY (§4.3). On the desktop column the
        review card already carries the one approval control, and a second
        Approve beside it would be a duplicate consent surface — the exact
        thing this program must not add. There the twin is the chip and its
        listbox alone (§5.2); `Committed canvas` and Escape are how the frame
        is released, and Approve stays where it has always been.
      */}
      {peekActive ? (
        <>
          <button
            className="focus-ring min-h-11 min-w-11 shrink-0 rounded border border-action-border bg-action px-3 text-[13px] font-semibold text-white ring-1 ring-inset ring-action-border transition-colors duration-150 ease-pro hover:bg-action-hover"
            data-agent-canvas-reply-primary="true"
            onClick={primaryAction.onActivate}
            type="button"
          >
            {primaryAction.label}
          </button>
          {/*
            The fixed second control, present only while a review is pending.
            CR4-mount's run-history seat passes `null` (north-star § 11.21):
            there is nothing to go back to, and a control that returns to
            nowhere is worse than no control at all.
          */}
          {onReturnToReview === null ? null : (
            <button
              className="focus-ring min-h-11 min-w-11 shrink-0 rounded border border-border bg-panel-raised px-3 text-[13px] text-primary transition-colors duration-150 ease-pro hover:bg-hover"
              data-agent-canvas-reply-back="true"
              onClick={onReturnToReview}
              type="button"
            >
              {AGENT_CANVAS_REPLY_BACK_TO_REVIEW_COPY}
            </button>
          )}
          {secondaryAction ? (
            <button
              className="focus-ring min-h-11 min-w-11 shrink-0 rounded border border-border bg-panel-raised px-3 text-[13px] text-primary transition-colors duration-150 ease-pro hover:bg-hover"
              data-agent-canvas-reply-secondary="true"
              onClick={secondaryAction.onActivate}
              type="button"
            >
              {secondaryAction.label}
            </button>
          ) : null}
        </>
      ) : null}
      {peekActive ? null : (
        <p className="w-full text-[12px] leading-5 text-muted">
          {detail ?? (status === 'failed'
            ? AGENT_CANVAS_REPLY_FAILURE_COPY
            : AGENT_CANVAS_REPLY_DETAIL_COPY)}
        </p>
      )}
      {/*
        CR8's one mount (§ 3.2). It lives OUTSIDE the listbox on purpose: its
        suggestions are buttons, and a button inside a `role="option"` is
        neither. It changes nothing about the trigger, the listbox, the frame
        groups, or `onAudition` / `onCommit` — it only calls the descriptors the
        registering lane already published.
      */}
      {criticFrames === null || frameMeasurements === undefined ? null : (
        <CriticFrameVoices
          descriptionId={AGENT_CANVAS_REPLY_CRITIC_DESCRIPTION_ID}
          displayedFrameId={displayedFrameId}
          frames={criticFrames}
          measurements={frameMeasurements}
        />
      )}
    </div>
  );

  return peekActive && peekHost ? createPortal(body, peekHost) : body;
}
