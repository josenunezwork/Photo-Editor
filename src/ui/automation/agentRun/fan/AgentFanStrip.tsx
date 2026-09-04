import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';

import { AUTOMATION_CORE_BUDGETS, digestCanonicalJson } from '@/lib/automation/core/index';
import { buildAgentDocumentGraphV1 } from '@/lib/automation/agent/agentDocumentGraph';
import { buildAgentObservationV1 } from '@/lib/automation/agent/review/agentObservation';
import {
  resolveAgentFanCandidateV1,
  type AgentFanRefusalPresentationV1,
} from '@/lib/automation/agent/local/agentFanCandidates';
import type { AutomationCanvasActions } from '@/lib/automation/agent/canvasPort';
import type { AutomationEditorStatus } from '@/lib/automation/recipe/status';
import type { AutomationRuntime } from '@/lib/automation/recipe/runtime';
import type {
  TransientDocumentPreviewActionResult,
  TransientDocumentPreviewRequest,
} from '@/lib/shell/transientDocumentPreview';
import type { Document as EditorDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useAutomationRuntime } from '@/automationRuntime/useAutomationRuntime';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { AgentCanvasReplyControls } from '@/ui/automation/agentRun/proposal/AgentCanvasReplyControls';
import { useAgentWorkspacePeek } from '@/ui/automation/agentRun/workspace/AgentWorkspacePeekContext';
import {
  transientCanvasMarkHoverAuditionsV1,
  transientCanvasMarkPressActivatesV1,
} from '@/ui/canvas/overlay/transientCanvasMarkPainters';

import {
  AGENT_CANVAS_REPLY_APPROVE_COPY,
  AGENT_CANVAS_REPLY_VERB_CANCEL_COPY,
  AGENT_FAN_BODY_COPY,
  AGENT_FAN_EMPTY_BODY_COPY,
  AGENT_FAN_GROUP_LABEL,
  AGENT_FAN_OCCUPIED_COPY,
  AGENT_FAN_UNAVAILABLE_COPY,
  agentFanApproveLabelV1,
  agentFanArmedCaptionV1,
  agentFanAuditionCaptionV1,
  agentFanKeptCopyV1,
  agentFanPreviewLabelV1,
  agentFanStaleCopyV1,
} from './agentFanCopy';
import {
  auditionAgentFanCandidateV1,
  commitAgentFanCandidateV1,
  type AgentFanAdmittedFrameV1,
} from './agentFanSession';

/** The digest domain for one fan activation's action identity. */
export const AGENT_FAN_ACTION_DIGEST_DOMAIN_V1 = 'gimpshop.agent-fan-activation.v1';

/**
 * CR5a — the fan strip: two to four shipped options beneath an unchanged
 * refusal (`.codex/cr5-the-fan.md` §3.1, §4, §5.1).
 *
 * It is a radiogroup, not a menu of commands. Moving through it — arrow keys,
 * Home/End, focus, a mouse or pen hover — only ever changes which option the
 * canvas is showing. Applying one is a separate, labelled activation of an
 * option that is ALREADY showing: Enter or a click on the current option, the
 * `Approve` button beside it, or, on a coarse pointer, a second tap on the same
 * option. A first tap can only audition, which is what makes the desktop
 * control the exact twin of the phone pair (AX33 §3.5).
 *
 * The component decides nothing and holds nothing. It renders what the
 * controller resolved and calls back; the lease, the source witness, the
 * checked executor and the one-commit rule all live above it.
 *
 * Two browser-measured rules are inherited from CR6's findings region, because
 * they are properties of touch rather than of that feature:
 *
 * - The hover audition rides `pointermove`, never `pointerenter`. A tap leaves
 *   a phantom mouse cursor behind, and an enter-driven audition under it would
 *   turn a genuine first tap into the pair's second gesture.
 * - A blur while this column is `inert` is the product's own doing (peek takes
 *   the column out of the tree), not a request to stop looking.
 */
export interface AgentFanStripCandidateV1 {
  readonly id: string;
  readonly label: string;
}

export interface AgentFanStripProps {
  readonly candidates: readonly AgentFanStripCandidateV1[];
  readonly activeCandidateId: string | null;
  /** True once this option's frame is admitted on the canvas under a lease. */
  readonly auditionReady: boolean;
  readonly busy: boolean;
  /** After the one witnessed commit the options retire; the sentence stays. */
  readonly settled: boolean;
  readonly statusMessage: string;
  readonly onAudition: (candidateId: string | null) => void;
  readonly onApprove: (candidateId: string) => void;
  readonly onCancel: () => void;
}

export function AgentFanStrip({
  candidates,
  activeCandidateId,
  auditionReady,
  busy,
  settled,
  statusMessage,
  onAudition,
  onApprove,
  onCancel,
}: AgentFanStripProps) {
  const { effectiveSheetMode, peekHost } = useAgentWorkspacePeek();
  const regionRef = useRef<HTMLElement | null>(null);
  const optionsRef = useRef<HTMLDivElement | null>(null);
  const peekActive = effectiveSheetMode === 'peek' && peekHost !== null;

  // An option that disappears under the cursor must not leave a dangling
  // audition behind it.
  useEffect(() => {
    if (activeCandidateId !== null && !candidates.some((candidate) => candidate.id === activeCandidateId))
      onAudition(null);
  }, [activeCandidateId, candidates, onAudition]);

  /** One hover ask per stay over an option; leaving resets it. */
  const askedRef = useRef<string | null>(null);
  /** The press in flight, and whether its own focus is what auditioned. */
  const pressRef = useRef<string | null>(null);
  const pressAuditionRef = useRef<string | null>(null);

  const hover = (event: ReactPointerEvent<HTMLButtonElement>, id: string): void => {
    if (busy) return;
    if (askedRef.current === id) return;
    if (!transientCanvasMarkHoverAuditionsV1(event.pointerType, event.buttons)) return;
    askedRef.current = id;
    onAudition(id);
  };

  const focusAudition = (id: string): void => {
    if (busy) return;
    if (pressRef.current === id && activeCandidateId !== id) pressAuditionRef.current = id;
    onAudition(id);
  };

  /**
   * The one place an activation may become a request.
   *
   * A first activation always auditions. Only an activation of the option that
   * is already current, already admitted, and not born of this very press is
   * the explicit approval.
   */
  const activate = (id: string): void => {
    if (busy) return;
    const bornOfThisPress = pressAuditionRef.current === id;
    pressAuditionRef.current = null;
    pressRef.current = null;
    if (!transientCanvasMarkPressActivatesV1(bornOfThisPress)) return;
    if (activeCandidateId === id && auditionReady) {
      onApprove(id);
      return;
    }
    onAudition(id);
  };

  const focusOption = (index: number): void => {
    const wrapped = ((index % candidates.length) + candidates.length) % candidates.length;
    const id = candidates[wrapped]?.id;
    if (id === undefined) return;
    const node = optionsRef.current?.querySelector<HTMLButtonElement>(
      `[data-agent-fan-candidate-id="${id}"]`,
    );
    node?.focus();
  };

  const onOptionKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number): void => {
    if (candidates.length === 0) return;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault();
      focusOption(index + 1);
      return;
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault();
      focusOption(index - 1);
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      focusOption(0);
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      focusOption(candidates.length - 1);
    }
    // Enter and Space stay the button's own native activation, which lands in
    // `activate` above. Space is never a fan shortcut of its own: with canvas
    // focus it pans, and here it is only the focused control's own key.
  };

  const onRegionKeyDown = (event: ReactKeyboardEvent<HTMLElement>): void => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    // The first Escape clears the audition and restores the canvas; a second
    // closes the fan. It never rejects, stops, or undoes anything.
    if (activeCandidateId !== null) onAudition(null);
    else onCancel();
  };

  const activeCandidate = candidates.find((candidate) => candidate.id === activeCandidateId) ?? null;
  const rovingId = activeCandidateId ?? candidates[0]?.id ?? null;

  return (
    <section
      aria-label={AGENT_FAN_GROUP_LABEL}
      className="mt-2 rounded border border-border bg-panel p-2"
      data-agent-fan-region="true"
      onBlur={(event) => {
        // One shared focus-within boundary: moving between an option and the
        // Approve button beside it must not flash-clear the preview.
        if (busy) return;
        const next = event.relatedTarget;
        if (next instanceof Node && regionRef.current?.contains(next)) return;
        // A focus loss the operator did not choose is not a departure: peek
        // marks this whole column `inert`, and the browser then blurs whatever
        // the tap had just focused.
        if (regionRef.current?.closest('[inert]')) return;
        onAudition(null);
      }}
      onKeyDown={onRegionKeyDown}
      ref={regionRef}
    >
      <p className="text-[11px] font-medium uppercase tracking-wide text-muted">
        {AGENT_FAN_GROUP_LABEL}
      </p>
      <p className="mt-1 text-[11px] leading-4 text-secondary" data-agent-fan-body="true">
        {candidates.length === 0 && !settled ? AGENT_FAN_EMPTY_BODY_COPY : AGENT_FAN_BODY_COPY}
      </p>
      <p
        aria-atomic="true"
        aria-live="polite"
        className="mt-1 text-[11px] leading-4 text-primary"
        data-agent-fan-status="true"
        role="status"
      >
        {statusMessage}
      </p>
      {candidates.length > 0 ? (
        <div
          aria-label={AGENT_FAN_GROUP_LABEL}
          className="mt-2 flex snap-x snap-mandatory gap-2 overflow-x-auto"
          data-agent-fan-options="true"
          ref={optionsRef}
          role="radiogroup"
        >
          {candidates.map((candidate, index) => {
            const active = candidate.id === activeCandidateId;
            const armed = active && auditionReady;
            return (
              <button
                aria-checked={active}
                aria-label={armed
                  ? agentFanApproveLabelV1(candidate.label)
                  : agentFanPreviewLabelV1(candidate.label)}
                className={
                  'focus-ring min-h-11 min-w-11 shrink-0 snap-start rounded border px-3 text-[12px] leading-4 '
                  + (active
                    ? 'border-accent bg-hover text-primary'
                    : 'border-border bg-panel-raised text-secondary hover:bg-hover hover:text-primary')
                }
                data-agent-fan-candidate-active={active ? 'true' : 'false'}
                data-agent-fan-candidate-id={candidate.id}
                disabled={busy}
                key={candidate.id}
                onClick={() => activate(candidate.id)}
                onFocus={() => focusAudition(candidate.id)}
                onKeyDown={(event) => onOptionKeyDown(event, index)}
                onPointerDown={() => { pressRef.current = candidate.id; }}
                onPointerLeave={() => { if (askedRef.current === candidate.id) askedRef.current = null; }}
                onPointerMove={(event) => hover(event, candidate.id)}
                role="radio"
                tabIndex={candidate.id === rovingId ? 0 : -1}
                type="button"
              >
                {candidate.label}
              </button>
            );
          })}
        </div>
      ) : null}
      {candidates.length > 0 ? (
        <div className="mt-2 flex gap-2">
          {activeCandidate && auditionReady ? (
            <button
              className="focus-ring inline-flex min-h-11 min-w-11 flex-1 items-center justify-center rounded border border-action-border bg-action px-2 text-[12px] font-medium text-white ring-1 ring-inset ring-action-border hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-45"
              data-agent-fan-approve="true"
              disabled={busy}
              onClick={() => onApprove(activeCandidate.id)}
              type="button"
            >
              {AGENT_CANVAS_REPLY_APPROVE_COPY}
            </button>
          ) : null}
          <button
            className="focus-ring inline-flex min-h-11 min-w-11 flex-1 items-center justify-center rounded border border-border bg-panel px-2 text-[12px] font-medium text-secondary hover:bg-hover hover:text-primary"
            data-agent-fan-cancel="true"
            onClick={onCancel}
            type="button"
          >
            {AGENT_CANVAS_REPLY_VERB_CANCEL_COPY}
          </button>
        </div>
      ) : null}
      {/*
        CR1's one chip host, in effective phone peek only — the same component,
        the same trigger, the same single listbox, with this surface's options
        contributed as ONE frame group.

        On the desktop column this region already IS the accessible twin of the
        canvas frame, so mounting the host there too would put a second listbox
        of the same options on screen beside them. In peek the review column is
        out of the tree, so something has to stand in for it, which is exactly
        what the strip's composition slots are for (§4.4). Selecting a frame
        there auditions; the primary control is the caller-supplied `Approve`
        and runs the same checked path as this region's own button.
      */}
      {peekActive && activeCandidate ? (
        <AgentCanvasReplyControls
          frameGroups={[{
            frames: candidates.map((candidate) => ({
              id: candidate.id,
              label: candidate.label,
              onAudition: () => onAudition(candidate.id),
              onCommit: () => onAudition(candidate.id),
            })),
            id: 'agent-fan-options',
            label: AGENT_FAN_GROUP_LABEL,
          }]}
          identity={<span>{statusMessage}</span>}
          onReturnToReview={() => onAudition(null)}
          primaryAction={{
            label: AGENT_CANVAS_REPLY_APPROVE_COPY,
            onActivate: () => onApprove(activeCandidate.id),
          }}
          secondaryAction={{ label: AGENT_CANVAS_REPLY_VERB_CANCEL_COPY, onActivate: onCancel }}
          selectedFrameId={activeCandidate.id}
          status={busy ? 'busy' : auditionReady ? 'showing' : 'idle'}
          triggerAccessibleName={AGENT_FAN_GROUP_LABEL}
        />
      ) : null}
    </section>
  );
}

/* ── The controller: one audition at a time, one commit per session ───────── */

/**
 * CR5a — the fan's state machine (`.codex/cr5-the-fan.md` §3.1).
 *
 * It is reached only after an eligible keyless refusal has finished, and it
 * holds exactly one audition at a time and at most one commit for its whole
 * life. Nothing is auditioned on mount: motion without intent would move the
 * canvas before the person had even read the refusal, and a screen-reader user
 * must hear that refusal before choosing (§3.1, §9.5).
 *
 * Every async continuation is scoped to a monotonic generation. A newer
 * audition, a cancel, a document change, a hidden tab or an unmount bumps it,
 * so a promise resolving against an old generation can neither publish onto a
 * newer document nor erase a newer presentation.
 */
export interface AgentFanControllerPortsV1 {
  readonly previewTransientDocument: (
    request: TransientDocumentPreviewRequest,
  ) => TransientDocumentPreviewActionResult;
  readonly readDocument: () => EditorDocument | null;
  readonly getStatus: (() => AutomationEditorStatus) | null;
  readonly runtime: AutomationRuntime | null;
  readonly actions: AutomationCanvasActions | null;
  /** Overridable so the state machine can be exercised without a store. */
  readonly commit?: typeof commitAgentFanCandidateV1;
  readonly coarsePointer?: boolean;
}

export interface AgentFanControllerProps {
  readonly presentation: AgentFanRefusalPresentationV1;
  readonly ports: AgentFanControllerPortsV1 | null;
  /** Closes the fan without applying anything; the refusal stays on screen. */
  readonly onDismiss: () => void;
}

export function AgentFanController({ presentation, ports, onDismiss }: AgentFanControllerProps) {
  const [activeCandidateId, setActiveCandidateId] = useState<string | null>(null);
  const [frame, setFrame] = useState<AgentFanAdmittedFrameV1 | null>(null);
  const [busy, setBusy] = useState(false);
  const [settled, setSettled] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const { registerPeek } = useAgentWorkspacePeek();

  const generationRef = useRef(0);
  const leaseRef = useRef<string | null>(null);
  const ownerToken = useRef(
    `agent-fan:${presentation.source.runId}:${presentation.source.goalDigest}`,
  ).current;

  const candidates = useMemo(
    () => presentation.fanCandidates.flatMap((id) => {
      const resolved = resolveAgentFanCandidateV1(id);
      return resolved === null ? [] : [{ id, label: resolved.label }];
    }),
    [presentation],
  );

  const portsRef = useRef(ports);
  portsRef.current = ports;

  const clearPreview = useCallback(() => {
    const lease = leaseRef.current;
    leaseRef.current = null;
    if (lease === null) return;
    portsRef.current?.previewTransientDocument({ kind: 'clear', leaseToken: lease, ownerToken });
  }, [ownerToken]);

  const audition = useCallback((candidateId: string | null) => {
    const live = portsRef.current;
    if (!live) return;
    generationRef.current += 1;
    clearPreview();
    setFrame(null);
    if (candidateId === null) {
      setActiveCandidateId(null);
      setStatusMessage('');
      return;
    }
    const index = candidates.findIndex((candidate) => candidate.id === candidateId);
    if (index < 0) return;
    setActiveCandidateId(candidateId);
    const result = auditionAgentFanCandidateV1({
      candidateId,
      count: candidates.length,
      document: live.readDocument(),
      onCleared: () => { leaseRef.current = null; },
      ordinal: index + 1,
      ownerToken,
      presentation,
      previewTransientDocument: live.previewTransientDocument,
    });
    if (result.code !== 'shown') {
      // Nothing is retried and nothing is queued: the option stays reachable,
      // and the canvas keeps whatever the person chose to have there.
      setStatusMessage(
        result.code === 'occupied' ? AGENT_FAN_OCCUPIED_COPY : AGENT_FAN_UNAVAILABLE_COPY,
      );
      return;
    }
    leaseRef.current = result.frame.leaseToken;
    setFrame(result.frame);
    setStatusMessage(
      live.coarsePointer === true
        ? agentFanArmedCaptionV1(result.candidate.label)
        : agentFanAuditionCaptionV1(result.candidate.label, index + 1, candidates.length),
    );
  }, [candidates, clearPreview, ownerToken, presentation]);

  const approve = useCallback((candidateId: string) => {
    const live = portsRef.current;
    if (!live || busy || settled) return;
    const held = frame;
    if (held === null || held.candidateId !== candidateId) return;
    const expectedDocument = live.readDocument();
    const status = live.getStatus?.();
    const runtime = live.runtime;
    if (!expectedDocument || !status || !runtime) {
      setStatusMessage(AGENT_FAN_UNAVAILABLE_COPY);
      return;
    }
    // One in-flight commit, decided here: a double press shares this promise
    // and can never mint a second command.
    setBusy(true);
    const generation = generationRef.current;
    const controller = new AbortController();

    void (async () => {
      try {
        // The speculative frame is released BEFORE the real command lands: the
        // exact executor fences on the live store document, and a transient
        // render revision must never be what the person is looking at when the
        // publication happens.
        clearPreview();
        const graph = await buildAgentDocumentGraphV1(expectedDocument);
        const activeHandle = graph?.activeHandle ?? null;
        if (activeHandle === null) {
          if (generationRef.current === generation) setStatusMessage(AGENT_FAN_UNAVAILABLE_COPY);
          return;
        }
        const observation = await buildAgentObservationV1(status, [], undefined, graph ?? undefined);
        const actionDigest = await digestCanonicalJson(
          {
            candidateId,
            documentId: presentation.source.documentId,
            goalDigest: presentation.source.goalDigest,
            revision: presentation.source.revision,
            runId: presentation.source.runId,
          },
          AUTOMATION_CORE_BUDGETS.parser,
          { domain: AGENT_FAN_ACTION_DIGEST_DOMAIN_V1 },
        );
        const commit = live.commit ?? commitAgentFanCandidateV1;
        const outcome = await commit({
          actionDigest,
          actions: live.actions,
          activeHandle,
          assertActive: () => generationRef.current === generation,
          candidateId,
          expectedDocument,
          frame: held,
          getStatus: live.getStatus ?? (() => status),
          observation,
          observedStatus: status,
          presentation,
          readDocument: live.readDocument,
          runtime,
          signal: controller.signal,
        });
        if (generationRef.current !== generation) return;
        if (outcome.code === 'committed') {
          // The options described the frame this commit replaced, so they
          // retire with it (§9.14): a second choice would stack a second
          // treatment on a photograph the person never auditioned it against.
          setSettled(true);
          setActiveCandidateId(null);
          setFrame(null);
          setStatusMessage(agentFanKeptCopyV1(outcome.label));
          return;
        }
        setFrame(null);
        setStatusMessage(
          outcome.code === 'stale-source' || outcome.code === 'frame-lost'
            ? agentFanStaleCopyV1(candidates.find((candidate) => candidate.id === candidateId)?.label ?? '')
            : AGENT_FAN_UNAVAILABLE_COPY,
        );
      } catch {
        // A refused observation, an unreadable graph, or a lost renderer. The
        // document is untouched either way, and the closed sentence says so
        // rather than surfacing a stack to the operator.
        if (generationRef.current === generation) {
          setFrame(null);
          setStatusMessage(AGENT_FAN_UNAVAILABLE_COPY);
        }
      } finally {
        if (generationRef.current === generation) setBusy(false);
      }
    })();
  }, [busy, candidates, clearPreview, frame, presentation, settled]);

  /*
    Revocation. The committed frame the options were derived from is what they
    describe; once it is gone — after this fan's own commit, or after any other
    edit — there is nothing honest to offer, and re-publishing would only ask
    the Canvas to refuse.
  */
  const liveDocument = useEditorStore((state) => state.document);
  useEffect(() => {
    if (settled || busy || activeCandidateId === null) return;
    if (liveDocument && liveDocument.id === presentation.source.documentId
      && liveDocument.revision === presentation.source.revision) return;
    generationRef.current += 1;
    clearPreview();
    setFrame(null);
    setActiveCandidateId(null);
    setStatusMessage(agentFanStaleCopyV1(
      candidates.find((candidate) => candidate.id === activeCandidateId)?.label ?? '',
    ));
  }, [activeCandidateId, busy, candidates, clearPreview, liveDocument, presentation, settled]);

  /*
    Teardown only. `clearPreview` is rebuilt whenever the Canvas actions object
    changes identity, and CanvasView rebuilds that object on an ordinary
    re-render — including the one this fan's own commit causes. Listing it here
    would run this cleanup on that render and revoke a live audition.
  */
  const teardownRef = useRef(clearPreview);
  teardownRef.current = clearPreview;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- Unmount only; see the note above. A changed Canvas-actions identity is not an unmount.
  useEffect(() => () => { generationRef.current += 1; teardownRef.current(); }, []);

  const auditionRef = useRef(audition);
  auditionRef.current = audition;
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onHidden = (): void => {
      if (window.document.hidden) auditionRef.current(null);
    };
    window.document.addEventListener('visibilitychange', onHidden);
    return () => { window.document.removeEventListener('visibilitychange', onHidden); };
  }, []);

  /*
    The phone peek owner. It rides CR1's own `canvas-reply` kind because that is
    exactly what it is — a speculative frame on the canvas waiting on a labelled
    press — and a pending review still outranks it by construction.
  */
  const peekActive = frame !== null && !settled;
  useEffect(() => {
    if (!peekActive || frame === null) return;
    return registerPeek({
      active: true,
      approve: () => { approve(frame.candidateId); },
      kind: 'canvas-reply',
      leaseToken: frame.leaseToken,
      ownerToken,
      requestCommittedFrame: () => { audition(null); },
      requestProposalFrame: () => { audition(frame.candidateId); },
      returnToReview: () => { audition(null); },
      target: AGENT_FAN_GROUP_LABEL,
      title: AGENT_FAN_GROUP_LABEL,
    });
  }, [approve, audition, frame, ownerToken, peekActive, registerPeek]);

  const dismiss = useCallback(() => {
    generationRef.current += 1;
    clearPreview();
    setFrame(null);
    setActiveCandidateId(null);
    onDismiss();
  }, [clearPreview, onDismiss]);

  return (
    <AgentFanStrip
      activeCandidateId={activeCandidateId}
      auditionReady={frame !== null}
      busy={busy}
      candidates={settled ? [] : candidates}
      onApprove={approve}
      onAudition={audition}
      onCancel={dismiss}
      settled={settled}
      statusMessage={statusMessage}
    />
  );
}

/**
 * The live ports: the Canvas's caller-neutral preview slot, the editor store,
 * the automation bridge's status reader and the automation runtime.
 *
 * `actions` is deliberately `null`. The portable-Look branch of the checked
 * executor asks for no canvas capability — it resolves the audited snapshot and
 * publishes through the exact store command — so handing it a canvas port would
 * widen what this surface can reach for no reason.
 */
export function useAgentFanPortsV1(): AgentFanControllerPortsV1 | null {
  const canvasActions = useCanvasActions();
  const runtime = useAutomationRuntime();
  return useMemo(() => {
    const preview = canvasActions?.previewTransientDocument;
    if (!preview) return null;
    return {
      actions: null,
      coarsePointer: typeof window !== 'undefined'
        && typeof window.matchMedia === 'function'
        && window.matchMedia('(pointer: coarse)').matches,
      getStatus: () => {
        const api = window.gimpshopAutomation;
        if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
        return api.getStatus();
      },
      previewTransientDocument: preview,
      readDocument: () => useEditorStore.getState().document,
      runtime,
    };
  }, [canvasActions, runtime]);
}

/** The lazy root's mounted entry point: live ports, then the state machine. */
export function AgentFanHost({
  presentation,
  onDismiss,
}: {
  readonly presentation: AgentFanRefusalPresentationV1;
  readonly onDismiss: () => void;
}) {
  const ports = useAgentFanPortsV1();
  return <AgentFanController onDismiss={onDismiss} ports={ports} presentation={presentation} />;
}
