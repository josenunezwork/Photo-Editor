import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import {
  consumeLocalSegmentationSelectionAcceptanceToken,
  mintLocalSegmentationSelectionAcceptanceToken,
  readAcceptedLocalSegmentationSelectionAlpha8,
  readLocalSegmentationSelectionCandidateAlpha8,
  type LocalSegmentationSelectionCandidate,
  type LocalSegmentationSelectionCandidateKind,
  type LocalSegmentationSourceBinding,
} from '@/lib/automation/spatial/localSegmentation';
import { RadioGroup } from '@/ui/primitives/RadioGroup';
import { sha256Bytes } from '@/lib/automation/core/digest';
import type { PointShape, Selection } from '@/model/Selection';

import {
  CIRCLE_IT_ACCEPT_LABEL,
  CIRCLE_IT_BACKGROUND_LABEL,
  CIRCLE_IT_CANCEL_LABEL,
  CIRCLE_IT_CANDIDATE_GROUP_LABEL,
  CIRCLE_IT_COLD_FAILURE_MESSAGE,
  CIRCLE_IT_DRAW_AGAIN_LABEL,
  CIRCLE_IT_FIND_MATCH_LABEL,
  CIRCLE_IT_MATCHING_STATUS,
  CIRCLE_IT_MATCH_SELECTION_LABEL,
  CIRCLE_IT_NO_MATCH_MESSAGE,
  CIRCLE_IT_RING_LABEL,
  CIRCLE_IT_SKIN_LABEL,
  CIRCLE_IT_SKY_EXPLANATION,
  CIRCLE_IT_SKY_LABEL,
  CIRCLE_IT_STALE_MESSAGE,
  CIRCLE_IT_SUBJECT_LABEL,
  circleItCandidateReadyAnnouncement,
  circleItCoverageText,
  circleItOverlapSummary,
} from './circleItCopy';
import {
  circleItFeatherPx,
  circleItPreviewSelectionV1,
  circleItRingAlpha8V1,
  rankCircleItCandidatesV1,
  scoreCircleItCandidateV1,
  type CircleItCandidateKindV1,
  type CircleItCandidateScoreV1,
} from './circleItCandidateModel';
import { LocalSegmentationCancelledError, LocalSegmentationRuntime } from './localSegmentationRuntime';
import type { LocalSegmentationSourceCapture } from './LocalSegmentationSelectionHost';

/**
 * CR7 Cut 2 — the ring assist's review surface.
 *
 * It is deliberately NOT a dialog. A modal would inert the canvas and make
 * iterative circling impossible (cr7 risk 12), so this renders as an ordinary
 * non-modal panel beside a canvas that stays visible and pannable.
 *
 * What it may do: run at most one inference over one bound pixel capture,
 * score candidates against the ring, and show them. What it may not do: publish
 * a selection, mutate a document, or add a History step for anything short of
 * the one labelled `Use Selected Region` press.
 */

export const CIRCLE_IT_CANDIDATE_LABELS: Readonly<Record<CircleItCandidateKindV1, string>> =
  Object.freeze({
    subject: CIRCLE_IT_SUBJECT_LABEL,
    background: CIRCLE_IT_BACKGROUND_LABEL,
    skin: CIRCLE_IT_SKIN_LABEL,
    'sky-estimate': CIRCLE_IT_SKY_LABEL,
    ring: CIRCLE_IT_RING_LABEL,
  });

type MatchStatus = 'idle' | 'matching' | 'ready' | 'no-match' | 'failed' | 'stale';

export interface CircleItCandidateHostProps {
  /**
   * The staged ring's pointer path in document space. The plane is derived HERE
   * rather than handed in, because `circleItRingAlpha8V1` lives inside this
   * first-use root: a caller on the eager canvas that rasterized the ring for us
   * would pull the whole segmentation graph into the boot artifact.
   */
  readonly ringPoints?: readonly PointShape[] | null;
  /** The current selection's coverage plane, for the keyboard-operable path. */
  readonly ringCoverage?: Float32Array | null;
  readonly width: number;
  readonly height: number;
  /**
   * An exact content key for the region above — the joined path coordinates, or
   * the selection's id. It is an invalidation key and deliberately not a hash:
   * everything derived from a region is dropped the moment this value changes.
   */
  readonly ringKey: string;
  /** Sky is offered only when the person explicitly asked for it (§ 3.4). */
  readonly skyRequested?: boolean;
  /** The options bar's Feather. Zero or absent keeps the reviewed feather. */
  readonly featherRadius?: number;
  /** True when the ring came from a pointer path rather than a live selection. */
  readonly fromRing?: boolean;
  readonly captureSource: () => LocalSegmentationSourceCapture | null;
  /**
   * The one publish door. It receives an ordinary selection and the candidate's
   * visible label; the caller turns that into one live selection. Returning
   * false leaves this surface open with its candidate intact.
   */
  readonly onAccept: (selection: Selection, label: string) => boolean;
  readonly onCancel: () => void;
  /** Absent for the keyboard/noun entry, which has no ring to redraw. */
  readonly onDrawAgain?: () => void;
  /** Announced through the caller's one shared polite announcer (§ 5). */
  readonly announce?: (sentence: string) => void;
  /** Test seam only; production uses the closed, same-origin LiteRT runtime. */
  readonly createRuntime?: () => LocalSegmentationRuntime;
  /** Test seam only; production computes the fixed local-selection source digest. */
  readonly digestSource?: (rgba: Uint8Array) => Promise<string>;
  /** Test seam only; production consumes the opaque local acceptance token. */
  readonly consumeAcceptanceToken?: typeof consumeLocalSegmentationSelectionAcceptanceToken;
}

interface DerivedCandidate {
  readonly kind: LocalSegmentationSelectionCandidateKind;
  readonly candidate: LocalSegmentationSelectionCandidate;
  readonly score: CircleItCandidateScoreV1;
}

const BASE_KINDS: readonly LocalSegmentationSelectionCandidateKind[] = ['subject', 'background', 'skin'];

/** The one place this panel's bottom offset is written (see the note below). */
const CIRCLE_IT_HOST_INSET_STYLE = { bottom: 'calc(1rem + var(--agent-canvas-reply-peek-inset, 0px))' } as const;

export function CircleItCandidateHost({
  ringPoints,
  ringCoverage,
  width,
  height,
  ringKey,
  skyRequested = false,
  featherRadius = 0,
  fromRing = true,
  captureSource,
  onAccept,
  onCancel,
  onDrawAgain,
  announce,
  createRuntime,
  digestSource = (rgba) => sha256Bytes(rgba, { domain: 'gimpshop-web:local-selection-source:v1' }),
  consumeAcceptanceToken = consumeLocalSegmentationSelectionAcceptanceToken,
}: CircleItCandidateHostProps) {
  const ringAlpha8 = useMemo(() => {
    if (ringPoints) return circleItRingAlpha8V1(ringPoints, width, height);
    const plane = new Uint8Array(width * height);
    if (ringCoverage) {
      for (let index = 0; index < plane.length; index += 1) {
        plane[index] = (ringCoverage[index] ?? 0) >= 0.5 ? 255 : 0;
      }
    }
    return plane;
  }, [height, ringCoverage, ringPoints, width]);
  const [status, setStatus] = useState<MatchStatus>('idle');
  const [derived, setDerived] = useState<readonly DerivedCandidate[]>([]);
  const [chosen, setChosen] = useState<CircleItCandidateKindV1>('ring');
  const [binding, setBinding] = useState<LocalSegmentationSourceBinding | null>(null);
  /*
   * One in-flight match at a time. This ref is set BEFORE the awaits below and
   * is cleared in the effect cleanup as well as on completion — the one-way
   * latch rule: an unmount mid-flight must leave a remount able to match again.
   */
  const controllerRef = useRef<AbortController | null>(null);
  const runtimeRef = useRef<LocalSegmentationRuntime | null>(null);
  const announceRef = useRef(announce);
  const acceptRef = useRef(onAccept);
  const captureRef = useRef(captureSource);
  const digestRef = useRef(digestSource);
  const acceptanceEpochRef = useRef(0);
  announceRef.current = announce;
  acceptRef.current = onAccept;
  captureRef.current = captureSource;
  digestRef.current = digestSource;

  useEffect(() => () => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    runtimeRef.current?.dispose();
    runtimeRef.current = null;
  }, []);

  // An accepted mask belongs only to the review ring that minted its token.
  // Cleanup runs before a replacement ring commits and on unmount, so an
  // older asynchronous token completion cannot publish into either surface.
  useLayoutEffect(() => () => {
    acceptanceEpochRef.current += 1;
  }, [ringKey]);

  // A ring that changes invalidates everything derived from the previous one.
  useEffect(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setStatus('idle');
    setDerived([]);
    setChosen('ring');
    setBinding(null);
  }, [ringKey]);

  const findMatch = useCallback(() => {
    if (controllerRef.current) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    setStatus('matching');
    announceRef.current?.(CIRCLE_IT_MATCHING_STATUS);
    const runtime = runtimeRef.current ?? (createRuntime ? createRuntime() : new LocalSegmentationRuntime());
    runtimeRef.current = runtime;
    const finish = () => { if (controllerRef.current === controller) controllerRef.current = null; };
    void (async () => {
      await runtime.initialize(controller.signal);
      const source = captureRef.current();
      if (!source) throw new Error('The local selection source is unavailable.');
      const sourceDigest = await digestRef.current(source.rgba);
      const bound: LocalSegmentationSourceBinding = Object.freeze({
        source: Object.freeze({}), document: source.document, documentId: source.documentId,
        revision: source.revision, generation: source.generation, sourceDigest,
        width: source.width, height: source.height,
      });
      if (source.width * source.height !== ringAlpha8.length) throw new Error('The ring does not match this document.');
      const kinds = skyRequested ? [...BASE_KINDS, 'sky-estimate' as const] : BASE_KINDS;
      const results = await runtime.segmentSelectionSet({ binding: bound, rgba: source.rgba, kinds, signal: controller.signal });
      // CR7 § 3.4 — a completion that outlived its request draws nothing and is
      // discarded without announcement. The controller identity IS the request.
      if (controller.signal.aborted || controllerRef.current !== controller) return;
      const scored: DerivedCandidate[] = [];
      for (const result of results) {
        const alpha8 = readLocalSegmentationSelectionCandidateAlpha8(result.candidate);
        if (!alpha8 || alpha8.length !== ringAlpha8.length) continue;
        scored.push({ kind: result.kind, candidate: result.candidate, score: scoreCircleItCandidateV1(result.kind, ringAlpha8, alpha8) });
      }
      const ranking = rankCircleItCandidatesV1(scored.map((entry) => entry.score));
      finish();
      setBinding(bound);
      setDerived(scored);
      if (ranking.suggested === null) {
        setChosen('ring');
        setStatus('no-match');
        return;
      }
      setChosen(ranking.suggested);
      setStatus('ready');
      const winner = scored.find((entry) => entry.kind === ranking.suggested);
      if (winner) {
        announceRef.current?.(circleItCandidateReadyAnnouncement(
          CIRCLE_IT_CANDIDATE_LABELS[ranking.suggested],
          circleItCoverageText(winner.score.ringCoverageBps),
        ));
      }
    })().catch((error: unknown) => {
      if (controllerRef.current === controller) controllerRef.current = null;
      if (controller.signal.aborted || error instanceof LocalSegmentationCancelledError) return;
      setStatus('failed');
    });
  }, [createRuntime, ringAlpha8, skyRequested]);

  const chosenCandidate = useMemo(
    () => derived.find((entry) => entry.kind === chosen) ?? null,
    [chosen, derived],
  );

  /**
   * Is the document the candidate was derived over still the one on screen?
   *
   * Identity, id, revision, generation and dimensions are the drift class the
   * binding exists to refuse. The source digest is deliberately not re-hashed
   * here: re-reading and hashing the full composite on every press would put a
   * multi-megabyte readback inside the consent path, and any change that moved
   * pixels also moved the revision.
   */
  const bindingStillCurrent = useCallback((bound: LocalSegmentationSourceBinding): boolean => {
    // CR7_RING_GUARD_BINDING_CURRENT
    const live = captureRef.current();
    return live !== null
      && live.document === bound.document
      && live.documentId === bound.documentId
      && live.revision === bound.revision
      && live.generation === bound.generation
      && live.width === bound.width
      && live.height === bound.height;
  }, []);

  const accept = useCallback(() => {
    const featherPx = circleItFeatherPx(featherRadius);
    const acceptanceEpoch = acceptanceEpochRef.current + 1;
    acceptanceEpochRef.current = acceptanceEpoch;
    const width = binding?.width ?? 0;
    const height = binding?.height ?? 0;
    if (!chosenCandidate) {
      // `Keep Ring Selection`: the geometry is the person's own, so it needs no
      // model acceptance token — only a document to publish against.
      const source = captureRef.current();
      if (!source || source.width * source.height !== ringAlpha8.length) { setStatus('stale'); return; }
      const preview = circleItPreviewSelectionV1({ ring: ringAlpha8, candidate: null, width: source.width, height: source.height, featherPx });
      if (!preview) { setStatus('stale'); return; }
      acceptRef.current(preview, CIRCLE_IT_RING_LABEL);
      return;
    }
    if (!binding || !bindingStillCurrent(binding)) { setStatus('stale'); return; }
    const token = mintLocalSegmentationSelectionAcceptanceToken(chosenCandidate.candidate, binding);
    if (!token) { setStatus('stale'); return; }
    const publish = acceptRef.current;
    void consumeAcceptanceToken(token, chosenCandidate.candidate, binding)
      .then((accepted) => {
        if (acceptanceEpochRef.current !== acceptanceEpoch || !bindingStillCurrent(binding)) return;
        if (!accepted) { setStatus('stale'); return; }
        const alpha8 = readAcceptedLocalSegmentationSelectionAlpha8(accepted);
        if (!alpha8) { setStatus('stale'); return; }
        const preview = circleItPreviewSelectionV1({ ring: ringAlpha8, candidate: alpha8, width, height, featherPx });
        if (!preview) { setStatus('stale'); return; }
        publish(preview, CIRCLE_IT_CANDIDATE_LABELS[chosenCandidate.kind]);
      })
      .catch(() => {
        if (acceptanceEpochRef.current === acceptanceEpoch && bindingStillCurrent(binding)) setStatus('stale');
      });
  }, [binding, bindingStillCurrent, chosenCandidate, consumeAcceptanceToken, featherRadius, ringAlpha8]);

  const drawAgain = useCallback(() => {
    acceptanceEpochRef.current += 1;
    onDrawAgain?.();
  }, [onDrawAgain]);

  const cancel = useCallback(() => {
    acceptanceEpochRef.current += 1;
    onCancel();
  }, [onCancel]);

  const chooseCandidate = useCallback((kind: CircleItCandidateKindV1) => {
    acceptanceEpochRef.current += 1;
    setChosen(kind);
  }, []);

  const rows: readonly { readonly kind: CircleItCandidateKindV1; readonly score: CircleItCandidateScoreV1 | null }[] = useMemo(() => {
    const semantic = derived.map((entry) => ({ kind: entry.kind as CircleItCandidateKindV1, score: entry.score }));
    return [...semantic, { kind: 'ring' as const, score: null }];
  }, [derived]);

  const message = status === 'no-match' ? CIRCLE_IT_NO_MATCH_MESSAGE
    : status === 'failed' ? CIRCLE_IT_COLD_FAILURE_MESSAGE
      : status === 'stale' ? CIRCLE_IT_STALE_MESSAGE
        : null;

  return (
    <section
      aria-busy={status === 'matching'}
      aria-label={CIRCLE_IT_CANDIDATE_GROUP_LABEL}
      className="pointer-events-auto absolute left-1/2 z-30 w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 rounded-lg border border-border bg-panel p-3 shadow-lg"
      data-testid="circle-it-candidate-host"
      /*
       * The ONE pointer handler on this surface, and it resolves nothing.
       *
       * This panel renders inside the canvas section, which takes pointer
       * capture on pointer-down; without this, a real press on Use Selected
       * Region is swallowed by the capture and the canvas starts a fresh ring
       * under the control the person is pressing. Proven in Chromium on
       * 2026-09-05: the first run of `circle-it.agent-run.browser.spec.ts`
       * pressed the accept control and NOTHING happened — no selection, no
       * History entry, the panel still open: the canvas section's pointer
       * capture swallowed the press.
       *
       * `stopPropagation` is all it does. It cannot accept, publish, choose, or
       * cancel, and `circleItConsent.contract.test.ts` pins that it stays that
       * way.
       */
      onPointerDown={(event) => { event.stopPropagation(); }}
      /*
       * CR6c — the review sits above CR1's phone strip, not under it.
       *
       * `bottom-4` was a viewport-relative guess that held only while nothing
       * else occupied the bottom of the canvas. North-star § 11.39's ring seat
       * puts a non-modal strip exactly there, and Chromium proved the cost on
       * 2026-09-05: at 375 px the strip covered this panel, a touch aimed at
       * `Use Selected Region` landed on the strip's own control instead, and
       * the ring was withdrawn by the press meant to accept it. The shipped
       * remedy is the published measured inset the notification trigger already
       * reads (`--agent-canvas-reply-peek-inset`), which is `0px` whenever no
       * strip is on screen — so the desktop geometry is byte-identical.
       */
      style={CIRCLE_IT_HOST_INSET_STYLE}
    >
      {status === 'matching' ? (
        <p className="text-[12px] leading-5 text-secondary">{CIRCLE_IT_MATCHING_STATUS}</p>
      ) : null}
      {message ? <p className="text-[12px] leading-5 text-secondary">{message}</p> : null}
      {status === 'idle' ? (
        <button
          className="focus-ring min-h-11 w-full rounded border border-border px-3 hover:bg-hover"
          onClick={findMatch}
          type="button"
        >
          {fromRing ? CIRCLE_IT_FIND_MATCH_LABEL : CIRCLE_IT_MATCH_SELECTION_LABEL}
        </button>
      ) : null}
      {rows.length > 1 ? (
        <RadioGroup
          className="mt-2 gap-1"
          hideLabel
          label={CIRCLE_IT_CANDIDATE_GROUP_LABEL}
          name="circle-it-candidate"
          // Choosing is not accepting. This changes what the preview shows
          // and nothing else — the cr6 lesson that a press must never
          // resolve its own audition.
          onValueChange={(value) => chooseCandidate(value as CircleItCandidateKindV1)}
          options={rows.map((row) => ({
            value: row.kind,
            label: (
              <span className="inline-flex flex-wrap items-center gap-2">
                <span className="text-[12px] leading-5">{CIRCLE_IT_CANDIDATE_LABELS[row.kind]}</span>
                {row.score ? (
                  <span className="text-[12px] leading-5 text-secondary">{circleItOverlapSummary(row.score.ringCoverageBps)}</span>
                ) : null}
              </span>
            ),
          }))}
          rowClassName="min-h-11 w-full rounded px-2 hover:bg-hover"
          value={chosen}
        />
      ) : null}
      {rows.some((row) => row.kind === 'sky-estimate') ? (
        <p className="mt-2 text-[12px] leading-5 text-secondary">{CIRCLE_IT_SKY_EXPLANATION}</p>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          className="focus-ring min-h-11 rounded bg-action px-3 text-white hover:bg-action-hover"
          data-testid="circle-it-accept"
          onClick={accept}
          type="button"
        >
          {CIRCLE_IT_ACCEPT_LABEL}
        </button>
        {onDrawAgain ? (
          <button className="focus-ring min-h-11 rounded border border-border px-3 hover:bg-hover" onClick={drawAgain} type="button">
            {CIRCLE_IT_DRAW_AGAIN_LABEL}
          </button>
        ) : null}
        <button className="focus-ring min-h-11 rounded border border-border px-3 hover:bg-hover" onClick={cancel} type="button">
          {CIRCLE_IT_CANCEL_LABEL}
        </button>
      </div>
    </section>
  );
}
