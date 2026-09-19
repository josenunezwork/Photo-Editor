import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  agentCircleItNounPreflightV1,
  type CircleItNounPreflightV1,
} from '@/lib/automation/agent/local/agentCircleItNounPreflight';
import type { AgentRunSourceV1 } from '@/lib/automation/agent/local/agentLocalPlanner';
import { useEditorStore } from '@/state/editorStore';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';

import {
  CIRCLE_IT_FACE_CURRENT_SELECTION_COPY,
  CIRCLE_IT_FACE_REFUSAL_COPY,
  CIRCLE_IT_NOUN_CANDIDATE_LABELS,
  CIRCLE_IT_NOUN_DRAW_PROMPT_COPY,
  CIRCLE_IT_NOUN_SELECTION_PROMPT_COPY,
  CIRCLE_IT_NOUN_SKY_EXPERIMENTAL_COPY,
  CIRCLE_IT_NOUN_UNAVAILABLE_COPY,
} from './circleItNounCopy';

/*
 * CR7 Cut 3 — the settled-noun candidate hook.
 *
 * It owns the AbortController, the request correlation and the stale binding
 * for the composer's noun readout, and it owns exactly nothing else: it mints
 * no capability, publishes no selection, and imports no segmentation code. The
 * canvas is the sole dynamic importer of the model (cr7 § 3.6).
 *
 * TWO PHASES, ONE GUARD. The first request only READS — it asks the canvas for
 * the two-scope summary of one bounded readback and mounts nothing. Only when
 * `agentCircleItNounPreflightV1` admits the noun over that settled reading does
 * the second request offer a region. A noun proposed over a document nobody
 * could read would be a promise about pixels nobody looked at, and the
 * preflight is the single place that refuses it.
 *
 * Nothing here runs per keystroke: the caller hands in its already-settled goal
 * and whether typing has stopped, so the quiet period is the composer's one
 * 250 ms debounce rather than a second one invented here.
 */

export type CircleItNounCandidateStatusV1 =
  | 'idle'
  | 'inspecting'
  | 'offered'
  | 'face-refused'
  | 'unavailable';

export interface CircleItNounCandidateStateV1 {
  readonly status: CircleItNounCandidateStatusV1;
  /** The sentence to render, or `null` when there is nothing to say. */
  readonly sentence: string | null;
  /** The candidate's visible label, when one is being offered. */
  readonly candidateLabel: string | null;
  /** Sky's honesty line, when sky is the candidate. */
  readonly experimentalNote: string | null;
  /**
   * CR6c — true only while the canvas has armed a ring and is waiting for
   * someone to draw one. It is the exact state north-star § 11.39 says has no
   * phone form: at 375 px the workspace sheet covers the photograph the ring
   * would be drawn on, and a settled noun starts no run, so CR1's peek never
   * opened. The composer reads it to offer a labelled way into peek.
   *
   * A `current-selection` offer is deliberately NOT this state: it needs no
   * canvas gesture at all, so it needs no seat.
   */
  readonly awaitingRing: boolean;
}

export interface CircleItNounCandidateResultV1 extends CircleItNounCandidateStateV1 {
  /**
   * CR6c — withdraws the offer and the canvas request behind it, until the
   * person changes the goal (or the selection, or the source) and the hook asks
   * again. It aborts; it accepts nothing and publishes nothing.
   */
  readonly dismiss: () => void;
}

const IDLE: CircleItNounCandidateStateV1 = Object.freeze({
  status: 'idle', sentence: null, candidateLabel: null, experimentalNote: null,
  awaitingRing: false,
});

export interface CircleItNounCandidateInputV1 {
  /** The goal AFTER the composer's quiet period. */
  readonly settledGoal: string;
  /** Which planner the goal will actually be handed to. */
  readonly runSource?: AgentRunSourceV1;
  /** False while the person is still typing; nothing is requested then. */
  readonly settled: boolean;
  readonly hasLiveSelection: boolean;
}

/** Does this preflight verdict name a noun worth asking the canvas about? */
function namesARegion(verdict: CircleItNounPreflightV1): boolean {
  return verdict.kind !== 'inert' || verdict.reason === 'unsettled-document';
}

export function useCircleItNounCandidate(
  input: CircleItNounCandidateInputV1,
): CircleItNounCandidateResultV1 {
  const { settledGoal, runSource, settled, hasLiveSelection } = input;
  // Optional on purpose: the composer renders under the workspace, under the
  // hub's intake door and under its own suites, and only some of those have a
  // canvas beneath them. No provider reads as no canvas, which is the same
  // "offer nothing" this hook already owes an unsettled document — never a
  // crash, and never a noun proposed over pixels nobody could read.
  const canvasActions = useOptionalCanvasActions();
  const requestSelectionPreview = canvasActions?.requestLocalSelectionCandidatePreview ?? null;
  // Gateway status wrappers may change during a gesture. The command and exact
  // document own this request; unrelated tab/render metadata cannot revoke it.
  const documentBinding = useEditorStore((state) => state.document);
  const [state, setState] = useState<CircleItNounCandidateStateV1>(IDLE);
  const correlationRef = useRef(0);
  /**
   * The live request's controller, so a dismissal can withdraw it.
   *
   * It is assigned before the awaits below and CLEARED in the same effect's
   * cleanup, so a remount while a request is still in flight cannot leave the
   * previous controller reachable — the shape the 2026-09-04 one-way-latch note
   * is about. `dismiss` is idempotent for the same reason: aborting an
   * already-aborted controller is a no-op.
   */
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!settled || !requestSelectionPreview) {
      setState(IDLE);
      return undefined;
    }
    // Phase 0 is free and local: a goal with no noun, or one on a provider
    // seat, never reaches the canvas at all.
    const withoutReading = agentCircleItNounPreflightV1(settledGoal, {
      runSource, hasLiveSelection, inspection: null,
    });
    if (!namesARegion(withoutReading)) {
      setState(IDLE);
      return undefined;
    }

    const controller = new AbortController();
    controllerRef.current = controller;
    correlationRef.current += 1;
    const correlationId = `circle-it-noun-${correlationRef.current}`;
    let current = true;
    setState({ status: 'inspecting', sentence: null, candidateLabel: null, experimentalNote: null, awaitingRing: false });

    void (async () => {
      const reading = await requestSelectionPreview({
        candidate: 'subject', region: 'inspect', correlationId, signal: controller.signal,
      });
      if (!current || controller.signal.aborted || reading.correlationId !== correlationId) return;

      const verdict = agentCircleItNounPreflightV1(settledGoal, {
        runSource, hasLiveSelection, inspection: reading.inspection,
      });

      if (verdict.kind === 'inert') {
        setState({
          status: 'unavailable',
          sentence: verdict.reason === 'unsettled-document' ? CIRCLE_IT_NOUN_UNAVAILABLE_COPY : null,
          candidateLabel: null,
          experimentalNote: null,
          awaitingRing: false,
        });
        return;
      }

      if (verdict.kind === 'face-refusal') {
        setState({
          status: 'face-refused', sentence: CIRCLE_IT_FACE_REFUSAL_COPY,
          candidateLabel: null, experimentalNote: null, awaitingRing: false,
        });
        return;
      }

      // From here a region is genuinely on offer, so the canvas may mount its
      // review. `human-region` is the face case compiling against geometry the
      // person drew — the sentence says so and never claims a face was found.
      const region = verdict.kind === 'human-region' ? 'current-selection' : verdict.region;
      const candidate = verdict.kind === 'human-region' ? 'subject' : verdict.candidate;
      const shown = await requestSelectionPreview({
        candidate, region, correlationId, signal: controller.signal,
      });
      if (!current || controller.signal.aborted || shown.correlationId !== correlationId) return;
      if (shown.status !== 'shown' && shown.status !== 'awaiting-region') {
        setState({ status: 'unavailable', sentence: CIRCLE_IT_NOUN_UNAVAILABLE_COPY, candidateLabel: null, experimentalNote: null, awaitingRing: false });
        return;
      }
      setState({
        status: 'offered',
        // The canvas said it is armed and waiting for a gesture, and this
        // offer is the ring one. Both halves are read from the canvas's own
        // answer, never assumed from the verdict.
        awaitingRing: region === 'ring' && shown.status === 'awaiting-region',
        sentence: verdict.kind === 'human-region'
          ? CIRCLE_IT_FACE_CURRENT_SELECTION_COPY
          : region === 'ring' ? CIRCLE_IT_NOUN_DRAW_PROMPT_COPY : CIRCLE_IT_NOUN_SELECTION_PROMPT_COPY,
        candidateLabel: verdict.kind === 'human-region' ? null : CIRCLE_IT_NOUN_CANDIDATE_LABELS[verdict.candidate],
        experimentalNote: verdict.kind === 'candidate' && verdict.experimental
          ? CIRCLE_IT_NOUN_SKY_EXPERIMENTAL_COPY
          : null,
      });
    })().catch(() => {
      if (current) setState({ status: 'unavailable', sentence: CIRCLE_IT_NOUN_UNAVAILABLE_COPY, candidateLabel: null, experimentalNote: null, awaitingRing: false });
    });

    return () => {
      // A new keystroke, a source switch, a selection change, or an unmount:
      // the caller is detached and the canvas request is withdrawn. Nothing
      // here is a latch — the next run allocates its own controller.
      current = false;
      controller.abort();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, [documentBinding, requestSelectionPreview, hasLiveSelection, runSource, settled, settledGoal]);

  /*
    CR6c — the withdrawal. It aborts the live request, which is what the canvas
    listens to (`disarmCircleIt`), and returns the readout to idle. The effect
    above does not re-run, because none of its inputs changed — so the offer
    stays withdrawn until the person edits the goal, changes their selection, or
    switches source, which is exactly what "not now" should mean.
  */
  const dismiss = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setState(IDLE);
  }, []);

  return useMemo(() => Object.freeze({ ...state, dismiss }), [dismiss, state]);
}
