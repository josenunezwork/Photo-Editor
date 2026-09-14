import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';

import type { AgentLookFindingV1 } from '@/lib/automation/agent/agentLookFinding';
import { AgentCanvasReplyControls } from '@/ui/automation/agentRun/proposal/AgentCanvasReplyControls';
import type { CanvasReplyMeasuredFrameV1 } from '@/ui/automation/agentRun/workspace/CriticFrameVoices';
import { useAgentWorkspacePeek } from '@/ui/automation/agentRun/workspace/AgentWorkspacePeekContext';
import {
  transientCanvasMarkHoverAuditionsV1,
  transientCanvasMarkPressActivatesV1,
} from '@/ui/canvas/overlay/transientCanvasMarkPainters';

import {
  AGENT_LOOK_APPROVE_COPY,
  AGENT_LOOK_CANCEL_COPY,
  AGENT_LOOK_EXPLAINER_COPY,
  AGENT_LOOK_REGION_NAME_COPY,
} from './agentLookCopy';

/**
 * CR6 — the "Look findings" region: the accessible twin of the canvas pins.
 *
 * Every hover has a focus twin and every canvas pin has a row here, so an
 * offscreen anchor costs reachability and nothing else (§5.5). Focus
 * auditions; a second activation of the SAME finding — Enter, Space, or a
 * click on the already-auditioned row — is the one explicit request for the
 * staged command. A first activation can only ever audition, which is what
 * makes the desktop control the exact twin of the phone tap pair.
 *
 * The component decides nothing. It renders what the controller measured and
 * calls back; it holds no binding, no staged model and no authority.
 */
export interface AgentLookFindingsProps {
  readonly findings: readonly AgentLookFindingV1[];
  /** The measured sentence per finding id, authored by the copy module. */
  readonly sentences: Readonly<Record<string, string>>;
  readonly activeFindingId: string | null;
  /** True once a staged model for the active finding is on the canvas. */
  readonly auditionReady: boolean;
  readonly busy: boolean;
  /**
   * CR8-evidence — the controller's reading of the auditioned frame, keyed by
   * the finding id this component renders as that frame.
   *
   * Forwarded and nothing else: this component derives no evidence, holds no
   * inspection port, and cannot tell a reading from any other prop. Absent or
   * empty, the host renders no readings — measurement is a thing the caller
   * opts into by having measured.
   */
  readonly frameMeasurements?: readonly CanvasReplyMeasuredFrameV1[];
  readonly statusMessage: string;
  readonly onAudition: (findingId: string | null) => void;
  readonly onApprove: (findingId: string) => void;
  readonly onCancel: () => void;
}

export function AgentLookFindings({
  findings,
  sentences,
  activeFindingId,
  auditionReady,
  busy,
  frameMeasurements,
  statusMessage,
  onAudition,
  onApprove,
  onCancel,
}: AgentLookFindingsProps) {
  const { effectiveSheetMode, peekHost } = useAgentWorkspacePeek();
  const regionRef = useRef<HTMLElement | null>(null);
  const peekActive = effectiveSheetMode === 'peek' && peekHost !== null;

  // A finding that disappears under the cursor must not leave a dangling
  // audition behind it.
  useEffect(() => {
    if (activeFindingId !== null && !findings.some((finding) => finding.id === activeFindingId)) {
      onAudition(null);
    }
  }, [activeFindingId, findings, onAudition]);

  /*
    The press now in flight, and whether ITS OWN focus is what auditioned the
    row it is about to click. See `transientCanvasMarkPressActivatesV1`: a tap
    is one gesture that a browser spends as focus-then-click, and on a phone
    the staged correction can resolve in between, so the click found the row
    already current and committed on the first tap.
  */
  const pressRef = useRef<string | null>(null);
  const pressAuditionRef = useRef<string | null>(null);

  const press = (finding: AgentLookFindingV1) => { pressRef.current = finding.id; };

  const focusAudition = (finding: AgentLookFindingV1) => {
    if (busy) return;
    // Born of this press only if the focus is what made it current.
    if (pressRef.current === finding.id && activeFindingId !== finding.id) {
      pressAuditionRef.current = finding.id;
    }
    onAudition(finding.id);
  };

  const activate = (finding: AgentLookFindingV1) => {
    if (busy) return;
    const bornOfThisPress = pressAuditionRef.current === finding.id;
    pressAuditionRef.current = null;
    pressRef.current = null;
    if (!transientCanvasMarkPressActivatesV1(bornOfThisPress)) return;
    if (activeFindingId === finding.id && auditionReady) {
      onApprove(finding.id);
      return;
    }
    onAudition(finding.id);
  };

  /*
    Which row this pointer has already asked about, for the current stay over
    it. The audition rides `pointermove` rather than `pointerenter` — a tap
    leaves a phantom mouse cursor behind, and pressing Look renders this list
    under it, so an enter-driven audition staged a correction nobody chose and
    turned the operator's genuine first tap into the pair's second gesture
    (`transientCanvasMarkHoverAuditionsV1`, measured in Chromium at 375 x 812
    on 2026-09-04). A move repeats at the pointer's sample rate, so the ref
    keeps one ask per stay; leaving resets it.
  */
  const askedRef = useRef<string | null>(null);

  const hover = (event: ReactPointerEvent<HTMLButtonElement>, finding: AgentLookFindingV1) => {
    // A commit in flight owns the canvas until it answers: a hover must not
    // move the preview out from under a publication.
    if (busy) return;
    if (askedRef.current === finding.id) return;
    if (!transientCanvasMarkHoverAuditionsV1(event.pointerType, event.buttons)) return;
    askedRef.current = finding.id;
    onAudition(finding.id);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    // First Escape clears the audition (CR1's Back to Review); a second
    // Escape cancels Look entirely.
    if (activeFindingId !== null) onAudition(null);
    else onCancel();
  };

  const activeFinding = findings.find((finding) => finding.id === activeFindingId) ?? null;

  return (
    <section
      aria-busy={busy}
      aria-label={AGENT_LOOK_REGION_NAME_COPY}
      className="mt-2 rounded border border-border bg-panel p-2"
      data-agent-look-region="true"
      onBlur={(event) => {
        // One shared focus-within boundary: moving between a row and the
        // Approve button beside it must not flash-clear the preview.
        if (busy) return;
        const next = event.relatedTarget;
        if (next instanceof Node && regionRef.current?.contains(next)) return;
        /*
          A focus loss the operator did not choose is not a departure.

          On a phone the audition is what puts the canvas in CR1's peek, and
          peek makes this whole review column `inert` — at which point the
          browser blurs whatever the tap had just focused. Measured in Chromium
          at 375 x 812 on 2026-09-04: tap 5045, audition 5062, frame on the
          canvas 5066, peek 5178, blur 5193, and this boundary revoked the
          audition at 5195, which took peek back down at 5206 and dropped focus
          into the goal field. The operator tapped a finding and got a 110 ms
          flash. The column being inert is the proof that the blur is the
          product's own doing, so it is not a request to stop looking.
        */
        if (regionRef.current?.closest('[inert]')) return;
        onAudition(null);
      }}
      onKeyDown={onKeyDown}
      ref={regionRef}
    >
      <p className="text-[11px] leading-4 text-secondary" data-agent-look-explainer="true">
        {AGENT_LOOK_EXPLAINER_COPY}
      </p>
      <p
        aria-atomic="true"
        aria-live="polite"
        className="mt-1 text-[11px] leading-4 text-primary"
        data-agent-look-status="true"
        role="status"
      >
        {statusMessage}
      </p>
      {findings.length > 0 ? (
        <ol className="mt-2 space-y-1" data-agent-look-findings="true">
          {findings.map((finding) => {
            const active = finding.id === activeFindingId;
            return (
              <li key={finding.id}>
                <button
                  aria-pressed={active}
                  className={
                    'focus-ring flex min-h-11 w-full items-start gap-2 rounded border px-2 py-1.5 text-left text-[11px] leading-4 disabled:cursor-not-allowed disabled:opacity-45 '
                    + (active ? 'border-accent bg-hover text-primary' : 'border-border bg-panel-raised text-secondary hover:bg-hover hover:text-primary')
                  }
                  data-agent-look-finding-active={active ? 'true' : 'false'}
                  data-agent-look-finding-id={finding.id}
                  disabled={busy}
                  onClick={() => activate(finding)}
                  onFocus={() => focusAudition(finding)}
                  onPointerDown={() => press(finding)}
                  onPointerLeave={() => { if (askedRef.current === finding.id) askedRef.current = null; }}
                  onPointerMove={(event) => hover(event, finding)}
                  type="button"
                >
                  <span aria-hidden="true" className="mt-px inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-accent-muted text-[10px] font-semibold tabular-nums text-accent-hover">
                    {finding.ordinal}
                  </span>
                  <span>{sentences[finding.id] ?? ''}</span>
                </button>
              </li>
            );
          })}
        </ol>
      ) : null}
      <div className="mt-2 flex gap-2">
        {activeFinding && auditionReady ? (
          <button
            className="focus-ring inline-flex min-h-11 flex-1 items-center justify-center rounded border border-action-border bg-action px-2 text-[12px] font-medium text-white ring-1 ring-inset ring-action-border hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-45"
            data-agent-look-approve="true"
            disabled={busy}
            onClick={() => onApprove(activeFinding.id)}
            type="button"
          >
            {AGENT_LOOK_APPROVE_COPY}
          </button>
        ) : null}
        <button
          className="focus-ring inline-flex min-h-11 flex-1 items-center justify-center rounded border border-border bg-panel px-2 text-[12px] font-medium text-secondary hover:bg-hover hover:text-primary"
          data-agent-look-cancel="true"
          onClick={onCancel}
          type="button"
        >
          {AGENT_LOOK_CANCEL_COPY}
        </button>
      </div>
      {/*
        CR1's phone peek strip, and only there. On the desktop column this
        region already IS the accessible twin of the canvas pins, so mounting
        the chip host there too would put a second listbox of the same three
        findings on screen. In effective peek the review column is out of the
        tree, so something has to stand in for it — which is exactly what the
        strip's composition slots are for (§4.3).
      */}
      {peekActive && activeFinding ? (
        <AgentCanvasReplyControls
          {...(frameMeasurements === undefined ? {} : { frameMeasurements })}
          frameGroups={[{
            frames: findings.map((finding) => ({
              id: finding.id,
              label: sentences[finding.id] ?? '',
              onAudition: () => onAudition(finding.id),
              onCommit: () => onAudition(finding.id),
            })),
            id: 'agent-look-findings',
            label: AGENT_LOOK_REGION_NAME_COPY,
          }]}
          identity={<span>{sentences[activeFinding.id] ?? ''}</span>}
          onReturnToReview={() => onAudition(null)}
          primaryAction={{ label: AGENT_LOOK_APPROVE_COPY, onActivate: () => onApprove(activeFinding.id) }}
          secondaryAction={{ label: AGENT_LOOK_CANCEL_COPY, onActivate: onCancel }}
          selectedFrameId={activeFinding.id}
          status={busy ? 'busy' : auditionReady ? 'showing' : 'idle'}
          triggerAccessibleName={AGENT_LOOK_REGION_NAME_COPY}
        />
      ) : null}
    </section>
  );
}
