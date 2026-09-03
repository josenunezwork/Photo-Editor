import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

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
  readonly onAudition?: () => void;
  readonly onCommit: () => void;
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
 */
export function AgentCanvasReplyControls({
  frameGroups,
  identity,
  onReturnToReview,
  primaryAction,
  secondaryAction,
  selectedFrameId,
  status,
  triggerAccessibleName,
}: {
  readonly frameGroups: readonly AgentCanvasReplyFrameGroup[];
  /** The caller's identity/summary slot; the strip fixes no summary of its own. */
  readonly identity?: ReactNode;
  readonly onReturnToReview: () => void;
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
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
    flatFrames.find((frame) => frame.id === id)?.onCommit();
  }, [flatFrames]);

  const step = useCallback((delta: number) => {
    if (flatFrames.length === 0) return;
    const index = flatFrames.findIndex((frame) => frame.id === activeFrameId);
    const next = flatFrames[(Math.max(index, 0) + delta + flatFrames.length) % flatFrames.length]!;
    auditionFrame(next.id);
  }, [activeFrameId, auditionFrame, flatFrames]);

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
              aria-selected={selectedFrameId === frame.id}
              className={`focus-ring flex min-h-11 cursor-default items-center gap-2 rounded px-2 text-[13px] ${
                activeFrameId === frame.id ? 'bg-hover text-primary' : 'text-secondary'
              }`}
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
        if (event.key !== 'Escape' || open) return;
        // Escape here means "stop showing this frame and return to review".
        // It never rejects, revises, stops, closes the workspace, or undoes.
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
        aria-label={triggerAccessibleName}
        className="focus-ring flex min-h-11 min-w-0 flex-1 items-center rounded border border-border bg-panel-raised px-3 text-[13px] text-primary transition-colors duration-150 ease-pro hover:bg-hover"
        data-agent-canvas-reply-trigger="true"
        onClick={() => setOpen((current) => !current)}
        ref={triggerRef}
        type="button"
      >
        <span className="min-w-0 truncate">{triggerLabel}</span>
      </button>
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
          <button
            className="focus-ring min-h-11 min-w-11 shrink-0 rounded border border-border bg-panel-raised px-3 text-[13px] text-primary transition-colors duration-150 ease-pro hover:bg-hover"
            data-agent-canvas-reply-back="true"
            onClick={onReturnToReview}
            type="button"
          >
            {AGENT_CANVAS_REPLY_BACK_TO_REVIEW_COPY}
          </button>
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
          {status === 'failed' ? AGENT_CANVAS_REPLY_FAILURE_COPY : AGENT_CANVAS_REPLY_DETAIL_COPY}
        </p>
      )}
    </div>
  );

  return peekActive && peekHost ? createPortal(body, peekHost) : body;
}
