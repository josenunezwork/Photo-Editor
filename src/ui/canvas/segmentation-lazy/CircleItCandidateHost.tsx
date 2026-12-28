import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { AlertCircle, Check, CircleDashed, LassoSelect, ScanSearch } from 'lucide-react';

import {
  consumeLocalSegmentationSelectionAcceptanceToken,
  mintLocalSegmentationSelectionAcceptanceToken,
  readAcceptedLocalSegmentationSelectionAlpha8,
  readLocalSegmentationSelectionCandidateAlpha8,
  type LocalSegmentationSelectionCandidate,
  type LocalSegmentationSelectionCandidateKind,
  type LocalSegmentationSourceBinding,
} from '@/lib/automation/spatial/localSegmentation';
import { SPATIAL_MASK_MAX_PIXELS } from '@/lib/automation/spatial/spatialMaskLimits';
import { choiceCardLabel } from '@/ui/primitives/choiceCard';
import { ProgressFill } from '@/ui/primitives/ProgressFill';
import {
  DIALOG_ACTION_HEIGHT_CLASS,
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_RICH_TITLE_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
} from '@/ui/primitives/dialogLayout';
import { DialogIconTile } from '@/ui/primitives/dialogParts';
import { sha256Bytes } from '@/lib/automation/core/digest';
import type { PointShape, Selection } from '@/model/Selection';

import { SELECTION_BAR_BOTTOM_INSET_CLASS } from '@/ui/canvas/overlay/canvasCornerSeats';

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
  CIRCLE_IT_THING_LABEL,
  circleItCandidateReadyAnnouncement,
  circleItCoverageText,
  circleItOverlapSummary,
} from './circleItCopy';
import {
  circleItFeatherPx,
  circleItPreviewSelectionV1,
  circleItRingAlpha8V1,
  isCircleItCandidateVisibleV1,
  rankCircleItCandidatesV1,
  scoreCircleItCandidateV1,
  selectionPlaneAtSize,
  type CircleItCandidateKindV1,
  type CircleItCandidateScoreV1,
} from './circleItCandidateModel';
import { LocalSegmentationCancelledError, LocalSegmentationRuntime } from './localSegmentationRuntime';
import type { CaptureLocalSegmentationSource, LocalSegmentationSourceNow } from './LocalSegmentationSelectionHost';
import { thingInRing } from './thingInRing';
import { EnergyMark } from '@/ui/primitives/energyMark';
import { energyView } from '@/ui/primitives/energy';

const SPIN_WORKING = energyView('working');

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
    thing: CIRCLE_IT_THING_LABEL,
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
  readonly captureSource: CaptureLocalSegmentationSource;
  /** The photo in front at this moment. A press asks this: reading all its pixels would hold the window still. */
  readonly sourceNow: () => LocalSegmentationSourceNow | null;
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
  /** Test seam only; production looks at the part of the photo round the ring, on this device. */
  readonly findThing?: typeof thingInRing;
  /** Test seam only; production computes the fixed local-selection source digest. */
  readonly digestSource?: (rgba: Uint8Array) => Promise<string>;
  /** Test seam only; production consumes the opaque local acceptance token. */
  readonly consumeAcceptanceToken?: typeof consumeLocalSegmentationSelectionAcceptanceToken;
}

interface CandidateMaskThumb {
  readonly width: number;
  readonly height: number;
  readonly ringPath: string;
  readonly candidatePath: string;
  readonly intersectionPath: string;
}

interface DerivedCandidate {
  readonly kind: LocalSegmentationSelectionCandidateKind | 'thing';
  /** The people model's answer, or the plane of the thing that was found in the ring. */
  readonly candidate: LocalSegmentationSelectionCandidate | Uint8Array;
  readonly score: CircleItCandidateScoreV1;
  readonly maskThumb: CandidateMaskThumb | null;
}

const BASE_KINDS: readonly LocalSegmentationSelectionCandidateKind[] = ['subject', 'background', 'skin'];

const CIRCLE_IT_HEADER_TITLE = 'Which part did you mean?';
const MASK_THUMB_MAX_SIDE = 32;

/**
 * The one place this panel's bottom offset is written.
 *
 * Reuses `canvasCornerSeats`'s bar-clearing seat (`3.5rem` on fine pointers,
 * `4.5rem` on coarse, plus `--agent-canvas-reply-peek-inset`) instead of a
 * viewport-relative `bottom-4` or `1rem` offset:
 * - Clears the floating canvas bottom bar (`CanvasViewBar`, notification bell,
 *   and `AutomationJobsLauncher` at `0.75rem + VIEW_BAR_HEIGHT_REM`) by `0.5rem`
 *   in both pointer tiers so the bar never covers the picker's button row.
 * - Preserves CR6c's measured phone-peek lift (`--agent-canvas-reply-peek-inset`,
 *   `0px` when no strip is on screen), which an inline style cannot pair with a
 *   coarse-pointer media query.
 */
const CIRCLE_IT_HOST_INSET_CLASS = SELECTION_BAR_BOTTOM_INSET_CLASS;

const SECONDARY_BUTTON_CLASS =
  `btn btn-quiet focus-ring mo-press ${DIALOG_ACTION_HEIGHT_CLASS} rounded bg-button-fill px-3 text-[12px] font-medium text-primary ` +
  'transition-[color,background-color,box-shadow,transform] duration-[var(--motion-fast)] ease-pro ' +
  'hover:bg-button-fill-hover';

/**
 * Downsamples a candidate mask + ring pair once into run-length-encoded SVG
 * paths (<=32x32 grid) so choice-card thumbnails stay O(1) on 12+ MP photos,
 * track theme tokens directly, and never retain full-resolution alpha buffers.
 */
function buildCandidateMaskThumb(
  alpha8: Uint8Array,
  ringAlpha8: Uint8Array,
  sourceWidth: number,
  sourceHeight: number,
): CandidateMaskThumb | null {
  if (sourceWidth <= 0 || sourceHeight <= 0 || alpha8.length !== sourceWidth * sourceHeight) return null;
  const scale = Math.min(MASK_THUMB_MAX_SIDE / sourceWidth, MASK_THUMB_MAX_SIDE / sourceHeight);
  const thumbWidth = Math.max(1, Math.min(MASK_THUMB_MAX_SIDE, Math.round(sourceWidth * scale)));
  const thumbHeight = Math.max(1, Math.min(MASK_THUMB_MAX_SIDE, Math.round(sourceHeight * scale)));
  const ringParts: string[] = [];
  const candidateParts: string[] = [];
  const intersectionParts: string[] = [];
  const sample = (tx: number, rowOffset: number): 0 | 1 | 2 | 3 => {
    const sx = Math.min(sourceWidth - 1, Math.floor(((tx + 0.5) * sourceWidth) / thumbWidth));
    const idx = rowOffset + sx;
    const inCandidate = alpha8[idx] === 255;
    const inRing = ringAlpha8[idx] === 255;
    return inCandidate ? (inRing ? 3 : 2) : (inRing ? 1 : 0);
  };
  for (let ty = 0; ty < thumbHeight; ty += 1) {
    const sy = Math.min(sourceHeight - 1, Math.floor(((ty + 0.5) * sourceHeight) / thumbHeight));
    const rowOffset = sy * sourceWidth;
    let tx = 0;
    while (tx < thumbWidth) {
      const state = sample(tx, rowOffset);
      let end = tx + 1;
      while (end < thumbWidth && sample(end, rowOffset) === state) end += 1;
      if (state !== 0) {
        const segment = `M${tx.toString()} ${ty.toString()}h${(end - tx).toString()}v1h-${(end - tx).toString()}Z`;
        if (state === 3) intersectionParts.push(segment);
        else if (state === 2) candidateParts.push(segment);
        else ringParts.push(segment);
      }
      tx = end;
    }
  }
  return {
    width: thumbWidth,
    height: thumbHeight,
    ringPath: ringParts.join(''),
    candidatePath: candidateParts.join(''),
    intersectionPath: intersectionParts.join(''),
  };
}

function CandidateMaskPreview({
  selected,
  thumb,
}: {
  readonly selected: boolean;
  readonly thumb: CandidateMaskThumb;
}) {
  return (
    <span
      aria-hidden="true"
      className={
        'checkerboard flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded bg-inset p-0.5 ' +
        (selected
          ? 'shadow-[inset_0_0_0_1px_var(--accent)]'
          : 'shadow-[inset_0_0_0_1px_var(--hairline)]')
      }
      data-circle-it-mask-thumb=""
    >
      <svg
        className="h-full w-full"
        preserveAspectRatio="xMidYMid meet"
        shapeRendering="crispEdges"
        viewBox={`0 0 ${thumb.width.toString()} ${thumb.height.toString()}`}
      >
        {thumb.ringPath ? <path d={thumb.ringPath} fill="var(--text-muted)" fillOpacity={0.28} /> : null}
        {thumb.candidatePath ? <path d={thumb.candidatePath} fill="var(--accent)" fillOpacity={0.34} /> : null}
        {thumb.intersectionPath ? <path d={thumb.intersectionPath} fill="var(--accent)" fillOpacity={0.92} /> : null}
      </svg>
    </span>
  );
}

/**
 * Rating a kind, making the selection and drawing it each walk every pixel of the photo. Awaited between two of them: in one
 * task they hold the window for their sum. Whatever could have changed meanwhile is checked again afterwards.
 */
const nextTask = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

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
  sourceNow,
  onAccept,
  onCancel,
  onDrawAgain,
  announce,
  createRuntime,
  findThing = thingInRing,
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
  const sourceNowRef = useRef(sourceNow);
  const digestRef = useRef(digestSource);
  const acceptanceEpochRef = useRef(0);
  announceRef.current = announce;
  acceptRef.current = onAccept;
  captureRef.current = captureSource;
  sourceNowRef.current = sourceNow;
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
      const source = await captureRef.current(SPATIAL_MASK_MAX_PIXELS);
      if (controller.signal.aborted) return;
      if (!source) throw new Error('The local selection source is unavailable.');
      const sourceDigest = await digestRef.current(source.rgba);
      const bound: LocalSegmentationSourceBinding = Object.freeze({
        source: Object.freeze({}), document: source.document, documentId: source.documentId,
        revision: source.revision, generation: source.generation, sourceDigest,
        width: source.rgbaWidth, height: source.rgbaHeight,
      });
      if (source.width !== width || source.height !== height) throw new Error('The ring does not match this document.');
      const ring = selectionPlaneAtSize(ringAlpha8, width, height, bound.width, bound.height);
      const kinds = skyRequested ? [...BASE_KINDS, 'sky-estimate' as const] : BASE_KINDS;
      const [results, thing] = await Promise.all([
        runtime.segmentSelectionSet({ binding: bound, rgba: source.rgba, kinds, signal: controller.signal }),
        findThing({ rgba: source.rgba, width: bound.width, height: bound.height, documentId: bound.documentId }, ring, controller.signal).catch(() => null),
      ]);
      // CR7 § 3.4 — a completion that outlived its request draws nothing and is
      // discarded without announcement. The controller identity IS the request.
      if (controller.signal.aborted || controllerRef.current !== controller) return;
      const scored: DerivedCandidate[] = thing ? [{
        kind: 'thing', candidate: thing, score: scoreCircleItCandidateV1('thing', ring, thing), maskThumb: buildCandidateMaskThumb(thing, ring, bound.width, bound.height),
      }] : [];
      for (const result of results) {
        await nextTask();
        if (controller.signal.aborted || controllerRef.current !== controller) return;
        const alpha8 = readLocalSegmentationSelectionCandidateAlpha8(result.candidate);
        if (!alpha8 || alpha8.length !== ring.length) continue;
        scored.push({
          kind: result.kind,
          candidate: result.candidate,
          score: scoreCircleItCandidateV1(result.kind, ring, alpha8),
          maskThumb: buildCandidateMaskThumb(alpha8, ring, bound.width, bound.height),
        });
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
  }, [createRuntime, findThing, height, ringAlpha8, skyRequested, width]);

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
   * pixels also moved the revision. The dimensions are the photo's own: the
   * binding's are those of the smaller copy a large photo is looked at on.
   */
  const bindingStillCurrent = useCallback((bound: LocalSegmentationSourceBinding): boolean => {
    // CR7_RING_GUARD_BINDING_CURRENT
    const live = sourceNowRef.current();
    return live !== null
      && live.document === bound.document
      && live.documentId === bound.documentId
      && live.revision === bound.revision
      && live.generation === bound.generation
      && live.width === width
      && live.height === height;
  }, [height, width]);

  const accept = useCallback(() => {
    const featherPx = circleItFeatherPx(featherRadius);
    const acceptanceEpoch = acceptanceEpochRef.current + 1;
    acceptanceEpochRef.current = acceptanceEpoch;
    if (!chosenCandidate) {
      // `Keep Ring Selection`: the geometry is the person's own, so it needs no
      // model acceptance token — only a document to publish against.
      const source = sourceNowRef.current();
      if (!source || source.width * source.height !== ringAlpha8.length) { setStatus('stale'); return; }
      const preview = circleItPreviewSelectionV1({ ring: ringAlpha8, candidate: null, width: source.width, height: source.height, featherPx });
      if (!preview) { setStatus('stale'); return; }
      acceptRef.current(preview, CIRCLE_IT_RING_LABEL);
      return;
    }
    if (!binding || !bindingStillCurrent(binding)) { setStatus('stale'); return; }
    const { candidate: found, kind } = chosenCandidate;
    if (found instanceof Uint8Array) {
      // The search has held it to the ring already and lets a corner reach just over it: cut at the ring, the corner would be lost.
      const thing = selectionPlaneAtSize(found, binding.width, binding.height, width, height);
      const preview = circleItPreviewSelectionV1({ ring: thing, candidate: null, width, height, featherPx });
      if (!preview) { setStatus('stale'); return; }
      acceptRef.current(preview, CIRCLE_IT_CANDIDATE_LABELS[kind]);
      return;
    }
    const token = mintLocalSegmentationSelectionAcceptanceToken(found, binding);
    if (!token) { setStatus('stale'); return; }
    const publish = acceptRef.current;
    const superseded = () => acceptanceEpochRef.current !== acceptanceEpoch || !bindingStillCurrent(binding);
    void consumeAcceptanceToken(token, found, binding)
      .then(async (accepted) => {
        if (superseded()) return;
        if (!accepted) { setStatus('stale'); return; }
        const alpha8 = readAcceptedLocalSegmentationSelectionAlpha8(accepted);
        if (!alpha8) { setStatus('stale'); return; }
        const candidate = selectionPlaneAtSize(alpha8, binding.width, binding.height, width, height);
        const preview = circleItPreviewSelectionV1({ ring: ringAlpha8, candidate, width, height, featherPx });
        if (!preview) { setStatus('stale'); return; }
        await nextTask();
        if (superseded()) return;
        publish(preview, CIRCLE_IT_CANDIDATE_LABELS[kind]);
      })
      .catch(() => {
        if (acceptanceEpochRef.current === acceptanceEpoch && bindingStillCurrent(binding)) setStatus('stale');
      });
  }, [binding, bindingStillCurrent, chosenCandidate, consumeAcceptanceToken, featherRadius, height, ringAlpha8, width]);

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

  const groupLabelId = useId();

  const rows: readonly {
    readonly kind: CircleItCandidateKindV1;
    readonly score: CircleItCandidateScoreV1 | null;
    readonly maskThumb: CandidateMaskThumb | null;
  }[] = useMemo(() => {
    const semantic = derived
      .filter((entry) => isCircleItCandidateVisibleV1(entry.score))
      .map((entry) => ({
        kind: entry.kind as CircleItCandidateKindV1,
        score: entry.score,
        maskThumb: entry.maskThumb,
      }));
    return [...semantic, { kind: 'ring' as const, score: null, maskThumb: null }];
  }, [derived]);

  const message = status === 'no-match' ? CIRCLE_IT_NO_MATCH_MESSAGE
    : status === 'failed' ? CIRCLE_IT_COLD_FAILURE_MESSAGE
      : status === 'stale' ? CIRCLE_IT_STALE_MESSAGE
        : null;

  return (
    <section
      aria-busy={status === 'matching'}
      aria-label={CIRCLE_IT_CANDIDATE_GROUP_LABEL}
      className={`pointer-events-auto absolute left-1/2 z-page w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 overflow-hidden rounded-dialog bg-elevated text-primary [box-shadow:var(--shadow-dialog)] ${CIRCLE_IT_HOST_INSET_CLASS}`}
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
    >
      <div className="flex items-center gap-2.5 px-4 pb-2 pt-3">
        <DialogIconTile icon={LassoSelect} tone="tool" />
        <h2 className={DIALOG_RICH_TITLE_CLASS}>{CIRCLE_IT_HEADER_TITLE}</h2>
      </div>
      <div className="space-y-2.5 px-4 pb-3.5 pt-1">
        {status === 'matching' ? (
          <div className="flex items-center gap-2 rounded-floating bg-control-fill px-3 py-2 text-[12px] text-secondary">
            <span aria-hidden="true" className="inline-flex shrink-0"><EnergyMark view={SPIN_WORKING} ask={false} /></span>
            <p className="leading-5">{CIRCLE_IT_MATCHING_STATUS}</p>
          </div>
        ) : null}
        {message ? (
          <div
            className={
              'flex items-start gap-2 rounded-floating px-3 py-2 text-[12px] leading-5 ' +
              (status === 'stale' ? 'bg-warn-surface text-primary' : 'bg-control-fill text-secondary')
            }
          >
            <AlertCircle
              aria-hidden="true"
              className={'mt-0.5 h-3.5 w-3.5 shrink-0 ' + (status === 'stale' ? 'text-warn' : 'text-muted')}
            />
            <p>{message}</p>
          </div>
        ) : null}
        {status === 'idle' ? (
          <button
            className="btn btn-quiet focus-ring mo-press flex min-h-11 w-full items-center justify-center gap-1.5 rounded-floating bg-button-fill px-3 py-2 text-[13px] font-medium text-primary transition-[background-color,transform] duration-[var(--motion-fast)] ease-pro hover:bg-button-fill-hover md:min-h-9 [@media(pointer:coarse)]:min-h-11"
            onClick={findMatch}
            type="button"
          >
            <ScanSearch aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={2} />
            {fromRing ? CIRCLE_IT_FIND_MATCH_LABEL : CIRCLE_IT_MATCH_SELECTION_LABEL}
          </button>
        ) : null}
        {status !== 'no-match' && rows.length > 1 ? (
          <div aria-labelledby={groupLabelId} className="flex flex-col gap-1.5" role="radiogroup">
            <span className="sr-only" id={groupLabelId}>{CIRCLE_IT_CANDIDATE_GROUP_LABEL}</span>
            {rows.map((row) => {
              const selected = chosen === row.kind;
              const isRing = row.kind === 'ring';
              // Choosing is not accepting. This changes what the preview shows
              // and nothing else — the cr6 lesson that a press must never
              // resolve its own audition.
              if (isRing) {
                return (
                  <label
                    className={
                      'mt-0.5 flex min-h-11 cursor-pointer items-center gap-2.5 rounded-floating px-2.5 py-1.5 transition-[background-color,color] duration-150 ease-pro focus-ring-has md:min-h-9 [@media(pointer:coarse)]:min-h-11 ' +
                      (selected
                        ? 'bg-accent-surface text-primary'
                        : 'text-secondary hover:bg-control-fill hover:text-primary')
                    }
                    data-circle-it-option="ring"
                    key={row.kind}
                  >
                    <input
                      checked={selected}
                      className="sr-only"
                      name="circle-it-candidate"
                      onChange={() => chooseCandidate(row.kind)}
                      type="radio"
                      value={row.kind}
                    />
                    <span
                      aria-hidden="true"
                      className={'flex h-6 w-6 shrink-0 items-center justify-center rounded ' + (selected ? 'bg-action text-on-action' : 'text-muted')}
                    >
                      <CircleDashed className="h-3.5 w-3.5" strokeWidth={2} />
                    </span>
                    <span className={'min-w-0 flex-1 text-[12px] leading-4 ' + (selected ? 'font-medium text-primary' : 'text-secondary')}>
                      {CIRCLE_IT_CANDIDATE_LABELS[row.kind]}
                    </span>
                    {selected ? (
                      <span
                        aria-hidden="true"
                        className="flex h-4 w-4 shrink-0 animate-pop-in items-center justify-center rounded-full bg-action text-on-action"
                      >
                        <Check className="h-2.5 w-2.5" strokeWidth={3} />
                      </span>
                    ) : (
                      <span
                        aria-hidden="true"
                        className="h-4 w-4 shrink-0 rounded-full shadow-[inset_0_0_0_1.5px_var(--control-track)]"
                      />
                    )}
                  </label>
                );
              }
              const coveragePct = row.score
                ? Math.max(0, Math.min(100, Math.round(row.score.ringCoverageBps / 100)))
                : 0;
              return (
                <label
                  className={
                    'flex min-h-11 cursor-pointer items-center gap-2.5 rounded-floating px-2.5 py-2 ' + choiceCardLabel(selected)
                  }
                  data-circle-it-option={row.kind}
                  key={row.kind}
                >
                  <input
                    checked={selected}
                    className="sr-only"
                    name="circle-it-candidate"
                    onChange={() => chooseCandidate(row.kind)}
                    type="radio"
                    value={row.kind}
                  />
                  {row.maskThumb ? <CandidateMaskPreview selected={selected} thumb={row.maskThumb} /> : null}
                  <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="min-w-0 text-[13px] font-medium leading-4 text-primary">
                        {CIRCLE_IT_CANDIDATE_LABELS[row.kind]}
                      </span>
                      {row.score ? (
                        <span className="shrink-0 text-[11px] leading-4 tabular-nums text-secondary">
                          {circleItOverlapSummary(row.score.ringCoverageBps)}
                        </span>
                      ) : null}
                    </span>
                    {row.score ? (
                      <span
                        aria-hidden="true"
                        className="block h-1.5 w-full overflow-hidden rounded-full bg-control-track"
                        data-circle-it-coverage-bar=""
                      >
                        <ProgressFill percent={coveragePct} tone={selected ? 'bg-accent' : 'bg-secondary'} />
                      </span>
                    ) : null}
                  </span>
                  {selected ? (
                    <span
                      aria-hidden="true"
                      className="flex h-4 w-4 shrink-0 animate-pop-in items-center justify-center rounded-full bg-action text-on-action"
                    >
                      <Check className="h-2.5 w-2.5" strokeWidth={3} />
                    </span>
                  ) : (
                    <span
                      aria-hidden="true"
                      className="h-4 w-4 shrink-0 rounded-full shadow-[inset_0_0_0_1.5px_var(--control-track)]"
                    />
                  )}
                </label>
              );
            })}
          </div>
        ) : null}
        {status !== 'no-match' && rows.some((row) => row.kind === 'sky-estimate') ? (
          <p className="rounded bg-warn-surface px-2.5 py-1.5 text-[11px] leading-4 text-primary">
            {CIRCLE_IT_SKY_EXPLANATION}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-hairline bg-dialog-footer px-4 py-2.5">
        <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={cancel} type="button">
          {CIRCLE_IT_CANCEL_LABEL}
        </button>
        {onDrawAgain ? (
          <button className={SECONDARY_BUTTON_CLASS} onClick={drawAgain} type="button">
            {CIRCLE_IT_DRAW_AGAIN_LABEL}
          </button>
        ) : null}
        <button
          className={DIALOG_SUBMIT_BUTTON_CLASS}
          data-testid="circle-it-accept"
          disabled={status === 'matching'}
          onClick={accept}
          type="button"
        >
          {CIRCLE_IT_ACCEPT_LABEL}
        </button>
      </div>
    </section>
  );
}
