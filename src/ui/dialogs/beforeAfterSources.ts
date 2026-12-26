import type { Compositor } from '@/engine/Compositor';
import { canvasPointMoveOf } from '@/lib/document/canvasPointMoves';
import { openedPhotoPlacement } from '@/lib/effect/openedPhotoPlacement';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import {
  BEFORE_AFTER_MAX_STEPS,
  measureFrameDifference,
  selectFilmSteps,
} from '@/lib/movingPicture/beforeAfterPlan';
import type { BeforeAfterFrameSources } from '@/lib/movingPicture/beforeAfterRenderer';
import type { RgbaFrame } from '@/lib/movingPicture/frameRenderer';
import { detectMainSubjectFocus } from '@/lib/movingPicture/mainSubjectFocus';
import type { FocalPoint } from '@/lib/movingPicture/movingPicturePlan';
import type { Document } from '@/model/Document';
import { historyCommandDocumentSnapshots } from '@/state/editorStore';
import type { Command } from '@/state/history';

import {
  buildLayerStageDocuments,
  captureBeforeFrame,
  effectsBypassedDocument,
  readSample,
  sampleToRgbaFrame,
} from './movingPictureSources';

const MAX_HISTORY_READBACKS = 16;
const MIN_VISIBLE_BEFORE_AFTER_DIFF = 0.004;

export type BeforeAfterStepSource = 'history' | 'layers' | 'none';
export type BeforeAfterNoStepsReason = 'no-edits' | 'history-gone' | 'history-gone-using-layers' | null;

/** Selected checkpoint indices from the 960 px preview pass so export reads back only the chosen <=8 steps. */
export type BeforeAfterStepPlan =
  | {
    readonly source: 'history';
    readonly commandIndices: readonly number[];
    readonly deltas: readonly number[];
    readonly joinedCount: number;
  }
  | {
    readonly source: 'layers';
    readonly stageIndices: readonly number[];
    readonly deltas: readonly number[];
    readonly joinedCount: number;
    readonly noStepsReason: BeforeAfterNoStepsReason;
  }
  | {
    readonly source: 'none';
    readonly noStepsReason: BeforeAfterNoStepsReason;
  };

export interface CapturedBeforeAfterSources extends BeforeAfterFrameSources {
  readonly hasBeforeAfter: boolean;
  readonly hasSteps: boolean;
  readonly stepSource: BeforeAfterStepSource;
  readonly noStepsReason: BeforeAfterNoStepsReason;
  readonly stepCount: number;
  readonly joinedStepCount: number;
  readonly stepPlan: BeforeAfterStepPlan;
  readonly autoFocus: FocalPoint;
  readonly sourceLongEdge: number;
}

interface TaggedRgbaFrame extends RgbaFrame {
  readonly sourceIndex: number | null;
}

/** Whether a historical frame is already aligned with the final document and needs no resampling. */
export function isFrameAlreadyAligned(
  frame: { readonly width: number; readonly height: number },
  fromDoc: { readonly w: number; readonly h: number },
  toDoc: { readonly w: number; readonly h: number },
  laterCommands: readonly Command[],
  targetW: number,
  targetH: number,
): boolean {
  return (
    frame.width === targetW
    && frame.height === targetH
    && fromDoc.w === toDoc.w
    && fromDoc.h === toDoc.h
    && laterCommands.every((cmd) => canvasPointMoveOf(cmd) === null)
  );
}

/**
 * Places a historical frame captured at an earlier document state (before crop, turn, flip, or resize)
 * into the final document's `(targetW, targetH)` coordinate frame using the same placement math.
 */
export function alignFrameToTarget(
  frame: RgbaFrame,
  fromDoc: { readonly w: number; readonly h: number },
  toDoc: { readonly w: number; readonly h: number },
  laterCommands: readonly Command[],
  targetW: number,
  targetH: number,
): RgbaFrame {
  if (isFrameAlreadyAligned(frame, fromDoc, toDoc, laterCommands, targetW, targetH)) {
    return frame;
  }
  const srcCanvas = new OffscreenCanvas(frame.width, frame.height);
  const srcCtx = srcCanvas.getContext('2d');
  const dstCanvas = new OffscreenCanvas(targetW, targetH);
  const dstCtx = dstCanvas.getContext('2d', { willReadFrequently: true });
  if (!srcCtx || !dstCtx) {
    srcCanvas.width = 0;
    dstCanvas.width = 0;
    return frame;
  }
  try {
    srcCtx.putImageData(new ImageData(new Uint8ClampedArray(frame.data), frame.width, frame.height), 0, 0);
    const place = openedPhotoPlacement(fromDoc, toDoc, laterCommands);
    const scaleX = targetW / Math.max(1, toDoc.w);
    const scaleY = targetH / Math.max(1, toDoc.h);
    const toTarget = (x: number, y: number) => {
      const pt = place({ x, y });
      return { x: pt.x * scaleX, y: pt.y * scaleY };
    };
    const origin = toTarget(0, 0);
    const right = toTarget(fromDoc.w, 0);
    const down = toTarget(0, fromDoc.h);

    dstCtx.imageSmoothingEnabled = true;
    dstCtx.imageSmoothingQuality = 'high';
    dstCtx.setTransform(
      (right.x - origin.x) / Math.max(1, frame.width),
      (right.y - origin.y) / Math.max(1, frame.width),
      (down.x - origin.x) / Math.max(1, frame.height),
      (down.y - origin.y) / Math.max(1, frame.height),
      origin.x,
      origin.y,
    );
    dstCtx.drawImage(srcCanvas, 0, 0);
    dstCtx.setTransform(1, 0, 0, 1, 0, 0);
    return { width: targetW, height: targetH, data: dstCtx.getImageData(0, 0, targetW, targetH).data };
  } finally {
    srcCanvas.width = 0;
    srcCanvas.height = 0;
    dstCanvas.width = 0;
    dstCanvas.height = 0;
  }
}

interface HistorySnapshotCandidate {
  readonly commandIndex: number;
  readonly snapshot: Document;
}

/**
 * Extracts visually distinct `Document` checkpoints from the undo stack without mutating
 * the open document or History. Subsamples evenly if History has more than `MAX_HISTORY_READBACKS`
 * checkpoints so GPU readback stays quick even on long sessions.
 */
export function collectHistoryStepSnapshots(
  document: Document,
  undoStack: readonly Command[],
): readonly HistorySnapshotCandidate[] {
  const candidates: HistorySnapshotCandidate[] = [];
  let prevLayers: Document['layers'] | null = null;
  let prevW = -1;
  let prevH = -1;

  for (let i = 0; i < undoStack.length; i += 1) {
    const snap = historyCommandDocumentSnapshots(undoStack[i]!)?.after;
    if (!snap) continue;
    // Selection-only or active-layer changes keep the exact same layers reference and size.
    if (snap.layers === prevLayers && snap.width === prevW && snap.height === prevH) continue;
    prevLayers = snap.layers;
    prevW = snap.width;
    prevH = snap.height;
    // The final document state is already captured as `after`.
    if (snap.layers === document.layers && snap.width === document.width && snap.height === document.height) continue;
    candidates.push({ commandIndex: i, snapshot: snap });
  }

  if (candidates.length <= MAX_HISTORY_READBACKS) return candidates;
  const sampled: HistorySnapshotCandidate[] = [];
  for (let s = 0; s < MAX_HISTORY_READBACKS; s += 1) {
    const idx = Math.round((s * (candidates.length - 1)) / (MAX_HISTORY_READBACKS - 1));
    const entry = candidates[idx];
    if (entry && sampled[sampled.length - 1] !== entry) sampled.push(entry);
  }
  return sampled;
}

/** Whether a cached capture is sharp enough and includes step frames when Film needs them. */
export function beforeAfterSourcesSatisfy(
  candidate: CapturedBeforeAfterSources | null,
  neededLongEdge: number,
  needSteps: boolean,
): boolean {
  return (
    candidate !== null
    && candidate.sourceLongEdge >= neededLongEdge - 2
    && (!needSteps || (candidate.hasSteps && candidate.stepSource !== 'none'))
  );
}

function measureConsecutiveDeltas(frames: readonly RgbaFrame[]): readonly number[] {
  const deltas: number[] = [];
  for (let i = 0; i < frames.length - 1; i += 1) {
    deltas.push(measureFrameDifference(frames[i]!, frames[i + 1]!));
  }
  return deltas;
}

/**
 * Captures read-only Before, After, and step-by-step frames from History's own states or
 * cumulative layers on a copy at `maxEdge`. Never touches the open photo, its History, or the canvas.
 * Pass `stepPlan` from the preview capture so high-res export reads back only the <=8 selected checkpoints.
 */
export async function captureBeforeAfterSources(params: {
  readonly compositor: Compositor;
  readonly document: Document;
  readonly undoStack: readonly Command[];
  readonly maxEdge: number;
  readonly includeSteps: boolean;
  readonly existing?: CapturedBeforeAfterSources | null;
  readonly stepPlan?: BeforeAfterStepPlan | null;
  readonly signal: AbortSignal;
}): Promise<CapturedBeforeAfterSources | null> {
  const { compositor, document: doc, existing, includeSteps, maxEdge, signal, stepPlan, undoStack } = params;
  if (maxEdge > 1024) {
    await awaitPendingFullResolutionUpgrade(doc.id);
    if (signal.aborted) return null;
  }

  const canReuseExisting = existing !== undefined
    && existing !== null
    && existing.sourceLongEdge >= maxEdge - 2;

  let after: RgbaFrame;
  let autoFocus: FocalPoint;
  if (canReuseExisting) {
    after = existing.after;
    autoFocus = existing.autoFocus;
  } else {
    const afterSample = await readSample(compositor, { ...doc, selection: null }, maxEdge, signal);
    if (!afterSample || signal.aborted) return null;
    autoFocus = detectMainSubjectFocus(afterSample);
    after = sampleToRgbaFrame(afterSample);
  }

  const stageDocs = buildLayerStageDocuments(doc);

  let before: RgbaFrame | null = canReuseExisting ? existing.before : null;
  if (!canReuseExisting) {
    before = await captureBeforeFrame(compositor, doc, undoStack, after.width, after.height, maxEdge, stageDocs, signal);
    if (signal.aborted) return null;

    // For documents started from a blank canvas (e.g. a poster), use the earliest History preimage.
    if (!before && undoStack.length > 0) {
      for (let i = 0; i < undoStack.length; i += 1) {
        const preimage = historyCommandDocumentSnapshots(undoStack[i]!)?.before;
        if (!preimage) continue;
        const sample = await readSample(compositor, { ...preimage, selection: null }, maxEdge, signal);
        if (signal.aborted) return null;
        if (sample) {
          before = alignFrameToTarget(
            sampleToRgbaFrame(sample),
            { w: preimage.width, h: preimage.height },
            { w: doc.width, h: doc.height },
            undoStack.slice(i),
            after.width,
            after.height,
          );
          break;
        }
      }
    }
  }

  const hasVisibleChange = before !== null && measureFrameDifference(before, after) >= MIN_VISIBLE_BEFORE_AFTER_DIFF;
  if (!hasVisibleChange || !before) {
    const nonePlan: BeforeAfterStepPlan = { source: 'none', noStepsReason: 'no-edits' };
    return {
      before: before ?? after,
      after,
      steps: [before ?? after, after],
      stepDeltas: [0],
      hasBeforeAfter: false,
      hasSteps: false,
      stepSource: 'none',
      noStepsReason: 'no-edits',
      stepCount: 0,
      joinedStepCount: 0,
      stepPlan: nonePlan,
      autoFocus,
      sourceLongEdge: Math.max(after.width, after.height),
    };
  }

  let steps: readonly RgbaFrame[] = canReuseExisting ? existing.steps : [before, after];
  let stepDeltas: readonly number[] = canReuseExisting ? existing.stepDeltas : [measureFrameDifference(before, after)];
  let stepSource: BeforeAfterStepSource = canReuseExisting ? existing.stepSource : 'none';
  let hasSteps = canReuseExisting ? existing.hasSteps : false;
  let noStepsReason: BeforeAfterNoStepsReason = canReuseExisting ? existing.noStepsReason : null;
  let joinedStepCount = canReuseExisting ? existing.joinedStepCount : 0;
  let resolvedStepPlan: BeforeAfterStepPlan = canReuseExisting
    ? existing.stepPlan
    : stepPlan ?? { source: 'none', noStepsReason: null };

  if (includeSteps && (!canReuseExisting || existing.stepSource === 'none')) {
    if (stepPlan) {
      // Export pass: only read back the exact <=8 checkpoints already chosen during the 960 px preview pass.
      if (stepPlan.source === 'history') {
        const middle: RgbaFrame[] = [];
        for (const commandIndex of stepPlan.commandIndices) {
          if (signal.aborted) return null;
          const cmd = undoStack[commandIndex];
          const snap = cmd ? historyCommandDocumentSnapshots(cmd)?.after : null;
          if (!snap) continue;
          const sample = await readSample(compositor, { ...snap, selection: null }, maxEdge, signal);
          if (signal.aborted) return null;
          if (!sample) continue;
          middle.push(alignFrameToTarget(
            sampleToRgbaFrame(sample),
            { w: snap.width, h: snap.height },
            { w: doc.width, h: doc.height },
            undoStack.slice(commandIndex + 1),
            after.width,
            after.height,
          ));
        }
        steps = [before, ...middle, after];
        stepDeltas = middle.length === stepPlan.commandIndices.length && stepPlan.deltas.length === steps.length - 1
          ? stepPlan.deltas
          : measureConsecutiveDeltas(steps);
        joinedStepCount = stepPlan.joinedCount;
        stepSource = 'history';
        hasSteps = steps.length >= 2;
        noStepsReason = null;
        resolvedStepPlan = stepPlan;
      } else if (stepPlan.source === 'layers') {
        const middle: RgbaFrame[] = [];
        for (const stageIndex of stepPlan.stageIndices) {
          if (signal.aborted) return null;
          const baseStage = stageDocs[stageIndex];
          if (!baseStage) continue;
          const stageDoc = stageIndex === 0 ? effectsBypassedDocument(baseStage) : baseStage;
          const sample = await readSample(compositor, stageDoc, maxEdge, signal);
          if (signal.aborted) return null;
          if (!sample) continue;
          middle.push(sampleToRgbaFrame(sample));
        }
        steps = [before, ...middle, after];
        stepDeltas = middle.length === stepPlan.stageIndices.length && stepPlan.deltas.length === steps.length - 1
          ? stepPlan.deltas
          : measureConsecutiveDeltas(steps);
        joinedStepCount = stepPlan.joinedCount;
        stepSource = 'layers';
        hasSteps = steps.length >= 2;
        noStepsReason = stepPlan.noStepsReason;
        resolvedStepPlan = stepPlan;
      } else {
        steps = [before, after];
        stepDeltas = [measureFrameDifference(before, after)];
        joinedStepCount = 0;
        stepSource = 'none';
        hasSteps = false;
        noStepsReason = stepPlan.noStepsReason;
        resolvedStepPlan = stepPlan;
      }
    } else {
      // Discovery pass (preview): evaluate candidates, join similar steps, and record the chosen plan.
      const hasHistory = undoStack.length > 0;
      const captureTaggedLayerCandidates = async (): Promise<readonly TaggedRgbaFrame[] | null> => {
        if (stageDocs.length < 2) return null;
        const frames: TaggedRgbaFrame[] = [{ ...before, sourceIndex: null }];
        for (let i = 0; i < stageDocs.length - 1; i += 1) {
          if (signal.aborted) return null;
          const stageDoc = i === 0 ? effectsBypassedDocument(stageDocs[0]!) : stageDocs[i]!;
          const sample = await readSample(compositor, stageDoc, maxEdge, signal);
          if (!sample || signal.aborted) return null;
          frames.push({ ...sampleToRgbaFrame(sample), sourceIndex: i });
        }
        frames.push({ ...after, sourceIndex: null });
        return frames;
      };

      const middleIndices = (selected: readonly TaggedRgbaFrame[]): readonly number[] => (
        selected.slice(1, -1).map((entry) => entry.sourceIndex).filter((idx): idx is number => idx !== null)
      );

      if (hasHistory) {
        const historyCandidates = collectHistoryStepSnapshots(doc, undoStack);
        const capturedHistory: TaggedRgbaFrame[] = [{ ...before, sourceIndex: null }];
        for (const candidate of historyCandidates) {
          if (signal.aborted) return null;
          const sample = await readSample(compositor, { ...candidate.snapshot, selection: null }, maxEdge, signal);
          if (signal.aborted) return null;
          if (!sample) continue;
          const aligned = alignFrameToTarget(
            sampleToRgbaFrame(sample),
            { w: candidate.snapshot.width, h: candidate.snapshot.height },
            { w: doc.width, h: doc.height },
            undoStack.slice(candidate.commandIndex + 1),
            after.width,
            after.height,
          );
          capturedHistory.push({ ...aligned, sourceIndex: candidate.commandIndex });
        }
        capturedHistory.push({ ...after, sourceIndex: null });

        const fromHistory = selectFilmSteps(capturedHistory, BEFORE_AFTER_MAX_STEPS);
        if (fromHistory.frames.length >= 3 || stageDocs.length < 3) {
          steps = fromHistory.frames;
          stepDeltas = fromHistory.deltas;
          joinedStepCount = fromHistory.joinedCount;
          stepSource = 'history';
          hasSteps = steps.length >= 2;
          noStepsReason = null;
          resolvedStepPlan = {
            source: 'history',
            commandIndices: middleIndices(fromHistory.frames),
            deltas: fromHistory.deltas,
            joinedCount: fromHistory.joinedCount,
          };
        } else {
          // History had a single compound step (or in-place pixel edits) on a multi-layer document:
          // enrich with cumulative layer build-up if it reveals more distinct visual steps.
          const layerFrames = await captureTaggedLayerCandidates();
          if (signal.aborted) return null;
          const fromLayers = layerFrames ? selectFilmSteps(layerFrames, BEFORE_AFTER_MAX_STEPS) : null;
          if (fromLayers && fromLayers.frames.length > fromHistory.frames.length) {
            steps = fromLayers.frames;
            stepDeltas = fromLayers.deltas;
            joinedStepCount = fromLayers.joinedCount;
            stepSource = 'layers';
            hasSteps = true;
            noStepsReason = null;
            resolvedStepPlan = {
              source: 'layers',
              stageIndices: middleIndices(fromLayers.frames),
              deltas: fromLayers.deltas,
              joinedCount: fromLayers.joinedCount,
              noStepsReason: null,
            };
          } else {
            steps = fromHistory.frames;
            stepDeltas = fromHistory.deltas;
            joinedStepCount = fromHistory.joinedCount;
            stepSource = 'history';
            hasSteps = steps.length >= 2;
            noStepsReason = null;
            resolvedStepPlan = {
              source: 'history',
              commandIndices: middleIndices(fromHistory.frames),
              deltas: fromHistory.deltas,
              joinedCount: fromHistory.joinedCount,
            };
          }
        }
      } else if (stageDocs.length >= 3) {
        // Photo opened from a file without History, with multiple layers stacked above the original.
        const layerFrames = await captureTaggedLayerCandidates();
        if (signal.aborted) return null;
        const fromLayers = layerFrames ? selectFilmSteps(layerFrames, BEFORE_AFTER_MAX_STEPS) : null;
        if (fromLayers && fromLayers.frames.length >= 3) {
          steps = fromLayers.frames;
          stepDeltas = fromLayers.deltas;
          joinedStepCount = fromLayers.joinedCount;
          stepSource = 'layers';
          hasSteps = true;
          noStepsReason = 'history-gone-using-layers';
          resolvedStepPlan = {
            source: 'layers',
            stageIndices: middleIndices(fromLayers.frames),
            deltas: fromLayers.deltas,
            joinedCount: fromLayers.joinedCount,
            noStepsReason: 'history-gone-using-layers',
          };
        } else {
          hasSteps = false;
          stepSource = 'none';
          noStepsReason = 'history-gone';
          resolvedStepPlan = { source: 'none', noStepsReason: 'history-gone' };
        }
      } else {
        // Photo opened from a file without History and without multi-step layers:
        // Sliding line and Still still work from the layers and original below them.
        hasSteps = false;
        stepSource = 'none';
        noStepsReason = 'history-gone';
        resolvedStepPlan = { source: 'none', noStepsReason: 'history-gone' };
      }
    }
  }

  return {
    before,
    after,
    steps,
    stepDeltas,
    hasBeforeAfter: true,
    hasSteps,
    stepSource,
    noStepsReason,
    stepCount: Math.max(0, steps.length - 1),
    joinedStepCount,
    stepPlan: resolvedStepPlan,
    autoFocus,
    sourceLongEdge: Math.max(after.width, after.height),
  };
}
