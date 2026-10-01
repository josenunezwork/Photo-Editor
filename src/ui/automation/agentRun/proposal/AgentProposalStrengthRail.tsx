/**
 * The handle: a thin vertical rail on the right edge of the visible document
 * that turns an agent proposal from a paragraph into something the operator can
 * finish with their own hand.
 *
 * ## The one sentence that matters
 * **Releasing approves exactly the displayed, fingerprinted value — and nothing
 * else.** Not a range, not a neighbouring number, not a second use, not a
 * provider shortcut. Every fence below exists to keep that sentence true when
 * the operator drags fast, the document changes underneath, a fingerprint
 * resolves late, or the canvas is taken by another preview mid-gesture.
 *
 * ## The gesture bend, stated
 * AX33 § 3.5 says a gesture may never resolve a decision. This rail is the one
 * declared narrowing (see the spec's § 2): **only** a pointerup from a pointer
 * this rail captured after a pointerdown inside its own ≥ 44 px lane, or
 * `Enter` while the slider holds focus, may resolve `approve` — with the phone
 * strip's labelled `Apply <N>%` button as a first-class twin. A swipe, fling,
 * long-press, double-tap, wheel, hover, focus change, an uncaptured pointerup,
 * or a pointerdown that began outside the lane resolves nothing, here or
 * anywhere. Keep, Undo, Decline, Revert and Stop are not reachable from this
 * surface at all.
 *
 * ## Why the slider is hand-rolled
 * Radix's slider owns pointer capture internally and fires `onValueCommit` for
 * keyboard changes. Under the narrowing above that is not a detail: it would
 * make "the rail captured this exact pointer from inside its own hit area"
 * unprovable, and it would turn an arrow keyup into a commit. The rail
 * therefore renders its own `role="slider"` with the same ARIA surface and the
 * shared primitive's token treatment, and `src/ui/primitives/Slider.tsx` is
 * untouched.
 *
 * ## What it never does
 * It does not mutate, encode a PNG, acquire document isolation, write the
 * store, push History, call `withRevertedDocumentState`, or consume the token
 * it mints. It derives, displays, and stages; the run loop it hands back to is
 * the only thing that may spend a release.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import {
  PROPOSAL_STRENGTH_MIN_PERMILLE_V2,
  PROPOSAL_STRENGTH_PROPOSED_PERMILLE_V2,
  deriveProposalStrengthVariants,
  fingerprintProposalStrengthSourceV2,
  type ProposalStrengthVariantV2,
} from '@/automationRuntime/proposalPreviewCoordinator';
import { deriveAgentPlanPreviewDocumentV1 } from '@/lib/automation/agent/review/agentPlanPreviewDocument';
import { deriveAgentProposalPreviewDocumentV1 } from '@/lib/automation/agent/review/agentProposalPreviewDocument';
import {
  mintAgentProposalStrengthReleaseV1,
  revokeAgentProposalStrengthReleaseV1,
} from '@/lib/automation/agent/trust/agentProposalStrengthRelease';
import {
  resetAgentTasteStrengthDurablyV2,
  resolveAgentTasteUsualStrengthV2,
} from '@/lib/automation/agent/operation/agentTasteLedgerStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import {
  canvasEdgeOverlayRailBandV1,
  type CanvasEdgeOverlayGeometryV1,
  type CanvasEdgeOverlayRailBandV1,
} from '@/ui/canvas/agent/agentCanvasEdgeOverlayGeometry';
import type { DisplayedTransientFrameV1 } from '@/ui/canvas/agent/agentDisplayedTransientFrameInspection';
import { useAgentWorkspacePeek } from '@/ui/automation/agentRun/workspace/AgentWorkspacePeekContext';
import {
  AGENT_PROPOSAL_STRENGTH_AUTHORITY_PENDING_COPY,
  AGENT_PROPOSAL_STRENGTH_FRAME_GROUP_LABEL_COPY,
  AGENT_PROPOSAL_STRENGTH_FRAME_NEUTRAL_COPY,
  AGENT_PROPOSAL_STRENGTH_FRAME_PROPOSED_COPY,
  AGENT_PROPOSAL_STRENGTH_INSTRUCTION_COPY,
  AGENT_PROPOSAL_STRENGTH_PLAN_INSTRUCTION_COPY,
  AGENT_PROPOSAL_STRENGTH_REGION_COPY,
  AGENT_PROPOSAL_STRENGTH_RESET_FAILURE_COPY,
  AGENT_PROPOSAL_STRENGTH_RESET_SUCCESS_COPY,
  AGENT_PROPOSAL_STRENGTH_SETTLING_COPY,
  AGENT_PROPOSAL_STRENGTH_SLIDER_LABEL_COPY,
  AGENT_PROPOSAL_STRENGTH_STALE_FRAME_COPY,
  AGENT_PROPOSAL_STRENGTH_UNAVAILABLE_COPY,
  AGENT_PROPOSAL_STRENGTH_ZERO_ENDPOINT_COPY,
  agentProposalStrengthAnnouncementV1,
  agentProposalStrengthApplyLabelV1,
  agentProposalStrengthFrameCurrentLabelV1,
  agentProposalStrengthUsualChipV1,
  agentProposalStrengthValueTextV1,
} from '@/ui/automation/agentRun/workspace/copy';
import type { AgentCanvasReplyFrameGroup } from './AgentCanvasReplyControls';
import {
  agentProposalStrengthExactValuesTextV1,
  agentProposalStrengthFromPointerV1,
  agentProposalStrengthKeyV1,
  agentProposalStrengthNormalizedV1,
  agentProposalStrengthOffsetV1,
  clampAgentProposalStrengthPermilleV1,
  formatAgentProposalStrengthPercentV1,
  AGENT_PROPOSAL_STRENGTH_NORMALIZED_MAX_V1,
  AGENT_PROPOSAL_STRENGTH_NORMALIZED_MIN_V1,
} from './agentProposalStrengthRailModel';
import {
  agentProposalStrengthIdentityIsCurrentV1,
  agentProposalStrengthReleaseAuthorityV1,
  agentProposalStrengthSettleAdmissibleV1,
  beginAgentProposalStrengthSessionV1,
  beginAgentProposalStrengthSettleV1,
  cancelAgentProposalStrengthSessionV1,
  markAgentProposalStrengthUnavailableV1,
  requestAgentProposalStrengthV1,
  settleAgentProposalStrengthFrameV1,
  IDLE_AGENT_PROPOSAL_STRENGTH_SESSION_V1,
  type AgentProposalStrengthBindingV1,
  type AgentProposalStrengthReviewIdentityV1,
  type AgentProposalStrengthSessionV1,
  type AgentProposalStrengthUnavailableReasonV1,
} from './agentProposalStrengthSession';

/**
 * The duration fuse's memory, for this tab only.
 *
 * Deliberately module scope and deliberately NOT the ghost stage's
 * `lastRenderDurationMs`: one shared "this device is slow" verdict would let a
 * slow handle silently withdraw the ghost storyboard, and the reverse. Nothing
 * about it is stored, classified, or reported.
 */
let RAIL_WITHDRAWN_FOR_TAB_SESSION = false;

/** Test-only reset. Production code never clears the fuse. */
export function __resetAgentProposalStrengthTabFuseForTests(): void {
  RAIL_WITHDRAWN_FOR_TAB_SESSION = false;
}

export interface AgentProposalStrengthPresentationV1 {
  /** Published into CR1's ONE chip-and-listbox host — never a second chip. */
  readonly frameGroup: AgentCanvasReplyFrameGroup;
  /**
   * The peek strip's primary label, or `null` to leave the caller's own.
   *
   * `Apply <N>%` is offered only while there is a value to apply. On the plan
   * seat, once the displayed value is the one already released, the strip goes
   * back to the card's own labelled `Approve Plan` — the only control that
   * approves a plan, on any width. CR3c.
   */
  readonly primaryLabel: string | null;
  readonly onPrimary: (() => void) | null;
}

function unavailableNotice(reason: AgentProposalStrengthUnavailableReasonV1): string {
  return reason === 'identity-drift' || reason === 'frame-lost'
    ? AGENT_PROPOSAL_STRENGTH_STALE_FRAME_COPY
    : AGENT_PROPOSAL_STRENGTH_UNAVAILABLE_COPY;
}

export function AgentProposalStrengthRail({
  binding,
  onKeyboardCancel,
  onPublish,
}: {
  readonly binding: AgentProposalStrengthBindingV1;
  /** Presentation return only; the captured review must still belong to this mounted rail. */
  readonly onKeyboardCancel?: (origin: HTMLElement, isCurrent: () => boolean) => void;
  readonly onPublish: (presentation: AgentProposalStrengthPresentationV1 | null) => void;
}) {
  const actions = useCanvasActions();
  const { peekHost } = useAgentWorkspacePeek();
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [geometry, setGeometry] = useState<CanvasEdgeOverlayGeometryV1 | null>(null);
  const [session, setSession] = useState<AgentProposalStrengthSessionV1>(
    IDLE_AGENT_PROPOSAL_STRENGTH_SESSION_V1,
  );
  const [sourceFingerprint, setSourceFingerprint] = useState<string | null>(null);
  const [usualPermille, setUsualPermille] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /**
   * A withdrawal recorded BEFORE a session could exist — an occupied host, an
   * absent one, a band under 160 px. The session machine needs an identity to
   * carry a reason, and at registration time there is none yet, so the
   * refusal is held here and rendered the same way.
   */
  const [withdrawn, setWithdrawn] = useState<AgentProposalStrengthUnavailableReasonV1 | null>(null);
  /**
   * CR3c, plan seat only: the per-mille value the operator has already
   * released, which the card is currently re-displaying. `null` means the card
   * is showing its shipped preset values.
   */
  const [stagedPermille, setStagedPermille] = useState<number | null>(null);

  const mountedRef = useRef(true);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const bindingRef = useRef(binding);
  bindingRef.current = binding;
  const frameRef = useRef<number>(0);
  const derivingRef = useRef(false);
  /**
   * The pipeline's own source of truth. React state cannot be it: `setSession`
   * does not update `sessionRef` until the next render, so a pump that read the
   * session back immediately after settling would see `preparing` forever and
   * re-request in a loop. The desired value and its sequence are therefore
   * refs, written synchronously, and the session state mirrors them for paint.
   */
  const desiredRef = useRef(PROPOSAL_STRENGTH_PROPOSED_PERMILLE_V2);
  const sequenceRef = useRef(0);
  const identityRef = useRef<AgentProposalStrengthReviewIdentityV1 | null>(null);
  const capturedPointerRef = useRef<number | null>(null);
  const laneRectRef = useRef<Readonly<{ top: number; bottom: number }> | null>(null);
  const laneRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLDivElement | null>(null);
  const stagedReleaseRef = useRef<object | null>(null);
  const stagedPermilleRef = useRef<number | null>(null);

  /**
   * The mounted latch, RE-ARMED on every mount.
   *
   * `useRef(true)` alone is a one-way switch: React StrictMode runs
   * setup → cleanup → setup on the dev build (`src/main.tsx:53`), so the first
   * cleanup sets the flag false and the second mount never sets it back. Every
   * async continuation below — the source fingerprint, the derive/display pump,
   * the settle — then returns early forever, and because
   * `markAgentProposalStrengthUnavailableV1` is a no-op on an idle session the
   * rail paints nothing and says nothing about why. Arming it in the effect
   * body is what makes the surface survive the double-invoke; `AutomationBridge`
   * pins the same discipline for the command registry.
   */
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  /**
   * The identity every fence is compared against. It is rebuilt only when the
   * review, document, plan, or base fingerprint changes — so an in-flight
   * derivation is always comparing against the identity it started under.
   */
  const identity = useMemo<AgentProposalStrengthReviewIdentityV1 | null>(() => {
    if (sourceFingerprint === null) return null;
    return Object.freeze({
      review: binding.review,
      runSource: binding.runSource,
      runId: binding.runId,
      actionId: binding.actionId,
      documentId: binding.document.id,
      document: binding.document,
      revision: binding.document.revision,
      generation: binding.generation,
      sourceProposalFingerprint: sourceFingerprint,
      operationClass: binding.operationClass,
      slotOwnerToken: binding.ownerToken,
      plan: binding.plan,
      planSeat: binding.planSeat,
    });
  }, [
    binding.actionId,
    binding.document,
    binding.generation,
    binding.operationClass,
    binding.ownerToken,
    binding.plan,
    binding.planSeat,
    binding.review,
    binding.runId,
    binding.runSource,
    sourceFingerprint,
  ]);

  const identityIsLive = useCallback((candidate: AgentProposalStrengthReviewIdentityV1) => {
    const live = bindingRef.current;
    return agentProposalStrengthIdentityIsCurrentV1(candidate, {
      review: live.review,
      runSource: live.runSource,
      runId: live.runId,
      actionId: live.actionId,
      document: live.document,
      generation: live.generation,
      plan: live.plan,
      planSeat: live.planSeat,
    });
  }, []);

  // ── The canvas-edge overlay host ────────────────────────────────────────

  useEffect(() => {
    const register = actions?.registerCanvasEdgeOverlay;
    if (!register) return;
    const owner = Object.freeze({});
    const result = register({
      owner,
      onGeometry: (next) => { if (mountedRef.current) setGeometry(next); },
      // A lost host cancels the session outright. It never silently reacquires:
      // a rail drawn over a canvas it is no longer bound to would be pointing
      // at the wrong pixels.
      onLost: () => {
        if (!mountedRef.current) return;
        setGeometry(null);
        setWithdrawn('host-unavailable');
        setSession((current) => markAgentProposalStrengthUnavailableV1(current, 'host-unavailable'));
      },
    });
    if (result.code !== 'registered') {
      // Occupied is a refusal, never a replacement: two overlays fighting over
      // the image is worse than one caller being told to use the fixed options.
      setWithdrawn('host-unavailable');
      setSession((current) => markAgentProposalStrengthUnavailableV1(current, 'host-unavailable'));
      return;
    }
    setHost(result.host);
    return () => {
      result.release();
      setHost(null);
    };
  }, [actions]);

  // ── The base fingerprint, and the visible starting position ─────────────

  useEffect(() => {
    let cancelled = false;
    void fingerprintProposalStrengthSourceV2(binding.previewRequest).then((digest) => {
      if (cancelled || !mountedRef.current) return;
      setSourceFingerprint(digest);
      if (digest === null) {
        setWithdrawn('not-scalable');
        setSession((current) => markAgentProposalStrengthUnavailableV1(current, 'not-scalable'));
      }
    }, () => undefined);
    return () => { cancelled = true; };
  }, [binding.previewRequest]);

  useEffect(() => {
    // Read-only, and it authorizes nothing: a durable row may choose where the
    // handle STARTS and can never choose what runs. Anything but a resolved
    // usual value starts at the proposed 100% with no chip.
    const resolution = resolveAgentTasteUsualStrengthV2(binding.operationClass);
    setUsualPermille(
      resolution.status === 'usual'
        && resolution.strengthPermille !== PROPOSAL_STRENGTH_PROPOSED_PERMILLE_V2
        ? resolution.strengthPermille
        : null,
    );
  }, [binding.operationClass]);

  // ── Derive, display, and prove one frame ────────────────────────────────

  const displayStrength = useCallback(async (
    permille: number,
    sequence: number,
    current: AgentProposalStrengthReviewIdentityV1,
  ): Promise<Readonly<{ variant: ProposalStrengthVariantV2; frame: DisplayedTransientFrameV1 }> | null> => {
    const live = bindingRef.current;
    const startedAt = performance.now();
    const derivation = await deriveProposalStrengthVariants(live.previewRequest, {
      strengthsPermille: [permille],
    });
    if (derivation.code !== 'derived') return null;
    const variant = derivation.variants[0];
    if (!variant) return null;
    if (!identityIsLive(current)) return null;
    /**
     * CR3c — on the plan seat the base frame is the plan's STAGED WHOLE, so a
     * scrubbed value is re-derived the way it was staged: substitute the scaled
     * request in place and fold the ordered list again through the same mapper.
     * Anything else would show the operator one step at its new strength and
     * silently drop the rest of what `Approve Plan` grants.
     */
    const fold = live.planFold;
    const mapped = fold
      ? deriveAgentPlanPreviewDocumentV1(
        current.document,
        fold.requests.map((request, index) => (index === fold.index ? variant.request : request)),
      )
      : deriveAgentProposalPreviewDocumentV1(current.document, variant.request);
    if (mapped.code !== 'derived') return null;
    const percent = formatAgentProposalStrengthPercentV1(permille);
    const frame = await live.showStrengthFrame(
      current.slotOwnerToken,
      mapped.document,
      mapped.affectedEffectNodeIds,
      // The coalesced announcement: one settled sentence per displayed frame,
      // never one per raw pointer event, and never before the pixels exist.
      // At the proposed position the frame IS cr1's proposal, so it keeps
      // cr1's sentence — mounting the rail must not silently replace the name
      // of the edit on the canvas with a strength reading nobody asked for.
      permille === PROPOSAL_STRENGTH_PROPOSED_PERMILLE_V2
        ? live.proposedAnnouncement
        : agentProposalStrengthAnnouncementV1(
          percent,
          agentProposalStrengthExactValuesTextV1(variant.exactValues),
        ),
    );
    if (!frame) return null;
    // The duration fuse. A frame this slow is already a broken interaction:
    // stop the work, hand the surface back to the fixed options, and remember
    // it for this tab only.
    if (!agentProposalStrengthSettleAdmissibleV1(performance.now() - startedAt)) {
      RAIL_WITHDRAWN_FOR_TAB_SESSION = true;
      return null;
    }
    if (!identityIsLive(current)) return null;
    void sequence;
    return Object.freeze({ variant, frame });
  }, [identityIsLive]);

  /**
   * Stores the newest desired value and services it on one animation frame.
   *
   * Exactly one derivation is in flight at a time. A request arriving while one
   * is resolving replaces the desired value rather than queueing behind it, and
   * a result that comes back behind the current sequence is discarded — so a
   * fast drag never paints a frame the operator has already moved past.
   */
  const pump = useCallback(() => {
    if (derivingRef.current) return;
    derivingRef.current = true;
    void (async () => {
      try {
        // One derivation in flight at a time. When the desired value has moved
        // by the time a frame resolves, the loop simply services the newest —
        // it never builds a queue of frames the operator has already passed.
        for (;;) {
          const current = identityRef.current;
          if (!current) return;
          const permille = desiredRef.current;
          const sequence = sequenceRef.current;
          const settled = await displayStrength(permille, sequence, current);
          if (!mountedRef.current) return;
          if (!settled) {
            setSession((existing) => markAgentProposalStrengthUnavailableV1(
              existing,
              RAIL_WITHDRAWN_FOR_TAB_SESSION ? 'settle-too-slow' : 'frame-lost',
            ));
            return;
          }
          if (desiredRef.current !== permille) continue;
          setSession((existing) => settleAgentProposalStrengthFrameV1(existing, {
            sequence: existing.state === 'preparing' ? existing.sequence : -1,
            displayed: settled.variant,
            frame: settled.frame,
          }));
          return;
        }
      } finally {
        derivingRef.current = false;
      }
    })();
  }, [displayStrength]);

  /**
   * CR3c — moving the handle off a value that was already released ends that
   * release. The card must never show one set of numbers while the canvas shows
   * another, and a token whose frame is no longer displayed has nothing left to
   * prove. Coming back to the same value keeps it: the operator did not change
   * their mind, they compared.
   */
  const discardStagedRelease = useCallback((next: number | null) => {
    const staged = stagedPermilleRef.current;
    if (staged === null || staged === next) return;
    stagedPermilleRef.current = null;
    setStagedPermille(null);
    bindingRef.current.discardReleasedStrength?.();
  }, []);

  const requestStrength = useCallback((permille: number) => {
    const clamped = clampAgentProposalStrengthPermilleV1(permille);
    discardStagedRelease(clamped);
    desiredRef.current = clamped;
    sequenceRef.current += 1;
    setSession((current) => requestAgentProposalStrengthV1(current, clamped));
    if (frameRef.current !== 0) return;
    frameRef.current = window.requestAnimationFrame(() => {
      frameRef.current = 0;
      pump();
    });
  }, [discardStagedRelease, pump]);

  // Open the session and display its first frame.
  useEffect(() => {
    if (!identity || RAIL_WITHDRAWN_FOR_TAB_SESSION) {
      if (RAIL_WITHDRAWN_FOR_TAB_SESSION) setNotice(AGENT_PROPOSAL_STRENGTH_UNAVAILABLE_COPY);
      return;
    }
    const start = usualPermille ?? PROPOSAL_STRENGTH_PROPOSED_PERMILLE_V2;
    identityRef.current = identity;
    setSession(beginAgentProposalStrengthSessionV1(identity, start));
    requestStrength(start);
  }, [identity, requestStrength, usualPermille]);

  useEffect(() => () => {
    if (frameRef.current !== 0) window.cancelAnimationFrame(frameRef.current);
    const staged = stagedReleaseRef.current;
    stagedReleaseRef.current = null;
    if (staged) revokeAgentProposalStrengthReleaseV1(staged);
  }, []);

  // ── Release ─────────────────────────────────────────────────────────────

  /**
   * Escape, pointercancel, or a lost capture. Everything session-scoped is
   * revoked; the review stays open at its original proposal, and nothing is
   * applied. A token that was already minted dies here rather than waiting to
   * be found by a later review.
   */
  const cancelSession = useCallback(() => {
    capturedPointerRef.current = null;
    identityRef.current = null;
    const staged = stagedReleaseRef.current;
    stagedReleaseRef.current = null;
    if (staged) revokeAgentProposalStrengthReleaseV1(staged);
    // CR3c — Escape and pointercancel end a plan-seat release too, and the
    // card returns to the shipped preset values it always displayed.
    discardStagedRelease(null);
    setSession(cancelAgentProposalStrengthSessionV1());
  }, [discardStagedRelease]);

  /**
   * Settle and approve exactly what is displayed.
   *
   * The value is re-derived and re-displayed even when a visually identical
   * cached frame exists, and the release waits for that exact acknowledgement.
   * Pointerup can land between capturing a desired value and displaying it; the
   * cost of getting this wrong is approving pixels nobody saw, so a brief
   * `Finishing…` is the right trade.
   */
  const releaseStrength = useCallback(async () => {
    const active = sessionRef.current;
    if (active.state !== 'active' && active.state !== 'preparing') return;
    const current = active.identity;
    const permille = active.desiredPermille;
    setSession(beginAgentProposalStrengthSettleV1(active));
    const settled = await displayStrength(permille, active.sequence, current);
    if (!mountedRef.current) return;
    if (!settled || !identityIsLive(current)) {
      // Never approve the last approximately displayed frame. The review stays
      // open at its original proposal.
      setNotice(AGENT_PROPOSAL_STRENGTH_STALE_FRAME_COPY);
      setSession((existing) => markAgentProposalStrengthUnavailableV1(existing, 'frame-lost'));
      return;
    }
    const live = bindingRef.current;
    // The proposed value's concrete proposal IS the one already under review:
    // same canonical form, same digest. It takes today's unchanged approval
    // path and mints no token at all.
    if (settled.variant.fingerprint === current.sourceProposalFingerprint) {
      // CR3c — on the plan seat this is "the shipped values, please": any
      // staged release ends and the card returns to its preset row. On the
      // proposal seat it is cr3b's unchanged approval of today's proposal.
      stagedPermilleRef.current = null;
      setStagedPermille(null);
      live.approveProposedStrength();
      return;
    }
    /**
     * CR3d — which authority this release is minted under, decided by the
     * session module (`agentProposalStrengthReleaseAuthorityV1`).
     *
     * Two of the three are Cut 1's plan-bound seats: an already approved plan
     * step whose proposal is under review, or one step of the plan card the
     * operator is reviewing right now. The third is ADR 0069's unplanned
     * keyless proposal, accepted 2026-09-03. `null` remains a real answer — a
     * seat the ADR does not cover has no lawful numeric authority for a changed
     * value, so the rail says exactly that and applies nothing.
     */
    const authority = agentProposalStrengthReleaseAuthorityV1(current);
    if (authority === null) {
      setNotice(AGENT_PROPOSAL_STRENGTH_AUTHORITY_PENDING_COPY);
      setSession(Object.freeze({
        state: 'active' as const,
        identity: current,
        desiredPermille: permille,
        displayed: settled.variant,
        frame: settled.frame,
        sequence: sequenceRef.current,
      }));
      return;
    }
    const minted = await mintAgentProposalStrengthReleaseV1({
      source: current.runSource,
      family: settled.variant.family,
      authority,
      runId: current.runId,
      actionId: current.actionId,
      documentId: current.documentId,
      expectedDocument: current.document,
      expectedRevision: current.revision,
      documentGeneration: current.generation,
      sourceProposal: live.previewRequest.proposal,
      sourceProposalFingerprint: current.sourceProposalFingerprint,
      releasedProposal: settled.variant.proposal,
      releasedProposalFingerprint: settled.variant.fingerprint,
      strengthPermille: permille,
      displayedFrameProof: settled.frame,
      // The frame was proved displayed above, and the identity re-checked
      // after it. Anything less is not "probably displayed" — it refuses.
      displayedFrameLive: identityIsLive(current),
    });
    if (!mountedRef.current) return;
    if (!minted.ok) {
      setNotice(AGENT_PROPOSAL_STRENGTH_STALE_FRAME_COPY);
      setSession((existing) => markAgentProposalStrengthUnavailableV1(existing, 'release-refused'));
      return;
    }
    if (current.planSeat === null) {
      stagedReleaseRef.current = minted.release;
    } else {
      /**
       * CR3c — on the plan seat the token's life is longer than this mount's.
       * `Approve Plan` unmounts the card and the rail together, and the run
       * loop reads the staged release afterwards, so revoking on unmount here
       * would destroy the very grant the operator just authored. Ownership
       * transfers with the handoff; the workspace is the only revoker.
       */
      stagedPermilleRef.current = permille;
      setStagedPermille(permille);
      /**
       * …and the session goes back to `active` at the settled frame, because
       * on this seat the rail OUTLIVES its own release: the card is still up,
       * and the operator may keep scrubbing, release again, or drag back to
       * 100%. `settling` is terminal — `requestAgentProposalStrengthV1`
       * refuses to move a value that is being finalised — so leaving it there
       * would freeze the handle at the value it just staged.
       */
      setSession(Object.freeze({
        state: 'active' as const,
        identity: current,
        desiredPermille: permille,
        displayed: settled.variant,
        frame: settled.frame,
        sequence: sequenceRef.current,
      }));
    }
    // Staged, not consumed. The resumed run loop is the only thing that may
    // validate and spend this, immediately before the plan-proof exception.
    live.releaseStrength({
      proposal: settled.variant.proposal,
      release: minted.release,
      strengthPermille: permille,
      operationClass: current.operationClass,
      exactValues: settled.variant.exactValues,
      percentText: formatAgentProposalStrengthPercentV1(permille),
    });
    /**
     * Ownership transferred with the handoff — on this seat too.
     *
     * `stagedReleaseRef` exists so a token that was minted and then orphaned
     * (an unmount between the mint and the handoff) dies instead of lingering.
     * Once `releaseStrength` has been called, the token belongs to the
     * workspace, and on the PROPOSAL seat that call also resolves the review —
     * which unmounts this rail before the resumed run loop can consume it. The
     * unmount cleanup would then revoke the very grant the operator just
     * authored, and the run loop would refuse `release-already-consumed` and
     * tear the run down as plan drift.
     *
     * cr3c stated exactly this reasoning for the plan seat and expressed it by
     * never staging there; the proposal seat needs the same sentence, and this
     * is it. See the CR3d deviations in `.codex/cr3-the-handle.md`.
     */
    stagedReleaseRef.current = null;
  }, [displayStrength, identityIsLive]);

  // ── Geometry ────────────────────────────────────────────────────────────

  const bottomInsetPx = peekHost?.getBoundingClientRect().height ?? 0;
  const band: CanvasEdgeOverlayRailBandV1 = useMemo(
    () => canvasEdgeOverlayRailBandV1(
      geometry === null ? null : Object.freeze({ ...geometry, bottomInsetPx }),
    ),
    [bottomInsetPx, geometry],
  );

  useEffect(() => {
    if (band.code === 'rail-too-short') {
      setWithdrawn('rail-too-short');
      setSession((current) => markAgentProposalStrengthUnavailableV1(current, 'rail-too-short'));
    }
  }, [band.code]);

  // ── Presentation published upward ───────────────────────────────────────

  const displayedPermille = session.state === 'active' || session.state === 'preparing' || session.state === 'settling'
    ? session.desiredPermille
    : PROPOSAL_STRENGTH_PROPOSED_PERMILLE_V2;
  const displayedVariant = session.state === 'active' ? session.displayed : null;
  const percentText = formatAgentProposalStrengthPercentV1(displayedPermille);
  const exactValuesText = displayedVariant
    ? agentProposalStrengthExactValuesTextV1(displayedVariant.exactValues)
    : '';
  const railLive = session.state === 'active' || session.state === 'preparing' || session.state === 'settling';
  /**
   * Exactly the condition the paint below uses, and deliberately not just
   * `railLive`.
   *
   * The peek strip's primary is a caller-supplied slot, so publishing into it
   * is a claim that this rail is the strength control. On every fallback § 3.7
   * names — an absent or occupied host, a band under 160 px — the rail is NOT
   * the strength control, and a published `Apply <N>%` there would relabel
   * cr1's `Approve` on a phone that never shows a handle to aim at. Withdrawn
   * means withdrawn from the strip too.
   */
  const railMounted = host !== null && band.code === 'band' && railLive;
  /**
   * CR3c — whether what is on the canvas is already what `Approve Plan` would
   * approve. On the proposal seat this is always false: nothing can be staged
   * across a move there, because a release resolves the review outright.
   */
  const displayedIsStaged = binding.planSeat !== null
    && displayedPermille === (stagedPermille ?? PROPOSAL_STRENGTH_PROPOSED_PERMILLE_V2);

  useEffect(() => {
    if (!railMounted) {
      onPublish(null);
      return;
    }
    onPublish({
      // One frame group inside CR1's single listbox — never a second chip and
      // never a second listbox. Selecting a frame moves the rail to it; it does
      // NOT approve, because a listbox selection is not one of the two gestures
      // the AX33 narrowing authorizes.
      frameGroup: {
        id: 'agent-proposal-strength',
        label: AGENT_PROPOSAL_STRENGTH_FRAME_GROUP_LABEL_COPY,
        frames: [
          {
            id: 'strength-neutral',
            label: AGENT_PROPOSAL_STRENGTH_FRAME_NEUTRAL_COPY,
            onAudition: () => requestStrength(PROPOSAL_STRENGTH_MIN_PERMILLE_V2),
            onCommit: () => requestStrength(PROPOSAL_STRENGTH_MIN_PERMILLE_V2),
          },
          {
            id: 'strength-proposed',
            label: AGENT_PROPOSAL_STRENGTH_FRAME_PROPOSED_COPY,
            onAudition: () => requestStrength(PROPOSAL_STRENGTH_PROPOSED_PERMILLE_V2),
            onCommit: () => requestStrength(PROPOSAL_STRENGTH_PROPOSED_PERMILLE_V2),
          },
          {
            id: 'strength-current',
            label: agentProposalStrengthFrameCurrentLabelV1(percentText),
            onAudition: () => requestStrength(displayedPermille),
            onCommit: () => requestStrength(displayedPermille),
          },
        ],
      },
      // The strip's labelled `type="button"` twin of the release gesture. It
      // carries the value it applies, so nobody presses it blind.
      //
      // CR3c — on the plan seat it is offered only while there is a value to
      // apply. Once the displayed value IS the released one (or the untouched
      // 100% with nothing released), the strip hands the slot back to the
      // card's own `Approve Plan`: on a phone that button is the whole
      // approval, and it must never be replaced by a control that re-releases
      // a value the operator already released.
      primaryLabel: displayedIsStaged ? null : agentProposalStrengthApplyLabelV1(percentText),
      onPrimary: displayedIsStaged ? null : () => { void releaseStrength(); },
    });
  }, [
    displayedIsStaged,
    displayedPermille,
    onPublish,
    percentText,
    railMounted,
    releaseStrength,
    requestStrength,
  ]);

  useEffect(() => () => onPublish(null), [onPublish]);

  // ── Input ───────────────────────────────────────────────────────────────

  const pointerPermille = useCallback((clientY: number) => {
    const rect = laneRectRef.current;
    if (!rect) return PROPOSAL_STRENGTH_PROPOSED_PERMILLE_V2;
    return agentProposalStrengthFromPointerV1(rect, clientY);
  }, []);

  const onPointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const lane = laneRef.current;
    if (!lane) return;
    const rect = lane.getBoundingClientRect();
    laneRectRef.current = Object.freeze({ top: rect.top, bottom: rect.bottom });
    // Capture: from here on, only THIS pointer can move or release the rail,
    // and a pointerup that began anywhere else can never reach the code below.
    lane.setPointerCapture(event.pointerId);
    capturedPointerRef.current = event.pointerId;
    event.preventDefault();
    // Grabbing the rail focuses its one tab stop, exactly as a shipped slider
    // does. The `preventDefault` above suppresses the browser's own focus move,
    // and without this the keyboard would stay wherever it was: § 4.5's
    // "Escape cancels a live gesture" would silently do nothing mid-drag, and
    // the arrow keys would not continue the value the hand just set. It moves
    // focus and nothing else — § 3.8's ordered chain still requires the keydown
    // to arrive INSIDE the portaled root, so a canvas-focused Escape stays
    // editor-owned.
    thumbRef.current?.focus({ preventScroll: true });
    requestStrength(pointerPermille(event.clientY));
  }, [pointerPermille, requestStrength]);

  const onPointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (capturedPointerRef.current !== event.pointerId) return;
    requestStrength(pointerPermille(event.clientY));
  }, [pointerPermille, requestStrength]);

  const onPointerUp = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    // An uncaptured pointerup resolves nothing. This is the AX33 narrowing's
    // load-bearing half: the gesture must have STARTED inside the 44 px lane.
    if (capturedPointerRef.current !== event.pointerId) return;
    capturedPointerRef.current = null;
    void releaseStrength();
  }, [releaseStrength]);

  const onPointerCancel = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (capturedPointerRef.current !== event.pointerId) return;
    cancelSession();
    setNotice(null);
  }, [cancelSession]);

  const onKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    const outcome = agentProposalStrengthKeyV1(event, displayedPermille);
    if (!outcome) return;
    event.preventDefault();
    event.stopPropagation();
    if (outcome.kind === 'move') {
      requestStrength(outcome.strengthPermille);
      return;
    }
    if (outcome.kind === 'cancel') {
      const origin = event.target === thumbRef.current && document.activeElement === thumbRef.current
        ? thumbRef.current : null;
      const cancelledIdentity = identityRef.current;
      cancelSession();
      if (origin && cancelledIdentity) {
        onKeyboardCancel?.(origin, () => mountedRef.current
          && identityIsLive(cancelledIdentity)
          && bindingRef.current.ownerToken === cancelledIdentity.slotOwnerToken);
      }
      return;
    }
    void releaseStrength();
  }, [cancelSession, displayedPermille, identityIsLive, onKeyboardCancel, releaseStrength, requestStrength]);

  const resetUsual = useCallback(() => {
    const result = resetAgentTasteStrengthDurablyV2(bindingRef.current.operationClass);
    setUsualPermille(null);
    setNotice(
      result.ok
        ? AGENT_PROPOSAL_STRENGTH_RESET_SUCCESS_COPY
        : AGENT_PROPOSAL_STRENGTH_RESET_FAILURE_COPY,
    );
    requestStrength(PROPOSAL_STRENGTH_PROPOSED_PERMILLE_V2);
  }, [requestStrength]);

  // ── Paint ───────────────────────────────────────────────────────────────

  if (!railMounted) {
    const reason = session.state === 'unavailable' ? session.reason : withdrawn;
    return reason !== null || notice !== null ? (
      <p
        className="mt-2 rounded border border-border bg-panel-raised p-2 text-[12px] leading-5 text-secondary"
        data-agent-proposal-strength-notice="true"
      >
        {notice ?? unavailableNotice(reason ?? 'frame-lost')}
      </p>
    ) : null;
  }

  const thumbTop = agentProposalStrengthOffsetV1(band, displayedPermille);
  const proposedTop = agentProposalStrengthOffsetV1(band, PROPOSAL_STRENGTH_PROPOSED_PERMILLE_V2);
  const usualTop = usualPermille === null ? null : agentProposalStrengthOffsetV1(band, usualPermille);
  const valueText = agentProposalStrengthValueTextV1(percentText, exactValuesText);

  return createPortal(
    <section
      aria-label={AGENT_PROPOSAL_STRENGTH_REGION_COPY}
      // CR1 § 1.9 — keyboard ownership is DOM-based, not React-tree-based, so a
      // portaled Agent surface carries the workspace marker wherever it lands.
      data-automation-workspace-host="true"
      data-agent-proposal-strength-rail="true"
    >
      {/* The interactive lane. The overlay ROOT is pointer-events-none; this is
          the only surface that accepts input, so every canvas tool keeps the
          pointer everywhere else. */}
      <div
        className="pointer-events-auto absolute flex justify-center"
        onKeyDown={onKeyDown}
        onPointerCancel={onPointerCancel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        ref={laneRef}
        style={{
          left: band.laneLeft,
          top: band.top,
          width: band.laneWidth,
          height: band.length,
          touchAction: 'none',
        }}
      >
        <div
          aria-hidden="true"
          className="absolute h-full rounded-full border border-strong bg-input"
          style={{ width: band.trackWidth }}
        />
        {/* Decorative ticks: the slider and readout carry the information. */}
        <div
          aria-hidden="true"
          className="absolute h-px w-4 bg-accent"
          data-agent-proposal-strength-tick="proposed"
          style={{ top: proposedTop - band.top }}
        />
        {usualTop === null ? null : (
          <div
            aria-hidden="true"
            className="absolute h-px w-3 bg-strong opacity-60"
            data-agent-proposal-strength-tick="usual"
            style={{ top: usualTop - band.top }}
          />
        )}
        <div
          aria-label={AGENT_PROPOSAL_STRENGTH_SLIDER_LABEL_COPY}
          aria-orientation="vertical"
          aria-valuemax={AGENT_PROPOSAL_STRENGTH_NORMALIZED_MAX_V1}
          aria-valuemin={AGENT_PROPOSAL_STRENGTH_NORMALIZED_MIN_V1}
          aria-valuenow={agentProposalStrengthNormalizedV1(displayedPermille)}
          aria-valuetext={valueText}
          className="focus-ring absolute block h-3.5 w-3.5 -translate-y-1/2 rounded-full border border-border bg-primary shadow-sm"
          data-agent-proposal-strength-thumb="true"
          ref={thumbRef}
          role="slider"
          style={{ top: thumbTop - band.top }}
          tabIndex={0}
        />
      </div>
      {/* The readout sits immediately to the left of the rail, clamped inside
          the canvas box, and never introduces horizontal page overflow. */}
      <div
        className="pointer-events-none absolute max-w-[220px] rounded border border-border bg-panel-raised p-2 text-[12px] leading-5 text-primary shadow-sm"
        data-agent-proposal-strength-readout="true"
        style={{
          right: Math.max(0, geometry !== null ? geometry.canvasSize.width - band.laneLeft + 8 : 8),
          top: Math.max(band.top, thumbTop - 24),
        }}
      >
        <p className="font-medium tabular-nums">{percentText}</p>
        <p className="text-secondary">{exactValuesText}</p>
        <p className="mt-1 text-secondary">
          {binding.planSeat !== null
            ? AGENT_PROPOSAL_STRENGTH_PLAN_INSTRUCTION_COPY
            : AGENT_PROPOSAL_STRENGTH_INSTRUCTION_COPY}
        </p>
        {displayedPermille === PROPOSAL_STRENGTH_MIN_PERMILLE_V2 ? (
          <p className="mt-1 text-secondary">{AGENT_PROPOSAL_STRENGTH_ZERO_ENDPOINT_COPY}</p>
        ) : null}
        {session.state === 'settling' ? (
          <p aria-live="off" className="mt-1 text-secondary" data-agent-proposal-strength-settling="true">
            {AGENT_PROPOSAL_STRENGTH_SETTLING_COPY}
          </p>
        ) : null}
        {notice === null ? null : <p className="mt-1 text-secondary">{notice}</p>}
      </div>
      {usualPermille === null ? null : (
        <button
          className="focus-ring pointer-events-auto absolute rounded border border-border bg-panel-raised px-2 py-1 text-[11px] text-secondary"
          data-agent-proposal-strength-usual="true"
          onClick={resetUsual}
          style={{ right: 8, top: band.bottom + 4 }}
          type="button"
        >
          {agentProposalStrengthUsualChipV1(formatAgentProposalStrengthPercentV1(usualPermille))}
        </button>
      )}
    </section>,
    host,
  );
}

export default AgentProposalStrengthRail;
