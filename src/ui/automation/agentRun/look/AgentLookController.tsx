import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  AGENT_LOOK_BASELINE_MAX_READBACK_SAMPLES,
  AGENT_LOOK_CELL_MAX_READBACK_SAMPLES,
  agentLookEligibilityV1,
  agentLookGridRectsV1,
  agentLookLocationWordV1,
  deriveAgentLookFindingsV1,
  readAgentLookBaselineFactsV1,
  readAgentLookCellFactsV1,
  type AgentLookBaselineFactsV1,
  type AgentLookCellFactsV1,
  type AgentLookFindingV1,
} from '@/lib/automation/agent/agentLookFinding';
import {
  agentLookBindingIsExactV1,
  commitAgentLookFixV1,
  stageAgentLookFixV1,
  type AgentLookExecutionPortsV1,
  type AgentLookSourceBindingV1,
  type AgentLookStagedFixV1,
} from '@/lib/automation/agent/execution/agentLookExecution';
import { evaluateAgentOutcomeExpectationV1, type AgentOutcomeExpectationV1 } from '@/lib/automation/agent/agentOutcomeAssertion';
import type {
  AgentImageInspectionMetric,
  AgentImageInspectionV1,
} from '@/lib/automation/agent/agentImageInspection';
import type { AgentImageInspectionRequest } from '@/lib/automation/agent/canvasPort';
import type {
  TransientDocumentPreviewActionResult,
  TransientDocumentPreviewRequest,
} from '@/lib/shell/transientDocumentPreview';
import type {
  DisplayedTransientFrameInspectionRequestV1,
  DisplayedTransientFrameV1,
} from '@/ui/canvas/agent/agentDisplayedTransientFrameInspection';
import type {
  TransientCanvasMarksRequestV1,
  TransientCanvasMarksResultV1,
} from '@/ui/canvas/overlay/transientCanvasMarkPainters';
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useAgentWorkspacePeek } from '@/ui/automation/agentRun/workspace/AgentWorkspacePeekContext';
import {
  loadAgentCriticInspectionGroupsV1,
  type CanvasReplyMeasuredFrameV1,
} from '@/ui/automation/agentRun/workspace/CriticFrameVoices';

import { AgentLookFindings } from './AgentLookFindings';
import {
  AGENT_LOOK_CHECK_FAIL_COPY,
  AGENT_LOOK_CHECK_PASS_COPY,
  AGENT_LOOK_CHECK_UNAVAILABLE_COPY,
  AGENT_LOOK_COMMIT_UNCERTAIN_COPY,
  AGENT_LOOK_EMPTY_COPY,
  AGENT_LOOK_INELIGIBLE_COPY,
  AGENT_LOOK_LOADING_COPY,
  AGENT_LOOK_REGION_NAME_COPY,
  AGENT_LOOK_STALE_COPY,
  AGENT_LOOK_UNAVAILABLE_COPY,
  agentLookApplyingMessage,
  agentLookAuditionMessage,
  agentLookFindingMessage,
  agentLookKeptMessage,
  agentLookPinLabel,
  agentLookReadyMessage,
} from './agentLookCopy';

/**
 * CR6 Cut A — the Look state machine (`.codex/cr6-marks-on-the-photo.md` §3.5).
 *
 * One deliberate gesture reached this module — it lives behind the `agent-look`
 * first-use root and nothing else imports it — and everything it then does is
 * a READ until a separate explicit activation. Loading, measuring, ranking,
 * drawing, hovering, focusing and the first phone tap are presentation acts
 * (ADR 0072 decision 3); only `onApprove` on an already-auditioned finding may
 * request the one staged reviewed-local command.
 *
 * Every async boundary re-fences the exact binding, and every cleanup is
 * lease-scoped, so an old promise can neither publish onto a newer document
 * nor erase a newer presentation.
 */

export interface AgentLookControllerPortsV1 {
  readonly inspectImage: (request: AgentImageInspectionRequest) => Promise<AgentImageInspectionV1 | null>;
  readonly presentMarks: (request: TransientCanvasMarksRequestV1) => TransientCanvasMarksResultV1;
  readonly previewTransientDocument: (request: TransientDocumentPreviewRequest) => TransientDocumentPreviewActionResult;
  readonly readBinding: () => AgentLookSourceBindingV1 | null;
  readonly execution: AgentLookExecutionPortsV1;
  /*
    ── CR8-evidence (north-star § 11.36) — the audition's two reading ports ──

    Optional, and absent means the audition is simply unmeasured: a host with
    no compositor readback renders the findings exactly as it does today. They
    are the SAME two ports cr8a-feed reads for a proposal frame, in the same
    order and with the same meaning — the committed half through the
    store-bound `inspectImage` above, and the speculative half through cr3b's
    displayed-frame readback, which refuses outright rather than substituting
    the committed canvas for the frame nobody has committed.
  */
  readonly awaitDisplayedTransientFrame?: (
    ownerToken: string,
    leaseToken: string,
  ) => Promise<DisplayedTransientFrameV1 | null>;
  readonly inspectDisplayedTransientFrame?: (
    frame: DisplayedTransientFrameV1,
    request: DisplayedTransientFrameInspectionRequestV1,
  ) => Promise<AgentImageInspectionV1 | null>;
}

export type AgentLookStatusV1 =
  | 'loading'
  | 'findings'
  | 'auditioning'
  | 'committing'
  | 'empty'
  | 'ineligible'
  | 'unavailable'
  | 'kept';

interface AgentLookMeasurementV1 {
  readonly binding: AgentLookSourceBindingV1;
  readonly findings: readonly AgentLookFindingV1[];
  readonly cells: readonly AgentLookCellFactsV1[];
  readonly baseline: AgentLookBaselineFactsV1;
}

/**
 * The out-of-model half of the binding fence.
 *
 * The document object, its id/revision/size and the active layer are checked
 * by `agentLookBindingIsExactV1`; this adds the axes that live outside the
 * `Document`: the tab, the monotonic replacement epoch that closes the
 * A → B → A hole, and the resource bridge the histogram would come from.
 */
export function agentLookBindingIsLiveV1(
  binding: AgentLookSourceBindingV1,
  current: AgentLookSourceBindingV1 | null,
): boolean {
  return current !== null
    && current.activeTabId === binding.activeTabId
    && current.documentReplacementEpoch === binding.documentReplacementEpoch
    && current.operationGeneration === binding.operationGeneration
    && current.compositorGeneration === binding.compositorGeneration
    && current.resourceBridge === binding.resourceBridge;
}

/** The default ports: the live canvas port and the live editor store. */
export function useAgentLookPortsV1(): AgentLookControllerPortsV1 | null {
  const actions = useCanvasActions();
  return useMemo(() => {
    if (!actions) return null;
    const readBinding = (): AgentLookSourceBindingV1 | null => {
      const state = useEditorStore.getState();
      const document = state.document;
      if (!document || !document.activeLayerId) return null;
      const bridge = state.resourceBridge;
      if (!bridge) return null;
      return {
        activeTabId: useDocumentTabsStore.getState().activeTabId ?? '',
        sourceDocument: document,
        sourceHistory: state.history,
        documentReplacementEpoch: state.documentReplacementEpoch,
        documentId: document.id,
        revision: document.revision,
        activeLayerId: document.activeLayerId,
        width: document.width,
        height: document.height,
        resourceBridge: bridge,
        // The canvas generations Look is sensitive to are already covered by
        // the resource bridge identity and the replacement epoch: a lost or
        // recreated renderer replaces the bridge.
        compositorGeneration: state.documentReplacementEpoch,
        operationGeneration: state.documentReplacementEpoch,
      };
    };
    return {
      awaitDisplayedTransientFrame: actions.awaitDisplayedTransientFrame,
      inspectDisplayedTransientFrame: actions.inspectDisplayedTransientFrame,
      inspectImage: actions.inspectImage,
      presentMarks: actions.presentTransientCanvasMarks,
      previewTransientDocument: actions.previewTransientDocument,
      readBinding,
      execution: {
        getState: () => useEditorStore.getState(),
        captureHistogram: (layer) => useEditorStore.getState().resourceBridge?.captureHistogram(layer) ?? null,
        commandForDocument: commandPublishedForDocument,
        bindingIsLive: (binding) => agentLookBindingIsLiveV1(binding, readBinding()),
      },
    };
  }, [actions]);
}

/**
 * The root's mounted entry point: it resolves the live ports and hands them to
 * the state machine below, which takes them as an argument so it can be
 * exercised without a Canvas host.
 */
export function AgentLookHost({ onDismiss }: { readonly onDismiss: () => void }) {
  const ports = useAgentLookPortsV1();
  return <AgentLookController onDismiss={onDismiss} ports={ports} />;
}

export interface AgentLookControllerProps {
  readonly onDismiss: () => void;
  readonly ports: AgentLookControllerPortsV1 | null;
}

export function AgentLookController({ onDismiss, ports }: AgentLookControllerProps) {
  const [status, setStatus] = useState<AgentLookStatusV1>('loading');
  const [statusMessage, setStatusMessage] = useState(AGENT_LOOK_LOADING_COPY);
  const [measurement, setMeasurement] = useState<AgentLookMeasurementV1 | null>(null);
  const [activeFindingId, setActiveFindingId] = useState<string | null>(null);
  const [staged, setStaged] = useState<AgentLookStagedFixV1 | null>(null);

  /**
   * The owner token every presentation and every async continuation is scoped
   * to. Bumping it is the single revocation: a promise that resolves against
   * an old generation cannot publish, clear, or commit anything.
   */
  const ownerRef = useRef<object>({});
  const generationRef = useRef(0);
  const markLeaseRef = useRef<string | null>(null);
  const previewLeaseRef = useRef<string | null>(null);
  const previewOwnerToken = useRef(`agent-look-${String(Math.trunc(Date.now()))}`).current;

  const { registerPeek } = useAgentWorkspacePeek();

  const clearPreview = useCallback(() => {
    const lease = previewLeaseRef.current;
    previewLeaseRef.current = null;
    if (!lease || !ports) return;
    ports.previewTransientDocument({ kind: 'clear', ownerToken: previewOwnerToken, leaseToken: lease });
  }, [ports, previewOwnerToken]);

  const clearMarks = useCallback(() => {
    const lease = markLeaseRef.current;
    markLeaseRef.current = null;
    if (!lease || !ports) return;
    ports.presentMarks({ kind: 'clear', ownerToken: ownerRef.current, leaseToken: lease });
  }, [ports]);

  /** Revokes everything this controller is presenting. Safe to call twice. */
  const revoke = useCallback(() => {
    generationRef.current += 1;
    clearPreview();
    clearMarks();
    setStaged(null);
    setActiveFindingId(null);
    // CR8-evidence — the readings go with the frame they describe.
    setLookFrameMeasurements([]);
  }, [clearMarks, clearPreview]);

  const sentences = useMemo(() => {
    const table: Record<string, string> = {};
    for (const finding of measurement?.findings ?? []) {
      const cell = measurement?.cells[finding.cellIndex];
      table[finding.id] = agentLookFindingMessage(
        finding,
        { redGreenBp: cell?.whiteBalanceRedGreenBp ?? 5_000, blueGreenBp: cell?.whiteBalanceBlueGreenBp ?? 5_000 },
        agentLookLocationWordV1(finding.cellIndex),
      );
    }
    return table;
  }, [measurement]);

  /* ── The one measurement pass ───────────────────────────────────────────── */

  /*
    ONE measurement per mount, and the mount is the gesture.

    This effect deliberately has no dependency array entries — not even
    `ports`. `useAgentLookPortsV1` rebuilds its wrapper whenever the Canvas
    actions object changes identity, and CanvasView rebuilds that object on an
    ordinary re-render, including the one its OWN commit causes. With `ports`
    in the deps this effect re-ran after Look's own approval and silently took
    a second, ungestured ten-read batch of the new document — the ambient
    variant ADR 0072 decision 10 refuses — overwriting the kept sentence and
    the Look check with a fresh "findings are ready". Found in a real browser
    on 2026-09-04; jsdom never changes the ports identity, so nothing here
    could see it.

    The ref is read once inside the body rather than closed over, so the
    async batch always drives the live port; only the SCHEDULING is pinned to
    the mount.
  */
  const portsRef = useRef(ports);
  portsRef.current = ports;
  useEffect(() => {
    const ports = portsRef.current;
    if (!ports) {
      setStatus('unavailable');
      setStatusMessage(AGENT_LOOK_UNAVAILABLE_COPY);
      return;
    }
    const generation = generationRef.current;
    const live = () => generationRef.current === generation;
    let cancelled = false;

    void (async () => {
      const binding = ports.readBinding();
      if (!binding) {
        if (!cancelled && live()) { setStatus('unavailable'); setStatusMessage(AGENT_LOOK_UNAVAILABLE_COPY); }
        return;
      }
      const eligibility = agentLookEligibilityV1(binding.sourceDocument);
      if (!eligibility.eligible) {
        if (!cancelled && live()) { setStatus('ineligible'); setStatusMessage(AGENT_LOOK_INELIGIBLE_COPY); }
        return;
      }
      const rects = agentLookGridRectsV1(binding.width, binding.height);
      if (!rects) {
        if (!cancelled && live()) { setStatus('ineligible'); setStatusMessage(AGENT_LOOK_INELIGIBLE_COPY); }
        return;
      }
      const refuse = () => {
        if (!cancelled && live()) { setStatus('unavailable'); setStatusMessage(AGENT_LOOK_UNAVAILABLE_COPY); }
      };

      // Nine SEQUENTIAL rect reads, then one whole-document baseline. Never
      // Promise.all: ten concurrent GPU readbacks is not the bounded batch
      // ADR 0072 decision 2 counts, and no read is ever retried.
      const cells: AgentLookCellFactsV1[] = [];
      for (let cellIndex = 0; cellIndex < rects.length; cellIndex += 1) {
        if (cancelled || !live()) return;
        const inspection = await ports.inspectImage({
          documentId: binding.documentId,
          expectedDocument: binding.sourceDocument,
          expectedRevision: binding.revision,
          maxReadbackSamples: AGENT_LOOK_CELL_MAX_READBACK_SAMPLES,
          metrics: ['clipping', 'white-balance', 'contrast'],
          rect: rects[cellIndex]!,
          scope: 'rect',
        });
        const facts = readAgentLookCellFactsV1(inspection, cellIndex);
        // A missing or thin cell is never read as a clean cell: it refuses
        // the whole operation.
        if (!facts) { refuse(); return; }
        cells.push(facts);
      }
      if (cancelled || !live()) return;
      const baseline = readAgentLookBaselineFactsV1(await ports.inspectImage({
        documentId: binding.documentId,
        expectedDocument: binding.sourceDocument,
        expectedRevision: binding.revision,
        maxReadbackSamples: AGENT_LOOK_BASELINE_MAX_READBACK_SAMPLES,
        metrics: ['contrast', 'white-balance'],
        scope: 'document',
      }));
      // §1.6: a missing pre-edit baseline refuses BEFORE any mutation rather
      // than letting a later Look check fabricate a pass.
      if (!baseline) { refuse(); return; }
      if (cancelled || !live() || !agentLookBindingIsExactV1(binding, ports.execution)) { refuse(); return; }

      const findings = deriveAgentLookFindingsV1({
        baseline,
        cells,
        documentHeight: binding.height,
        documentWidth: binding.width,
      });
      if (!findings) { refuse(); return; }
      if (cancelled || !live()) return;
      setMeasurement({ baseline, binding, cells, findings });
      if (findings.length === 0) {
        setStatus('empty');
        setStatusMessage(AGENT_LOOK_EMPTY_COPY);
        return;
      }
      setStatus('findings');
      setStatusMessage(agentLookReadyMessage(findings.length));
    })();

    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- ONE measurement per mount; see the note above. A changed Canvas-actions identity is not a new gesture, and re-running this effect would take a second, ungestured readback batch.
  }, []);

  /* ── Presentation: the marks follow the findings and the active id ─────── */

  const liveDocument = useEditorStore((state) => state.document);
  useEffect(() => {
    if (!ports || !measurement || measurement.findings.length === 0) return;
    // The committed frame the findings were measured on is what they describe.
    // Once it is gone — after this Look's own commit, or after any other edit
    // — there is nothing honest to present, and re-publishing would only ask
    // the Canvas to refuse.
    if (liveDocument !== measurement.binding.sourceDocument) return;
    const result = ports.presentMarks({
      activeMarkId: activeFindingId,
      documentId: measurement.binding.documentId,
      kind: 'show',
      marks: measurement.findings.map((finding) => ({
        anchor: finding.anchor,
        id: finding.id,
        label: agentLookPinLabel(finding, measurement.findings.length, sentences[finding.id] ?? ''),
        ordinal: finding.ordinal,
        rect: finding.rect,
      })),
      onActivate: (markId) => { activateRef.current(markId); },
      onAudition: (markId) => { auditionRef.current(markId); },
      ownerToken: ownerRef.current,
      regionLabel: AGENT_LOOK_REGION_NAME_COPY,
      sourceRevision: measurement.binding.revision,
    });
    markLeaseRef.current = result.code === 'presented' ? result.leaseToken : null;
  }, [activeFindingId, liveDocument, measurement, ports, sentences]);

  /* ── Revocation ─────────────────────────────────────────────────────────── */

  useEffect(() => {
    if (!measurement || status === 'kept' || status === 'committing') return;
    if (liveDocument === measurement.binding.sourceDocument) return;
    // The committed frame the findings were measured on is gone. Nothing here
    // undoes anything; it stops describing pixels it never measured.
    revoke();
    setMeasurement(null);
    setStatus('unavailable');
    setStatusMessage(AGENT_LOOK_STALE_COPY);
  }, [liveDocument, measurement, revoke, status]);

  /*
    Unmount means unmount.

    `revoke` is rebuilt whenever `ports` changes identity, and CanvasView
    rebuilds its actions object on an ordinary re-render — including the one
    Look's OWN commit causes. With `revoke` in this effect's dependency list
    its cleanup ran on that re-render and bumped the generation, so the Look
    check's answer arrived against a stale generation and was silently
    dropped: the operator saw "kept as one undoable step" and never learned
    whether the edit matched. Found in a real browser on 2026-09-04 with the
    generation printed on both sides of the after-read (2 → 3).
  */
  const revokeRef = useRef(revoke);
  revokeRef.current = revoke;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- Teardown only: see the note above. A changed Canvas-actions identity is not an unmount.
  useEffect(() => () => { revokeRef.current(); }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onHidden = () => { if (document.hidden) audition(null); };
    window.document.addEventListener('visibilitychange', onHidden);
    return () => { window.document.removeEventListener('visibilitychange', onHidden); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `audition` is a stable ref-backed callback; listing it would re-subscribe on every audition.
  }, []);

  /* ── Audition ───────────────────────────────────────────────────────────── */

  /*
    ══ CR8-evidence: the critics on a Look audition (north-star § 11.36) ═════

    cr8a-feed refused this seat because Look's one speculative frame is
    admitted, held and revoked inside THIS controller, and threading an
    optional prop through the presentational component with no caller able to
    fill it would have landed dead code. With the controller in scope the
    audition is measurable by exactly the mechanism that lane built.

    ## The two halves, and why neither is a new capability
    The committed half is the photograph the findings were measured on — the
    binding's own source document, read through the shipped store-bound
    `inspectImage`. The speculative half is the staged correction the operator
    is looking at, read through cr3b's displayed-frame readback under this
    controller's own preview lease. Both ports already ship; this adds no
    readback the audition did not already justify, and it takes none at all
    until a human has auditioned a finding.

    ## What it may never become
    A reading. It cannot approve, keep, revert, stage, or restage anything —
    the staged model, the commit and the Look check are untouched — and it is
    revoked with the audition it describes: every generation bump clears it, so
    a reading can never outlive the pixels it read.
  */
  const [lookFrameMeasurements, setLookFrameMeasurements] =
    useState<readonly CanvasReplyMeasuredFrameV1[]>([]);

  /**
   * Measures one auditioned finding's frame and publishes the reading, or
   * nothing.
   *
   * Fire-and-forget by construction: the audition must not wait on a readback,
   * and a refused import, a refused inspection, or a frame replaced mid-capture
   * all publish nothing rather than describing pixels that have left the
   * screen. The generation captured at the call is re-checked after every
   * await, which is the same fence every other continuation in this file uses.
   */
  const measureAuditionedFrame = useCallback((input: {
    readonly binding: AgentLookSourceBindingV1;
    readonly findingId: string;
    readonly actionId: string;
    readonly generation: number;
    readonly leaseToken: string;
    readonly ports: AgentLookControllerPortsV1;
  }): void => {
    const awaitFrame = input.ports.awaitDisplayedTransientFrame;
    const inspectDisplayed = input.ports.inspectDisplayedTransientFrame;
    if (!awaitFrame || !inspectDisplayed) return;
    const live = () => generationRef.current === input.generation;
    void (async () => {
      let metrics: readonly AgentImageInspectionMetric[];
      try {
        metrics = await loadAgentCriticInspectionGroupsV1();
      } catch {
        // Offline before first use, or a failed chunk. The findings render
        // exactly as they do today; nothing about the audition changes.
        return;
      }
      if (!live()) return;
      const frame = await awaitFrame(previewOwnerToken, input.leaseToken);
      if (!live() || frame === null) return;
      const afterInspection = await inspectDisplayed(frame, { metrics, scope: 'document' });
      if (!live() || afterInspection === null) return;
      const beforeInspection = await input.ports.inspectImage({
        documentId: input.binding.documentId,
        expectedDocument: input.binding.sourceDocument,
        expectedRevision: input.binding.revision,
        metrics,
        scope: 'document',
      });
      if (!live() || beforeInspection === null) return;
      setLookFrameMeasurements([Object.freeze({
        afterInspection,
        beforeInspection,
        // The perceptual pair needs an ADR 0031 checkpoint diff, and a
        // speculative frame has no diff receipt of its own — the same reading
        // cr8a-feed, cr8b and cr8c recorded for the same shared capability.
        checkpointDiff: null,
        // The shipped auto-enhance derivation at its own magnitude, which is
        // cr8a-feed's reading of an unscrubbed proposal. Look offers no
        // magnitude handle, so there is no other position this could be.
        choice: Object.freeze({
          id: input.actionId,
          kind: 'shipped-scale' as const,
          scalePercent: 100,
        }),
        documentGeneration: input.binding.documentReplacementEpoch,
        documentId: input.binding.documentId,
        documentRevision: input.binding.revision,
        // CR1's frame id for this finding inside Look's own group, which is
        // the key the host looks the evidence up by.
        frameId: input.findingId,
        proposalFingerprint: input.findingId,
        reportGeneration: input.generation,
      })]);
    })();
  }, [previewOwnerToken]);

  const audition = useCallback((findingId: string | null) => {
    if (!ports || !measurement) return;
    if (findingId === null) {
      // Nothing is auditioning, so there is nothing to return from. Found in a
      // real browser: after a commit the Approve button unmounts, focus falls
      // to the body, and the region's focus-within boundary fires one last
      // clear — which used to overwrite the kept sentence with the ready one
      // and bump the generation that the Look check's own answer was waiting
      // on. jsdom never moves focus out after a click, so only the browser
      // could see it.
      if (activeFindingId === null) return;
      generationRef.current += 1;
      clearPreview();
      setStaged(null);
      setActiveFindingId(null);
      // CR8-evidence — the audition ended, so the reading about it does too.
      setLookFrameMeasurements([]);
      setStatus(measurement.findings.length > 0 ? 'findings' : 'empty');
      setStatusMessage(measurement.findings.length > 0 ? agentLookReadyMessage(measurement.findings.length) : AGENT_LOOK_EMPTY_COPY);
      return;
    }
    const finding = measurement.findings.find((candidate) => candidate.id === findingId);
    if (!finding) return;
    generationRef.current += 1;
    const generation = generationRef.current;
    clearPreview();
    setStaged(null);
    setActiveFindingId(findingId);
    setStatus('auditioning');
    setStatusMessage(agentLookAuditionMessage(finding.actionId));
    /*
      CR8-evidence — the readings on screen describe the frame that is being
      replaced, so they are withdrawn before the next capture starts rather
      than left to be overwritten. A short gap is honest; a stale reading
      beside new pixels is not (cr8a-feed's same rule, same reason).
    */
    setLookFrameMeasurements([]);

    void (async () => {
      const result = await stageAgentLookFixV1(finding, measurement.binding, ports.execution, generation);
      // A newer audition, a dismissal, or a document change while the
      // histogram was being captured all land here.
      if (generationRef.current !== generation) return;
      if (!result.ok) {
        setStatus('unavailable');
        setStatusMessage(AGENT_LOOK_UNAVAILABLE_COPY);
        return;
      }
      const shown = ports.previewTransientDocument({
        affectedEffectNodeIds: [result.staged.nodeId],
        kind: 'show',
        onCleared: () => { previewLeaseRef.current = null; },
        ownerToken: previewOwnerToken,
        presentation: {
          announceCleared: agentLookReadyMessage(measurement.findings.length),
          announceShown: agentLookAuditionMessage(finding.actionId),
          visualLabel: AGENT_LOOK_REGION_NAME_COPY,
        },
        previewDocument: result.staged.afterDocument,
        sourceDocument: measurement.binding.sourceDocument,
      });
      if (generationRef.current !== generation) return;
      if (shown.code !== 'shown') {
        // The canvas is busy with a higher-priority occupant. The finding
        // stays reachable; only its speculative frame is refused.
        setStaged(null);
        return;
      }
      previewLeaseRef.current = shown.leaseToken;
      setStaged(result.staged);
      // CR8-evidence — measure the pixels the compositor has actually been
      // asked to present, under this exact lease. Scheduling is outside the
      // audition's own path: a reading may add a microtask and must never add
      // a wait to the gesture that produced it.
      measureAuditionedFrame({
        actionId: finding.actionId,
        binding: measurement.binding,
        findingId,
        generation,
        leaseToken: shown.leaseToken,
        ports,
      });
    })();
  }, [
    activeFindingId,
    clearPreview,
    measureAuditionedFrame,
    measurement,
    ports,
    previewOwnerToken,
  ]);

  /* ── The one explicit activation ────────────────────────────────────────── */

  const approve = useCallback((findingId: string) => {
    if (!ports || !measurement || !staged) return;
    if (staged.finding.id !== findingId || activeFindingId !== findingId) return;
    if (status === 'committing') return;
    setStatus('committing');
    setStatusMessage(agentLookApplyingMessage(staged.finding.actionId));
    const generation = generationRef.current;

    void (async () => {
      const expectation: AgentOutcomeExpectationV1 = staged.finding.expectation;
      // Clear the speculative frame BEFORE publishing: the exact executor
      // fences on the live store document, and a transient render revision on
      // screen must never be what the operator is looking at when the real
      // command lands.
      clearPreview();
      const outcome = await commitAgentLookFixV1(staged, ports.execution, expectation);
      if (generationRef.current !== generation) return;
      if (outcome.code === 'commit-state-uncertain') {
        clearMarks();
        setStatus('unavailable');
        setStatusMessage(AGENT_LOOK_COMMIT_UNCERTAIN_COPY);
        return;
      }
      if (outcome.code !== 'committed') {
        setStatus('unavailable');
        setStatusMessage(AGENT_LOOK_UNAVAILABLE_COPY);
        clearMarks();
        return;
      }
      clearMarks();
      setActiveFindingId(null);
      setStaged(null);
      // CR8-evidence — the audition became a commit, so its reading is retired
      // with the findings below. The Look check that follows is the shipped
      // outcome verdict, and no critic reading feeds it.
      setLookFrameMeasurements([]);
      /*
        The findings described the frame this commit just replaced, so they are
        retired with it — not left on screen offering to preview a correction
        for a photograph that no longer exists. Dropping the measurement also
        makes every later `audition` and every revocation a no-op by
        construction, which is what closes the defect a real browser found: the
        Approve button unmounts, focus falls to the body, and the region's
        focus-within boundary fires one last clear whose closure may still be
        holding the pre-commit render's ids.
      */
      setMeasurement(null);
      setStatus('kept');
      setStatusMessage(agentLookKeptMessage(staged.finding.actionId));

      // The Look check: the same whole-image groups on the exact successor.
      // Missing evidence renders the explicit unavailable sentence; it never
      // fabricates a pass and it never reaches repair or the fence.
      const after = readAgentLookBaselineFactsV1(await ports.inspectImage({
        documentId: outcome.afterDocument.id,
        expectedDocument: outcome.afterDocument,
        expectedRevision: outcome.afterDocument.revision,
        maxReadbackSamples: AGENT_LOOK_BASELINE_MAX_READBACK_SAMPLES,
        metrics: ['contrast', 'white-balance'],
        scope: 'document',
      }));
      if (generationRef.current !== generation) return;
      const kept = agentLookKeptMessage(staged.finding.actionId);
      if (!after) {
        setStatusMessage(`${kept} ${AGENT_LOOK_CHECK_UNAVAILABLE_COPY}`);
        return;
      }
      const verdict = evaluateAgentOutcomeExpectationV1(
        lookBaselineAsInspection(measurement.baseline),
        lookBaselineAsInspection(after),
        null,
        expectation,
      ).verdict;
      setStatusMessage(`${kept} ${verdict === 'pass' ? AGENT_LOOK_CHECK_PASS_COPY : verdict === 'fail' ? AGENT_LOOK_CHECK_FAIL_COPY : AGENT_LOOK_CHECK_UNAVAILABLE_COPY}`);
    })();
  }, [activeFindingId, clearMarks, clearPreview, measurement, ports, staged, status]);

  /*
    The canvas pins call back through refs so the marks presentation does not
    have to be republished every time one of these closures changes identity.
  */
  const auditionRef = useRef(audition);
  const activateRef = useRef((markId: string) => { audition(markId); });
  useEffect(() => {
    auditionRef.current = audition;
    activateRef.current = (markId: string) => {
      // A pin's activation is the same tap-twin rule the rows use: the first
      // activation auditions, a second on the SAME still-current finding is
      // the explicit request.
      if (activeFindingId === markId && staged?.finding.id === markId) approve(markId);
      else audition(markId);
    };
  }, [activeFindingId, approve, audition, staged]);

  /* ── The phone peek owner ───────────────────────────────────────────────── */

  const peekActive = status === 'auditioning' && staged !== null;
  useEffect(() => {
    if (!peekActive || !staged) return;
    return registerPeek({
      active: true,
      approve: () => { approve(staged.finding.id); },
      kind: 'canvas-reply',
      leaseToken: previewLeaseRef.current,
      ownerToken: previewOwnerToken,
      requestCommittedFrame: () => { audition(null); },
      requestProposalFrame: () => { audition(staged.finding.id); },
      returnToReview: () => { audition(null); },
      target: AGENT_LOOK_REGION_NAME_COPY,
      title: AGENT_LOOK_REGION_NAME_COPY,
    });
  }, [approve, audition, peekActive, previewOwnerToken, registerPeek, staged]);

  const dismiss = useCallback(() => {
    revoke();
    onDismiss();
  }, [onDismiss, revoke]);

  return (
    <AgentLookFindings
      activeFindingId={activeFindingId}
      auditionReady={staged !== null}
      busy={status === 'committing'}
      findings={measurement?.findings ?? []}
      // CR8-evidence — the readings for the one auditioned frame, keyed by the
      // finding id the peek host renders as its frame. Empty is the ordinary
      // state and renders nothing at all.
      frameMeasurements={lookFrameMeasurements}
      onApprove={approve}
      onAudition={audition}
      onCancel={dismiss}
      sentences={sentences}
      statusMessage={statusMessage}
    />
  );
}

/**
 * Wraps the two whole-image scalars Look captured in the shape the shipped
 * outcome evaluator reads.
 *
 * The evaluator is the repository's, unchanged: CR6 supplies receipts it
 * measured itself and reads back a powerless verdict. ADR 0067 decision 3 is
 * untouched — this verdict is labelled "Look check", never a model prediction,
 * and it cannot keep, revert, retry or discharge anything.
 */
function lookBaselineAsInspection(baseline: AgentLookBaselineFactsV1): AgentImageInspectionV1 {
  return {
    digest: '',
    metrics: {
      contrast: { p01ToP99: baseline.contrastP01ToP99Bp },
      'white-balance': { blueGreen: baseline.whiteBalanceBlueGreenBp, redGreen: baseline.whiteBalanceRedGreenBp },
    },
    sampleCount: baseline.sampleCount,
    scope: 'document',
    version: 'agent-image-inspection-v1',
  };
}
