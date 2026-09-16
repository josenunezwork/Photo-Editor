/*
 * CR8 §3.4–§3.6 — the editor Guard controller.
 *
 * It owns four things and delegates everything else: the one memoised literal
 * dynamic import of the critic evaluator, the command-keyed evidence cache, the
 * verification pass that decides whether a correction may be OFFERED, and the
 * suppression memory. It renders nothing, and it never commits — the commit
 * lives in `editorGuardCommit.ts`, which cannot reach the evaluator at all.
 *
 * THE ONE DYNAMIC EDGE. `agentEditCritic` is pinned to `agent-learn-lazy`, and
 * this file holds the only literal `import(...)` of it in this root. A static
 * value import would drag the eight critics into whatever chunk imports this
 * controller, which is the AX30 M8 failure the pin exists to prevent. Every
 * other reference in this file is `import type`.
 *
 * WHY THE PERCEPTUAL CRITICS SAY "NOT MEASURED" HERE. The two ΔE00 critics need
 * a checkpoint diff, and the only checkpoint-diff capability an editor surface
 * could reach is the one Agent Run's observation loop uses. Consuming it would
 * silently steal that baseline (§3.8 forbids exactly this in the Jobs
 * direction), so the Guard passes `null` and those two codes report "not
 * measured" — which is a true statement, and they are not line codes in any
 * case. A private capability for the Guard is its own decision with its own
 * evidence.
 *
 * NO READBACK DURING A GESTURE. A composite readback while a pointer owns the
 * canvas competes with the tool for the same GPU. The controller waits for the
 * idle edge, and if a newer command arrives first it DROPS the older target
 * rather than queueing it — an old line about an edit two commits ago is worse
 * than no line.
 *
 * NOTHING HERE IS AMBIENT AUTHORITY. Every visible branch is gated by the
 * frozen calibration constant and by `AGENT_CRITIC_GUARD_OFFERS_ENABLED_V1`,
 * both injectable in tests ONLY through the ports below — never through a
 * runtime read, storage flag, query parameter, or dev-only global.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  AGENT_CRITIC_CALIBRATION_V1,
  AGENT_CRITIC_GUARD_OFFERS_ENABLED_V1,
  GUARD_CANDIDATE_IMPROVEMENT_FLOOR_BP,
  GUARD_WHITE_BALANCE_DIRECTIONAL_FLOOR_BP,
  type AgentCriticCalibrationStateV1,
} from '@/lib/automation/agent/review/agentCriticCalibrationV1';
import {
  agentCriticRuntimeFromModuleV1,
  projectAgentCriticReportV1,
  type AgentCriticRuntimeV1,
  type AgentEditCriticModuleShapeV1,
} from '@/lib/automation/agent/review/agentCriticProjectionV1';
import type {
  AgentEditCriticCodeV1,
  AgentEditCriticReportV1,
} from '@/lib/automation/agent/agentEditCritic';
import type {
  AgentImageInspectionMetric,
  AgentImageInspectionV1,
} from '@/lib/automation/agent/agentImageInspection';
import { updateLayer, type Document } from '@/model/Document';
import type { HistogramData } from '@/model/Histogram';
import type { HistoryThumbnailCaptureTarget } from '@/state/editorStore';
import type { Command } from '@/state/history';

import {
  EDITOR_GUARD_COPY_V1,
  editorGuardStagedAnnouncementV1,
  editorGuardStatusLineV1,
  editorGuardSuppressAnnouncementV1,
} from './EditorGuardLine.copy';
import { EditorGuardHistoryCacheV1 } from './editorGuardHistoryCache';
import {
  compileEditorGuardCorrectionV1,
  editorGuardCandidateCodeV1,
  editorGuardWhiteBalanceDirectionIsRealV1,
  evaluateEditorGuardCandidateV1,
} from './editorGuardCorrectionV1';
import {
  clearEditorGuardSuppressionsV1,
  createEditorGuardSuppressionDocumentV1,
  editorGuardCodeIsSuppressedV1,
  loadEditorGuardSuppressionsV1,
  saveEditorGuardSuppressionsV1,
  withEditorGuardSuppressionV1,
  type EditorGuardSuppressionDocumentV1,
} from './editorGuardSuppressionStore';
import {
  EDITOR_GUARD_LINE_CODES_V1,
  type EditorGuardCorrectionV1,
  type EditorGuardEntryV1,
  type EditorGuardLineCodeV1,
  type EditorGuardOfferRefusalV1,
} from './editorGuardTypes';

/** The evaluator's shape plus the inspection groups its critics read. */
export type EditorGuardEvaluatorModuleV1 = AgentEditCriticModuleShapeV1 & {
  readonly AGENT_EDIT_CRITIC_INSPECTION_GROUPS_V1: readonly AgentImageInspectionMetric[];
};

let evaluatorPromise: Promise<EditorGuardEvaluatorModuleV1> | null = null;

/** The one literal dynamic edge from `editor-coach-lazy` to `agent-learn-lazy`. */
export function loadEditorGuardEvaluatorV1(): Promise<EditorGuardEvaluatorModuleV1> {
  evaluatorPromise ??= import('@/lib/automation/agent/agentEditCritic');
  return evaluatorPromise;
}

/** @internal Test-only: drops the memoised evaluator promise. */
export function resetEditorGuardEvaluatorV1(): void {
  evaluatorPromise = null;
}

export interface EditorGuardPortsV1 {
  /** Bounded document-scope inspection of the exact committed canvas. */
  readonly inspectCommitted: (
    metrics: readonly AgentImageInspectionMetric[],
  ) => Promise<AgentImageInspectionV1 | null>;
  /** Bounded document-scope inspection of the currently displayed staged frame. */
  readonly inspectStaged: (
    metrics: readonly AgentImageInspectionMetric[],
  ) => Promise<AgentImageInspectionV1 | null>;
  /** cr1's one speculative slot. `null` returns the committed canvas. */
  readonly showStagedDocument: (document: Document | null) => boolean;
  readonly captureHistogram: () => HistogramData | null;
  /** cr1's single preview announcement channel. Never a new live region. */
  readonly announce: (message: string) => void;
  readonly now?: () => number;
  readonly storage?: Storage | null;
  readonly loadEvaluator?: () => Promise<EditorGuardEvaluatorModuleV1>;
  /** Test-only injection (§3.11). Production reads the frozen constant. */
  readonly calibration?: AgentCriticCalibrationStateV1;
  /** Test-only injection (§3.11). Production reads the frozen constant. */
  readonly offersEnabled?: boolean;
}

export interface EditorGuardObservationV1 {
  /**
   * The one explicit, retained, session-only keyless fact §2.1 constraint 1
   * binds the Guard to. It is never inferred from a missing key, an absent
   * companion, a transport failure, or a default; when it is absent the Guard
   * does not mount and no evidence is captured.
   */
  readonly eligible: boolean;
  /** One opened document. A new id discards every cached entry. */
  readonly documentSessionId: string;
  readonly document: Document | null;
  readonly activeLayerId: string | null;
  readonly target: HistoryThumbnailCaptureTarget | null;
  /** Every command still on the live timeline (undo + redo). */
  readonly liveCommands: readonly Command[];
  /** True while a pointer gesture owns the canvas. No readback happens then. */
  readonly pointerActive: boolean;
}

export interface EditorGuardOfferViewV1 {
  readonly commandLabel: string;
  readonly staged: boolean;
}

export interface EditorGuardViewModelV1 {
  readonly visible: boolean;
  readonly statusText: string;
  readonly detail: readonly string[];
  readonly offer: EditorGuardOfferViewV1 | null;
  readonly refusalText: string | null;
  readonly suppressibleCode: EditorGuardLineCodeV1 | null;
  readonly suppressionsActive: boolean;
  readonly busy: boolean;
  readonly onStage: () => void;
  readonly onReturn: () => void;
  readonly onCommit: () => void;
  readonly onSuppress: (code: EditorGuardLineCodeV1) => void;
  readonly onClearSuppressions: () => void;
}

const HIDDEN: EditorGuardViewModelV1 = Object.freeze({
  busy: false,
  detail: Object.freeze([]),
  offer: null,
  onClearSuppressions: () => undefined,
  onCommit: () => undefined,
  onReturn: () => undefined,
  onStage: () => undefined,
  onSuppress: () => undefined,
  refusalText: null,
  statusText: '',
  suppressibleCode: null,
  suppressionsActive: false,
  visible: false,
});

/**
 * The one line code a committed command may speak about, in §3.4's fixed order.
 *
 * Clipping first because a clipped pixel is a physical event; then the two
 * codes that can carry a candidate. A suppressed code produces neither a line
 * nor an offer, and a non-clipping code speaks only while its half of the bench
 * is calibrated (§3.1 rule 3) — before then it stays in expanded detail.
 */
export function selectEditorGuardLineCodeV1(input: {
  readonly report: AgentEditCriticReportV1;
  readonly calibration: AgentCriticCalibrationStateV1;
  readonly isSuppressed: (code: EditorGuardLineCodeV1) => boolean;
}): EditorGuardLineCodeV1 | null {
  const found = new Set(input.report.findings.map((finding) => finding.code));
  const nonClippingEnabled = input.calibration.nonClipping === 'approved';
  for (const code of EDITOR_GUARD_LINE_CODES_V1) {
    if (!found.has(code)) continue;
    const clipping = code === 'highlight-clipping-introduced' || code === 'shadow-clipping-introduced';
    if (!clipping && !nonClippingEnabled) continue;
    if (input.isSuppressed(code)) continue;
    return code;
  }
  return null;
}

interface StagedCandidateV1 {
  readonly correction: EditorGuardCorrectionV1;
  readonly document: Document;
  readonly entry: EditorGuardEntryV1;
  readonly layerId: string;
}

interface GuardStateV1 {
  readonly entry: EditorGuardEntryV1 | null;
  readonly lineCode: EditorGuardLineCodeV1 | null;
  readonly statusText: string;
  readonly detail: readonly string[];
  readonly candidate: StagedCandidateV1 | null;
  readonly refusal: EditorGuardOfferRefusalV1 | null;
}

const EMPTY_STATE: GuardStateV1 = Object.freeze({
  candidate: null,
  detail: Object.freeze([]),
  entry: null,
  lineCode: null,
  refusal: null,
  statusText: '',
});

function describeRefusal(refusal: EditorGuardOfferRefusalV1 | null): string | null {
  switch (refusal) {
    case 'no-improvement':
    case 'introduces-clipping':
    case 'direction-ambiguous':
    case 'histogram-unavailable':
      return EDITOR_GUARD_COPY_V1.noImprovement;
    case 'stale':
      return EDITOR_GUARD_COPY_V1.stale;
    // `offers-disabled` and `code-has-no-candidate` are not refusals a person
    // needs a sentence for: nothing was ever offered, so nothing was withdrawn.
    default:
      return null;
  }
}

export function useEditorGuardController(
  observation: EditorGuardObservationV1,
  ports: EditorGuardPortsV1,
): EditorGuardViewModelV1 {
  const cacheRef = useRef<EditorGuardHistoryCacheV1 | null>(null);
  cacheRef.current ??= new EditorGuardHistoryCacheV1();
  const runtimeRef = useRef<AgentCriticRuntimeV1 | null>(null);
  const moduleRef = useRef<EditorGuardEvaluatorModuleV1 | null>(null);
  /** The newest target generation this controller has seen. */
  const newestGenerationRef = useRef(0);
  const previousTopCommandRef = useRef<Command | null>(null);
  const previousEntryIndexRef = useRef<number | null>(null);

  const [state, setState] = useState<GuardStateV1>(EMPTY_STATE);
  const [staged, setStaged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [suppressions, setSuppressions] = useState<EditorGuardSuppressionDocumentV1 | null>(null);

  const calibration = ports.calibration ?? AGENT_CRITIC_CALIBRATION_V1;
  const offersEnabled = ports.offersEnabled ?? AGENT_CRITIC_GUARD_OFFERS_ENABLED_V1;
  const portsNow = ports.now;
  const now = useMemo(() => portsNow ?? (() => Date.now()), [portsNow]);
  const loadEvaluator = ports.loadEvaluator ?? loadEditorGuardEvaluatorV1;

  // Malformed or unreadable storage fails toward NO line and NO offer.
  useEffect(() => {
    if (!observation.eligible) return;
    const resolution = loadEditorGuardSuppressionsV1(ports.storage);
    setSuppressions(resolution.status === 'ready' ? resolution.document : null);
  }, [observation.eligible, ports.storage]);

  const isSuppressed = useCallback((code: EditorGuardLineCodeV1) => (
    suppressions === null || editorGuardCodeIsSuppressedV1(suppressions, code, now())
  ), [now, suppressions]);

  const clearStagedPreview = useCallback(() => {
    ports.showStagedDocument(null);
    setStaged(false);
  }, [ports]);

  // Session lifecycle: a replaced document, a switched tab, or a cleared
  // history discards everything. There is no path that keeps evidence whose
  // predecessor pixels no longer exist.
  useEffect(() => {
    const cache = cacheRef.current;
    if (!cache) return undefined;
    cache.clear();
    setState(EMPTY_STATE);
    previousTopCommandRef.current = null;
    previousEntryIndexRef.current = null;
    return () => {
      cache.clear();
      ports.showStagedDocument(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `ports` is excluded: a new ports object must not wipe the session, and only the identity of the document session ends one.
  }, [observation.documentSessionId, observation.eligible]);

  // Branch and trim: anything no longer on the live timeline stops being
  // evidence. One call covers both, so the caller never has to decide which.
  useEffect(() => {
    cacheRef.current?.retain(observation.liveCommands);
  }, [observation.liveCommands]);

  const seededRef = useRef<string | null>(null);
  useEffect(() => {
    if (!observation.eligible || observation.pointerActive || !observation.document) return;
    const cache = cacheRef.current;
    if (!cache || cache.baseline !== null) return;
    if (seededRef.current === observation.documentSessionId) return;
    seededRef.current = observation.documentSessionId;
    let cancelled = false;
    void (async () => {
      let module: EditorGuardEvaluatorModuleV1;
      try {
        module = await loadEvaluator();
      } catch {
        // A cold offline first use: the Guard simply does not appear. It never
        // blocks editing and never falls back to an unmeasured claim.
        return;
      }
      if (cancelled) return;
      moduleRef.current = module;
      runtimeRef.current = agentCriticRuntimeFromModuleV1(module);
      const inspection = await ports.inspectCommitted(module.AGENT_EDIT_CRITIC_INSPECTION_GROUPS_V1);
      if (cancelled || !inspection) return;
      cache.beginSession(observation.documentSessionId, inspection);
    })();
    /*
     * The cleanup must RELEASE the one-shot latch, not only set `cancelled`.
     *
     * `seededRef` is set before the evaluator import is awaited, so a cleanup
     * that leaves it set marks a session seeded that never was: `cache.baseline`
     * stays null and every committed command is dropped by the capture effect
     * below, silencing the Guard for the rest of the document session. React
     * StrictMode's development mount → unmount → mount does this on the first
     * mount; in a production build the same interleaving happens whenever one
     * of this effect's deps moves while the import is in flight. Clearing the
     * latch here lets the re-run seed.
     */
    return () => { cancelled = true; seededRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- The seed is keyed on the document session, eligibility, the pointer edge and whether a document exists; `loadEvaluator` and `ports` are read at seed time, and listing the document object would re-import the evaluator and re-seed the baseline on every revision.
  }, [observation.documentSessionId, observation.eligible, observation.pointerActive, observation.document !== null]);

  // One committed command → at most one line.
  const target = observation.target;
  useEffect(() => {
    if (!observation.eligible || !target || !observation.document) return undefined;
    if (target.generation > newestGenerationRef.current) newestGenerationRef.current = target.generation;
    // A pointer gesture owns the canvas: do no readback, and DROP rather than
    // queue — a newer command will bring its own target.
    if (observation.pointerActive) return undefined;

    const cache = cacheRef.current;
    const module = moduleRef.current;
    const runtime = runtimeRef.current;
    if (!cache || !module || !runtime || cache.baseline === null) return undefined;

    let cancelled = false;
    void (async () => {
      const afterInspection = await ports.inspectCommitted(module.AGENT_EDIT_CRITIC_INSPECTION_GROUPS_V1);
      // Everything that could have moved under the await: a newer command, a
      // different document, a cancelled effect.
      if (cancelled || !afterInspection) return;
      if (target.generation < newestGenerationRef.current) return;
      if (observation.document !== target.document) return;

      const coalesced = previousTopCommandRef.current !== null
        && previousEntryIndexRef.current === target.entryIndex
        && previousTopCommandRef.current !== target.command;
      const entry = cache.record({
        afterInspection,
        // v1 Guard has no checkpoint diff of its own: the two perceptual
        // critics report "not measured", which is a true statement.
        checkpointDiff: null,
        command: target.command,
        documentRevision: target.revision,
        entryIndexAtCapture: target.entryIndex,
        generation: target.generation,
        report: module.evaluateAgentEditCriticsV1(cache.baseline, afterInspection, null),
        ...(coalesced ? { replaces: previousTopCommandRef.current as Command } : {}),
      });
      previousTopCommandRef.current = target.command;
      previousEntryIndexRef.current = target.entryIndex;
      if (cancelled || !entry) return;

      const lineCode = selectEditorGuardLineCodeV1({
        calibration, isSuppressed, report: entry.report,
      });
      const projection = projectAgentCriticReportV1({
        calibration, report: entry.report, runtime: runtime.adapter,
      });
      /*
       * Two of the eight critics describe the SAME absent receipt ("Perceptual
       * change: not measured (no ΔE receipt).") because the Guard carries no
       * checkpoint diff, so an unfiltered list renders one sentence twice — and
       * `EditorGuardLine` keys detail rows by their text, so React warns about
       * duplicate keys on every measured edit. A repeated sentence is noise
       * either way: each distinct reading is stated once.
       */
      const detail = [...new Set([
        ...projection.rows.map((row) => runtime.adapter.describeFinding({
          code: row.code, magnitudeBp: row.magnitudeBp, severity: row.severity,
        })),
        ...projection.notMeasured.map((code) => runtime.adapter.describeNotMeasured(code)),
      ])];
      const finding = lineCode === null
        ? null
        : entry.report.findings.find((candidate) => candidate.code === lineCode) ?? null;
      /*
       * A clean report is a MEASUREMENT, not missing evidence.
       *
       * Three different facts reach this branch and one sentence is false for
       * two of them. `rows` carries every valid finding (the projection filters
       * only the two-row VOICE list), and `notMeasured` carries every code
       * whose evidence was absent, so the three cases separate exactly:
       *   · findings exist but none is speakable here — point at the readings;
       *   · every code is unmeasured — the "not measured" sentence;
       *   · otherwise something ran and reported nothing — say so.
       */
      const everyCodeUnmeasured =
        projection.notMeasured.length >= runtime.adapter.codeOrder.length;
      const statusText = finding
        ? editorGuardStatusLineV1(runtime.adapter.describeFinding(finding))
        : projection.rows.length > 0
          ? EDITOR_GUARD_COPY_V1.measuredNotSpoken
          : everyCodeUnmeasured
            ? EDITOR_GUARD_COPY_V1.missingEvidence
            : EDITOR_GUARD_COPY_V1.clean;

      setStaged(false);
      setState({
        candidate: null,
        detail: Object.freeze(detail),
        entry,
        lineCode,
        refusal: null,
        statusText,
      });
      if (!finding) {
        ports.announce(
          statusText === EDITOR_GUARD_COPY_V1.measuredNotSpoken
            ? EDITOR_GUARD_COPY_V1.measuredNotSpokenAnnouncement
            : statusText === EDITOR_GUARD_COPY_V1.missingEvidence
              ? EDITOR_GUARD_COPY_V1.missingEvidenceAnnouncement
              : EDITOR_GUARD_COPY_V1.cleanAnnouncement,
        );
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- One committed command is one line: the capture is keyed on that target and the idle edge. `calibration`, `isSuppressed`, `ports` and the document object are read at capture time, and listing them would re-measure an edit that already has its line.
  }, [observation.eligible, observation.pointerActive, target]);

  // The verification pass. Nothing becomes actionable until the exact staged
  // node has been shown, inspected and proven to improve the implicated
  // measurement without introducing clipping.
  const entry = state.entry;
  const lineCode = state.lineCode;
  useEffect(() => {
    if (!offersEnabled || !entry || !lineCode || state.candidate !== null || state.refusal !== null) return undefined;
    const candidateCode = editorGuardCandidateCodeV1(lineCode);
    if (!candidateCode) return undefined;
    if (observation.pointerActive || !observation.document || !observation.activeLayerId) return undefined;
    const module = moduleRef.current;
    if (!module) return undefined;

    if (candidateCode === 'white-balance-drifted' && !editorGuardWhiteBalanceDirectionIsRealV1(
      entry.predecessorInspection, entry.afterInspection, GUARD_WHITE_BALANCE_DIRECTIONAL_FLOOR_BP,
    )) {
      setState((current) => ({ ...current, refusal: 'direction-ambiguous' }));
      return undefined;
    }

    const histogram = ports.captureHistogram();
    if (!histogram || histogram.sampleCount === 0) {
      // Guard performed no command, so it never surfaces the store's own
      // auto-enhance refusal toast.
      setState((current) => ({ ...current, refusal: 'histogram-unavailable' }));
      return undefined;
    }

    const document = observation.document;
    const layerId = observation.activeLayerId;
    const correction = compileEditorGuardCorrectionV1(candidateCode, histogram);
    const bumped = updateLayer(document, layerId, (layer) => ({
      ...layer,
      effects: [...layer.effects, correction.node],
    }));
    if (bumped === document) {
      setState((current) => ({ ...current, refusal: 'stale' }));
      return undefined;
    }
    // Revision-neutral: the store owns the N → N+1 increment, so the same
    // object is valid both as the speculative frame and as the exact plan.
    const stagedDocument: Document = { ...bumped, revision: document.revision };

    let cancelled = false;
    void (async () => {
      if (!ports.showStagedDocument(stagedDocument)) {
        if (!cancelled) setState((current) => ({ ...current, refusal: 'stale' }));
        return;
      }
      const stagedInspection = await ports.inspectStaged(module.AGENT_EDIT_CRITIC_INSPECTION_GROUPS_V1);
      ports.showStagedDocument(null);
      if (cancelled) return;
      if (!stagedInspection || observation.document !== document) {
        setState((current) => ({ ...current, refusal: 'stale' }));
        return;
      }
      const verdict = evaluateEditorGuardCandidateV1({
        committedReport: entry.report,
        criticCode: candidateCode,
        improvementFloorBp: GUARD_CANDIDATE_IMPROVEMENT_FLOOR_BP,
        stagedReport: module.evaluateAgentEditCriticsV1(entry.predecessorInspection, stagedInspection, null),
      });
      setState((current) => (verdict.ok
        ? { ...current, candidate: { correction, document, entry, layerId }, refusal: null }
        : { ...current, candidate: null, refusal: verdict.refusal }));
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- The verification pass is keyed on the entry it verifies and the offer state around it. `ports`, the document and the active layer are read at stage time and re-checked against `observation.document` inside, so listing them would restage the same candidate on every revision.
  }, [entry, lineCode, offersEnabled, observation.pointerActive, state.candidate, state.refusal]);

  const onStage = useCallback(() => {
    const candidate = state.candidate;
    if (!candidate || busy || staged) return;
    if (observation.document !== candidate.document) {
      setState((current) => ({ ...current, candidate: null, refusal: 'stale' }));
      return;
    }
    const bumped = updateLayer(candidate.document, candidate.layerId, (layer) => ({
      ...layer,
      effects: [...layer.effects, candidate.correction.node],
    }));
    if (!ports.showStagedDocument({ ...bumped, revision: candidate.document.revision })) {
      setState((current) => ({ ...current, candidate: null, refusal: 'stale' }));
      return;
    }
    setStaged(true);
    const finding = candidate.entry.report.findings.find((row) => row.code === candidate.correction.criticCode);
    const runtime = runtimeRef.current;
    if (finding && runtime) {
      ports.announce(editorGuardStagedAnnouncementV1(
        candidate.correction.source.commandLabel, runtime.adapter.describeFinding(finding),
      ));
    }
  }, [busy, observation.document, ports, staged, state.candidate]);

  const onCommit = useCallback(() => {
    const candidate = state.candidate;
    if (!candidate || busy || !staged) return;
    setBusy(true);
    void (async () => {
      try {
        const { commitEditorGuardCorrectionV1 } = await import('./editorGuardCommit');
        const digest = await editorGuardActionDigestV1(candidate);
        const result = await commitEditorGuardCorrectionV1({
          actionDigest: digest,
          assertActive: () => true,
          correction: candidate.correction,
          expectedDocument: candidate.document,
          layerId: candidate.layerId,
        });
        // Success, refusal and the terminal uncertain state all consume the
        // offer: nothing is retried and nothing is offered twice.
        ports.showStagedDocument(null);
        setStaged(false);
        setState((current) => ({
          ...current,
          candidate: null,
          refusal: result.code === 'committed' ? null : 'stale',
        }));
      } finally {
        setBusy(false);
      }
    })();
  }, [busy, ports, staged, state.candidate]);

  const onReturn = useCallback(() => {
    if (!staged) return;
    clearStagedPreview();
  }, [clearStagedPreview, staged]);

  const onSuppress = useCallback((code: EditorGuardLineCodeV1) => {
    const current = suppressions ?? createEditorGuardSuppressionDocumentV1();
    const next = withEditorGuardSuppressionV1(current, code, now());
    if (saveEditorGuardSuppressionsV1(next, ports.storage).ok) setSuppressions(next);
    clearStagedPreview();
    setState(EMPTY_STATE);
    ports.announce(editorGuardSuppressAnnouncementV1(code));
  }, [clearStagedPreview, now, ports, suppressions]);

  const onClearSuppressions = useCallback(() => {
    if (clearEditorGuardSuppressionsV1(ports.storage).ok) {
      setSuppressions(createEditorGuardSuppressionDocumentV1());
      ports.announce(EDITOR_GUARD_COPY_V1.clearSuppressionsAnnouncement);
    }
  }, [ports]);

  const suppressionsActive = useMemo(() => (
    suppressions !== null && suppressions.rows.some((row) => row.suppressedUntil > now())
  ), [now, suppressions]);

  return useMemo<EditorGuardViewModelV1>(() => {
    if (!observation.eligible || suppressions === null || state.statusText === '') return HIDDEN;
    return Object.freeze({
      busy,
      detail: state.detail,
      offer: state.candidate
        ? { commandLabel: state.candidate.correction.source.commandLabel, staged }
        : null,
      onClearSuppressions,
      onCommit,
      onReturn,
      onStage,
      onSuppress,
      refusalText: describeRefusal(state.refusal),
      statusText: state.statusText,
      suppressibleCode: state.lineCode,
      suppressionsActive,
      visible: true,
    });
  }, [
    busy, observation.eligible, onClearSuppressions, onCommit, onReturn, onStage, onSuppress,
    staged, state, suppressions, suppressionsActive,
  ]);
}

/**
 * A 64-hex local action digest for the mutation checkpoint.
 *
 * It is derived from the exact staged parameters and the document identity, so
 * it cannot encode a name, a path, or a History label — the checkpoint's own
 * `isSafeActionDigest` requires that shape for exactly that reason. SHA-256 via
 * the ambient WebCrypto; if it is unavailable the commit refuses rather than
 * substituting a weaker token.
 */
async function editorGuardActionDigestV1(candidate: StagedCandidateV1): Promise<string> {
  const payload = JSON.stringify({
    documentId: candidate.document.id,
    fingerprint: candidate.correction.nodeFingerprint,
    id: candidate.correction.id,
    layerId: candidate.layerId,
    revision: candidate.document.revision,
  });
  const bytes = new TextEncoder().encode(payload);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export type { AgentEditCriticCodeV1 };
