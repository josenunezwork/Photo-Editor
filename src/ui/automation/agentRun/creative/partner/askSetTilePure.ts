import { uprightImageSource } from '@/lib/image/uprightImageSource';
import { regionMaskIsAdmittedV1 } from '@/lib/selection/subjectMask';
import type { SubjectCutoutMethod } from '@/lib/selection/subjectMask';
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { ReferenceLookProfile } from '@/lib/automation/agent/creativePartner/referenceLookDerivation';
import { hasSetGeometry, setCropPlacement, setGeometryOf, withoutIdleSetGeometry } from '@/lib/automation/agent/creativePartner/setPhotoGeometry';
import {
  appendSetPhotoFollowUpWords,
  compileSetPhotoOperations,
} from '@/lib/automation/agent/creativePartner/setPhotoOperations';
import type { SetPhotoGeometryEvidence } from '@/lib/automation/agent/creativePartner/setDirectWords';
import { intentForPhoto } from '@/lib/automation/agent/creativePartner/setPhotoIntent';
import { SET_FRAMING_COPY } from '@/lib/automation/agent/creativePartner/setFramingCopy';
import type { AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { TONE_KEPT_NO_PEERS } from '@/lib/marketplace/toneMatch';
import type { ImageToneAdjustment, ProductToneSample, ToneTarget } from '@/lib/marketplace/toneMatch';
import type { FaceConfidenceGridV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';
import { askSetFrame } from '@/ui/canvas/agent/partner/askSetFrame';
import type { AskSetWorkingCutoutSeed } from '@/ui/canvas/agent/partner/askSetFullSizeKeep';
import type { ProjectPhotoWriteRefusal } from '@/lib/library/projectPhotoOpenLock';
import { PROJECT_PHOTO_TAB_COPY } from '@/lib/library/projectPhotoTabCopy';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import { turnCutsThing } from './askSetTurnCuts';
import type { GeneralImageTaskController } from '@/lib/automation/generalImage/types';
import type {
  InternalTileData,
  AskSetTileView,
  WorkingPixels,
  ClickFaceEvidence,
  SubjectCutoutModule,
  AskSetReplanTileData,
} from './askSetTypes';

/** Photos drafted side by side: reading and cutting out wait on each other, so two keep both busy. */
export const SET_LANES = 2;

/** The set's blur rule: very soft, or much softer than the set's median sharpness. */
export function isBlurryAgainstSet(sharpness: number, median: number): boolean {
  return sharpness < 16 || (sharpness < median * 0.18 && sharpness < 34);
}

export function setSharpnessMedian(internals: Iterable<{ readonly sharpnessScore: number }>): number {
  const scores = [...internals].map(item => item.sharpnessScore).filter(Number.isFinite).sort((a, b) => a - b);
  return scores.length > 0 ? scores[Math.floor(scores.length / 2)]! : 100;
}

export const sameWords = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((word, i) => word === b[i]);

/**
 * An engine task waiting on the person's question with nothing in flight: no request out, no transition pending.
 * Stop leaves it as it is (stopEngineWork); its answer is the next paid call.
 */
export function engineTaskIdleOnQuestion(controller: GeneralImageTaskController): boolean {
  const task = controller.getSnapshot();
  return task.phase === 'needs-input' && task.question !== null && task.activeRequest === null && !task.transitionPending;
}

/**
 * An engine task with work of its own under way: a call out, a transition pending, or a phase that leads to the next
 * call. The spend line keeps reading the ledger while any task is working (engineSpendLive).
 */
export function engineTaskWorking(controller: GeneralImageTaskController): boolean {
  const task = controller.getSnapshot();
  return task.activeRequest !== null || task.transitionPending
    || task.phase === 'planning' || task.phase === 'experimenting' || task.phase === 'reviewing' || task.phase === 'publishing';
}

export function abortEngineRuns(runs: Set<AbortController>): void {
  for (const run of runs) run.abort();
  runs.clear();
}

/**
 * Whether a photo shows a state of its own (a draft, even one a failed change left with Retry; a product choice; the
 * engine queue or an engine error) rather than the stopped run's unprepared placeholder or a Retry preparing it.
 */
export function showsOwnState(tile: AskSetTileView, internal: InternalTileData): boolean {
  if (tile.status === 'preparing') return false;
  return !(tile.status === 'error' && tile.prepRetry && !internal.drafted);
}

/** The note a photo shows when the person includes it again: its error cause, its queue note, or its draft note. */
export function includedTileNote(tile: AskSetTileView, internal: InternalTileData | undefined): string {
  if (tile.status === 'error') return internal?.errorNote ?? tile.note;
  // An engine draft's note is the engine's own (its summary or question), never the device draft's default, and
  // read from its task: the skip overwrote the tile's note, so a re-included draft never stays labelled skipped.
  if (tile.engineDraft) {
    if (internal?.engineKept?.republish.available()) return COPY.noteUndone;
    const task = internal?.engineController?.getSnapshot();
    return (task && (task.question?.text ?? task.error ?? task.summary)) || tile.note;
  }
  if (tile.status === 'needs-engine') return internal?.queuedNote ?? tile.note;
  return internal?.defaultNote ?? tile.note;
}

/** A busy write lock is this photo's own work in progress, so it keeps the caller's generic note. */
export function photoWriteRefusalNote(refusal: ProjectPhotoWriteRefusal, busy: string): string {
  return refusal === 'editor-busy' ? busy : PROJECT_PHOTO_TAB_COPY[refusal];
}

export function isPhotoWriteRefusalNote(message: string): boolean {
  return Object.values(PROJECT_PHOTO_TAB_COPY).some(note => note === message);
}

export function hasRegionalTone(adjustment: ImageToneAdjustment | null | undefined): boolean {
  return Boolean(adjustment && (!adjustment.identity || (adjustment.backdrop && !adjustment.backdrop.identity)));
}

export function photoRecordKey(entry: {
  readonly id: string;
  readonly projectId: string | null;
  readonly projectRefId: string | null;
  readonly tabId: string | null;
}): string {
  if (entry.projectId && entry.projectRefId) return `project:${entry.projectId}:${entry.projectRefId}`;
  if (entry.tabId) return `tab:${entry.tabId}`;
  return `tile:${entry.id}`;
}

export const WORKING_DECODE_MAX_EDGE = 768;
export const PREVIEW_THUMB_MAX_EDGE = 320;

export function cutoutFromSourceAlpha({ width, height, data }: WorkingPixels): AskSetWorkingCutoutSeed | null {
  const pixels = width * height;
  let clear = 0;
  let solid = 0;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] === 0) clear += 1;
    if (data[i]! >= 240) solid += 1;
  }
  // A stray transparent pixel or a uniformly translucent layer is not a cutout.
  if (clear < pixels * 0.01 || solid < pixels * 0.01) return null;
  const workingAlpha = Uint8Array.from({ length: pixels }, (_, i) => data[i * 4 + 3]!);
  if (!regionMaskIsAdmittedV1(workingAlpha, width, height)) return null;
  return {
    workingWidth: width, workingHeight: height, workingAlpha, seed: null, seedGrid: null,
    details: null, hasFace: false, matteConfidence: 'high', sourceBorderContact: 0, sourceAlphaCutout: true,
  };
}

/**
 * Runs the on-device cutout and builds the seed full-size Keep refines; a point guides it to one product. Only a
 * caller that may release a face on the click (`withPersonMatte`) asks for the selfie model's matte and gets the
 * face evidence back.
 */
export async function cutTileSubject(
  segmentation: SubjectCutoutModule,
  working: WorkingPixels,
  documentId: string,
  signal: AbortSignal,
  point?: { readonly x: number; readonly y: number },
  withPersonMatte = false,
): Promise<{
  readonly seed: AskSetWorkingCutoutSeed | null;
  readonly method: SubjectCutoutMethod | null;
  readonly refusal: 'more-than-one-product' | null;
  readonly hasFace: boolean;
  readonly faceEvidence?: ClickFaceEvidence;
}> {
  let reportedFace = null as FaceConfidenceGridV1 | null;
  let personMatte = null as Uint8Array | null;
  let refusal: 'more-than-one-product' | null = null;
  let faceUnchecked = false;
  const outcome = await segmentation.computeSubjectCutout(
    { width: working.width, height: working.height, rgba: working.data, documentId, ...(point ? { hint: { point } } : {}) },
    signal,
    undefined,
    {
      retainRuntime: true,
      litBackdrop: true,
      onFaceGrid: face => { reportedFace = face; },
      onRefusalReason: reason => { refusal = reason; },
      onFaceUnchecked: () => { faceUnchecked = true; },
      ...(withPersonMatte ? { onPersonMatte: (matte: Uint8Array | null) => { personMatte = matte; } } : {}),
    },
  );
  const hasFace = reportedFace !== null || Boolean(outcome?.faceGrid);
  const faceEvidence: ClickFaceEvidence | undefined = withPersonMatte
    ? {
      faces: [outcome?.faceGrid ?? null, reportedFace].filter((face): face is FaceConfidenceGridV1 => face !== null),
      clicked: outcome?.alpha ?? null,
      personMatte,
    }
    : undefined;
  if (!outcome?.alpha) return { seed: null, method: null, refusal, hasFace, ...(faceEvidence ? { faceEvidence } : {}) };
  // Decide enclosed openings once on the fixed 512-px grid; where `litBackdropCutout` ran and kept enclosed areas, never open them.
  const openings = outcome.litBackdropChecked
    ? { width: 0, height: 0, opened: null }
    : !hasFace && !faceUnchecked
      ? (await import('@/lib/automation/agent/creativePartner/regions/replacementSubjectMatte')).planCutoutOpenings(working.width, working.height, working.data, outcome.alpha)
      : undefined;
  const rawSeed = outcome.seedAlpha;
  const seedMatchesWorking = outcome.method === 'plain-background' || rawSeed?.length === working.width * working.height;
  const { subjectCutoutGrid } = await import('@/lib/automation/agent/creativePartner/regions/subjectCutoutGrid');
  const grid = seedMatchesWorking
    ? { width: working.width, height: working.height }
    : subjectCutoutGrid(working.width, working.height);
  let seedBuf: Uint8Array;
  if (seedMatchesWorking) {
    seedBuf = rawSeed && rawSeed.length === working.width * working.height ? rawSeed.slice() : outcome.alpha.slice();
  } else if (rawSeed && rawSeed.length === grid.width * grid.height) {
    seedBuf = rawSeed.slice();
  } else {
    seedBuf = new Uint8Array(grid.width * grid.height);
    for (let y = 0; y < grid.height; y += 1) {
      for (let x = 0; x < grid.width; x += 1) {
        const px = Math.min(working.width - 1, Math.floor(((x + 0.5) * working.width) / grid.width));
        const py = Math.min(working.height - 1, Math.floor(((y + 0.5) * working.height) / grid.height));
        seedBuf[y * grid.width + x] = outcome.alpha[py * working.width + px]!;
      }
    }
  }
  return {
    seed: {
      workingWidth: working.width,
      workingHeight: working.height,
      workingAlpha: outcome.alpha,
      seed: seedBuf,
      seedGrid: grid,
      details: outcome.details ?? null,
      hasFace,
      hair: (outcome.faceGrid ?? reportedFace)?.hair ?? null,
      ...(faceUnchecked ? { faceUnchecked } : {}),
      ...(outcome.litBackdropChecked ? { litBackdropChecked: true } : {}),
      ...(openings ? { openings } : {}),
      matteConfidence: 'high',
      sourceBorderContact: 0,
    },
    method: outcome.method,
    refusal,
    hasFace,
    ...(faceEvidence ? { faceEvidence } : {}),
  };
}

/**
 * True when every face the click cut found is print on the clicked product, by the project screens' rule
 * (`clickedFaceIsProductPrint` on the selfie model's person matte). No matte, no cut-out or no face refuses.
 */
export async function clickFaceIsProductPrint(evidence: ClickFaceEvidence | undefined, working: WorkingPixels): Promise<boolean> {
  if (!evidence?.clicked || !evidence.personMatte || evidence.faces.length === 0) return false;
  const { clickedFaceIsProductPrint } = await import('@/ui/projects/project-methods-lazy/projectMethodReviewResolve');
  const { clicked, personMatte } = evidence;
  return evidence.faces.every(face => clickedFaceIsProductPrint(face, working.width, working.height, clicked, personMatte));
}

/** The size a tile's crop is written in: the whole photo, so Keep cuts to the pixel and not to the working copy. */
export const askSetGeometrySize = (internal: Pick<InternalTileData, 'sourceSize' | 'workingWidth' | 'workingHeight'>) =>
  internal.sourceSize ?? { width: internal.workingWidth, height: internal.workingHeight };

function askSetGeometryEvidence(internal: Pick<InternalTileData, 'sourceSize' | 'workingWidth' | 'workingHeight' | 'geometry'>): SetPhotoGeometryEvidence {
  const { width, height } = askSetGeometrySize(internal);
  const subject = internal.geometry?.subject;
  return {
    subjectBounds: subject ? { x: subject.x * width, y: subject.y * height, width: subject.width * width, height: subject.height * height } : null,
    straighten: internal.geometry?.straighten ?? null,
  };
}

/** Where a tile's crop sits in its photo; null for a draft with no crop. A turn trims the photo too, and is named only when that cuts the product. */
export const askSetCropPlacement = (internal: AskSetReplanTileData) => {
  // A set match framed it from its own measurement; the words' product finder was never asked.
  if (internal.measuredCurrent && !internal.geometry) return null;
  const size = askSetGeometrySize(internal);
  const { subjectBounds } = askSetGeometryEvidence(internal), frame = askSetFrame(size, internal.operations);
  const { crop, straighten } = setGeometryOf(internal.operations);
  if (straighten && !crop) {
    const photo = internal.workingRgba && { width: internal.workingWidth, height: internal.workingHeight, data: internal.workingRgba };
    return photo && frame && turnCutsThing(photo, size, frame, subjectBounds) ? 'product-cut' : null;
  }
  return setCropPlacement(internal.operations, size, subjectBounds, frame);
};

/**
 * Whether a set can carry a crop or straighten: one of adjustments alone. A new background, a tone match and the image
 * engine each draw the whole photo, so a cut frame under them would not be what the draft showed. In a build without the
 * engine its words are only left undone, so the drafts beside them are adjustments alone.
 */
export const askSetIntentReshapes = (intent: AskSetCompiledIntent): boolean =>
  !intent.backgroundFill && !intent.photoFills && intent.toneMatch === 'none'
  && (!intent.engineStepWords || !__AGENTIC_PROVIDERS__ && Boolean(intent.directAdjustmentWords));

/** Compiles a tile's draft from its measurements, then replays the person's follow-ups so a recompile never drops them. */
export function compileTileOperations(
  internal: AskSetReplanTileData,
  setIntent: AskSetCompiledIntent,
  referenceProfile: ReferenceLookProfile | null,
): string[] {
  const intent = intentForPhoto(setIntent, internal.projectRefId);
  const size = askSetGeometrySize(internal);
  const reshapes = askSetIntentReshapes(intent);
  const geometry = reshapes ? askSetGeometryEvidence(internal) : null;
  let operations = compileSetPhotoOperations({
    intent,
    projectRefId: internal.projectRefId,
    measuredCurrent: internal.measuredCurrent,
    size,
    statistics: internal.statistics,
    sample: internal.statsSample,
    toneAdjustment: internal.toneAdjustment?.regional ? null : internal.toneAdjustment,
    toneHandledInBackgroundFill: Boolean(intent.backgroundFill && internal.cutout),
    referenceProfile,
    geometry,
  });
  const undoDraftStack: (readonly CreativeAssignmentOperationValueV1[])[] = [];
  // Words that change nothing on this photo are passed over, as a follow-up that changed nothing never landed.
  const effective: string[] = [];
  for (const words of internal.steerWords) {
    const steered = appendSetPhotoFollowUpWords(operations, words, size, internal.statistics, {
      words: effective, undo: undoDraftStack,
    }, geometry);
    if (steered === operations) continue;
    // A new background or a match is drafted over the whole photo, so a crop said over one changes nothing.
    if (!reshapes && hasSetGeometry(steered)) continue;
    undoDraftStack.push(operations);
    effective.push(words);
    operations = steered;
  }
  internal.operations = withoutIdleSetGeometry(operations, size);
  internal.undoDraftStack = undoDraftStack;
  return effective;
}

export function tilePreviewInput(internal: AskSetReplanTileData, setIntent: AskSetCompiledIntent, rgba: Uint8Array) {
  const intent = intentForPhoto(setIntent, internal.projectRefId);
  return {
    width: internal.workingWidth,
    height: internal.workingHeight,
    rgba,
    cutoutAlpha: internal.cutout?.workingAlpha ?? null,
    cutoutWidth: internal.cutout?.workingWidth,
    cutoutHeight: internal.cutout?.workingHeight,
    sourceAlphaCutout: internal.cutout?.sourceAlphaCutout,
    hasFace: internal.cutout?.hasFace ?? false,
    faceUnchecked: internal.cutout?.faceUnchecked,
    litBackdropChecked: internal.cutout?.litBackdropChecked,
    cutoutOpenings: internal.cutout?.openings,
    matteConfidence: internal.cutout?.matteConfidence ?? 'none',
    sourceBorderContact: internal.cutout?.sourceBorderContact ?? 0,
    backgroundFill: intent.backgroundFill,
    toneAdjustment: internal.toneAdjustment?.regional || (intent.backgroundFill && internal.cutout) ? internal.toneAdjustment : null,
    operations: internal.operations,
    geometrySize: askSetGeometrySize(internal),
    previewMaxEdge: PREVIEW_THUMB_MAX_EDGE,
  } as const;
}

/**
 * Applies the frozen whole-set tone plan to unkept tiles only. Any tile already kept (or mid-Keep/Undo)
 * retains the exact operations, tone adjustment and preview it was kept with.
 */
export async function replanSetToneAdjustments(input: {
  readonly adjustments: ReadonlyMap<string, ImageToneAdjustment>;
  readonly provisionalAdjustments: ReadonlyMap<string, ImageToneAdjustment>;
  readonly internalMap: ReadonlyMap<string, AskSetReplanTileData>;
  readonly isTileFrozen: (tileId: string) => boolean;
  readonly compiled: AskSetCompiledIntent;
  readonly referenceProfile: ReferenceLookProfile | null;
  readonly signal: AbortSignal;
  readonly renderPreview: (
    previewInput: ReturnType<typeof tilePreviewInput>,
    signal: AbortSignal,
  ) => Promise<{ readonly afterPng: Uint8Array; readonly warmthScore: number; readonly brightnessScore: number } | null>;
  readonly makePngUrl: (pngBytes: Uint8Array) => string;
  readonly patchTile: (tileId: string, updater: (prev: AskSetTileView) => AskSetTileView) => void;
  /** The settle render failed (the worker's ok:false, or a throw): the photo goes to its error with Retry. */
  readonly onRenderFailed?: (tileId: string) => void;
}): Promise<void> {
  for (const [id, finalAdj] of input.adjustments) {
    if (input.signal.aborted) return;
    const internal = input.internalMap.get(id);
    if (!internal || !internal.workingRgba || input.isTileFrozen(id)) continue;
    const prevAdj = input.provisionalAdjustments.get(id);
    const unchanged = (prevAdj?.exposureEv ?? 0) === finalAdj.exposureEv
      && finalAdj.wbGains.every((gain, i) => (prevAdj?.wbGains[i] ?? 1) === gain)
      && (prevAdj?.backdrop?.exposureEv ?? 0) === (finalAdj.backdrop?.exposureEv ?? 0)
      && (finalAdj.backdrop?.wbGains.every((gain, i) => (prevAdj?.backdrop?.wbGains[i] ?? 1) === gain) ?? !prevAdj?.backdrop)
      && prevAdj?.regional === finalAdj.regional;
    if (unchanged) {
      internal.toneAdjustment = finalAdj;
      continue;
    }

    const candidate: AskSetReplanTileData = {
      ...internal,
      toneAdjustment: finalAdj,
      steerWords: [...internal.steerWords],
    };
    compileTileOperations(candidate, input.compiled, input.referenceProfile);
    let rerendered: Awaited<ReturnType<typeof input.renderPreview>> = null;
    try {
      rerendered = await input.renderPreview(tilePreviewInput(candidate, input.compiled, internal.workingRgba), input.signal);
    } catch {
      rerendered = null;
    }
    if (input.signal.aborted || input.isTileFrozen(id)) continue;
    // A failed settle render is the same failure as a failed first render: never a provisional draft passed off
    // as matched to the set.
    if (!rerendered) {
      input.onRenderFailed?.(id);
      continue;
    }
    internal.toneAdjustment = finalAdj;
    internal.operations = candidate.operations;
    internal.undoDraftStack = candidate.undoDraftStack;
    if ('revision' in internal && typeof internal.revision === 'number') {
      internal.revision += 1;
    }
    const nextAfterUrl = input.makePngUrl(rerendered.afterPng);
    input.patchTile(id, prev => ({
      ...prev,
      afterUrl: nextAfterUrl,
      warmthScore: rerendered.warmthScore,
      brightnessScore: rerendered.brightnessScore,
    }));
  }
}

/**
 * Plans one tile's tone against the set target already frozen at the end of preparation. The tile is measured from
 * outside that target, so the target every other draft (and every kept photo) used stays put: a fresh sample never
 * joins it. `keepOwnInMedian` (a Retry) matches the photo to the stored whole-set target itself; without it (a point
 * fix) the photo's own earlier sample is left out, as the fix planned it.
 */
export function toneAgainstFrozenSet(
  planSetToneMatch: typeof import('@/lib/marketplace/toneMatch').planSetToneMatch,
  frozen: readonly ProductToneSample[],
  sample: ProductToneSample,
  intent: AskSetCompiledIntent,
  keepOwnInMedian = false,
  frozenTarget: ToneTarget | null = null,
): ImageToneAdjustment | null {
  const bounds = { matchWhiteBalance: intent.toneMatch === 'full', scope: intent.toneScope };
  if (intent.toneScope !== 'whole-set') {
    // Product groups: the frozen samples are the stored group targets. The photo is measured against its group
    // there, excluded from every target; a photo with no frozen sample (it failed before analysis) uses its own
    // group, and a group with no frozen peer stays unmatched, as its siblings were drafted.
    const reference = frozen.find(item => item.id === sample.id);
    const replacementId = sample.id + ':repair';
    const tagged = { ...sample, id: replacementId, productGroup: reference ? reference.productGroup : sample.productGroup, excludeFromTargets: true };
    const adjusted = planSetToneMatch([...frozen, tagged], bounds).adjustments.get(replacementId);
    return adjusted ? { ...adjusted, id: sample.id } : null;
  }
  if (keepOwnInMedian && frozenTarget) {
    // The stored whole-set target the set was settled to: the fresh sample is matched to it, never to a median
    // taken again. A one-sample reference at the target gives back the target itself.
    if (frozenTarget.targetLuminance === null) return { id: sample.id, exposureEv: 0, wbGains: [1, 1, 1], identity: true };
    const anchorId = sample.id + ':set-target';
    const anchor: ProductToneSample = {
      id: anchorId,
      subjectLuminance: frozenTarget.targetLuminance,
      neutralPoint: frozenTarget.targetNeutralPoint,
      neutralSource: 'identity',
      p99ChannelLinear: 1,
      sampledPixels: Number.MAX_SAFE_INTEGER,
      includeInSetMedian: true,
    };
    return planSetToneMatch([anchor, { ...sample, includeInSetMedian: false }], bounds).adjustments.get(sample.id) ?? null;
  }
  const others = frozen.filter(item => item.id !== sample.id);
  const anyClean = others.some(item => item.includeInSetMedian !== false && item.subjectLuminance !== null && item.sampledPixels >= 32);
  const reference = anyClean ? others : others.map(item => ({ ...item, includeInSetMedian: true }));
  return planSetToneMatch([...reference, { ...sample, includeInSetMedian: false }], bounds).adjustments.get(sample.id) ?? null;
}

export async function decodeFileWorkingPixels(
  file: File,
  maxEdge: number,
): Promise<{ readonly width: number; readonly height: number; readonly data: Uint8Array; readonly sourceSize?: { readonly width: number; readonly height: number } }> {
  if (file.type === 'image/png' || /\.png$/iu.test(file.name)) {
    const { canDecodePngWithoutColorConversion, decodePngPixels } = await import('@/lib/image/pngDecoder');
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (canDecodePngWithoutColorConversion(bytes)) {
      const pixels = await decodePngPixels(bytes);
      return { ...downsampleBuffer(pixels.data, pixels.width, pixels.height, maxEdge), sourceSize: { width: pixels.width, height: pixels.height } };
    }
  }
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(await uprightImageSource(file));
    const sourceSize = { width: bitmap.width, height: bitmap.height };
    try {
      const longest = Math.max(bitmap.width, bitmap.height);
      const scale = longest > maxEdge ? maxEdge / longest : 1;
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      if (typeof OffscreenCanvas !== 'undefined') {
        const canvas = new OffscreenCanvas(width, height);
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(bitmap, 0, 0, width, height);
          const img = ctx.getImageData(0, 0, width, height);
          return { width, height, data: new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength), sourceSize };
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error(COPY.noteSaveFailed);
      ctx.drawImage(bitmap, 0, 0, width, height);
      const img = ctx.getImageData(0, 0, width, height);
      return { width, height, data: new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength), sourceSize };
    } finally {
      bitmap.close();
    }
  }
  const { openImageFile } = await import('@/lib/image/open');
  const opened = await openImageFile(file, { maxTextureSize: maxEdge });
  try {
    if (opened.pixels) {
      return { width: opened.pixels.width, height: opened.pixels.height, data: opened.pixels.data };
    }
    throw new Error('Could not decode image preview.');
  } finally {
    if ('close' in opened.bitmap && typeof opened.bitmap.close === 'function') {
      opened.bitmap.close();
    }
  }
}

export function downsampleBuffer(
  rgba: Uint8Array | Uint8ClampedArray,
  srcW: number,
  srcH: number,
  maxEdge: number,
): { readonly width: number; readonly height: number; readonly data: Uint8Array } {
  const longest = Math.max(srcW, srcH);
  if (longest <= maxEdge) {
    return {
      width: srcW,
      height: srcH,
      data: rgba instanceof Uint8Array ? rgba : new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength),
    };
  }
  const scale = maxEdge / longest;
  const width = Math.max(1, Math.round(srcW * scale));
  const height = Math.max(1, Math.round(srcH * scale));
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const sy = Math.min(srcH - 1, Math.floor(((y + 0.5) * srcH) / height));
    for (let x = 0; x < width; x += 1) {
      const sx = Math.min(srcW - 1, Math.floor(((x + 0.5) * srcW) / width));
      const sp = (sy * srcW + sx) * 4;
      const dp = (y * width + x) * 4;
      data[dp] = rgba[sp]!;
      data[dp + 1] = rgba[sp + 1]!;
      data[dp + 2] = rgba[sp + 2]!;
      data[dp + 3] = rgba[sp + 3]!;
    }
  }
  return { width, height, data };
}

export function isEngineOnlySetIntent(compiled: AskSetCompiledIntent): boolean {
  return Boolean(
    compiled.engineStepWords
      && !compiled.backgroundFill
      && compiled.toneMatch === 'none'
      && !compiled.referenceLook
      && !compiled.directAdjustmentWords
      && !compiled.reusedOperations?.length,
  );
}

export function describeDefaultTileNote(
  intent: AskSetCompiledIntent,
  matteConfidence: 'high' | 'low' | 'none',
): string {
  if (intent.backgroundFill) {
    if (matteConfidence === 'low') return COPY.noteMatteUncertain;
    if (intent.backgroundFill.preserveBackground) return SET_FRAMING_COPY.framed;
    return COPY.noteBackgroundReplaced(intent.backgroundFill.label);
  }
  if (intent.referenceLook) return COPY.noteLookMatched;
  if (intent.toneMatch !== 'none' && !intent.directAdjustmentWords) return '';
  return COPY.noteAdjusted(intent.summaryLabel);
}

export function deliveredTileTone(
  internal: InternalTileData,
  intent: AskSetCompiledIntent,
  reference: ReferenceLookProfile | null,
) {
  const adjustment = internal.toneAdjustment;
  const productChanged = Boolean(adjustment && !adjustment.identity && (
    adjustment.regional || intent.backgroundFill
    || JSON.stringify(internal.operations) !== JSON.stringify(compileSetPhotoOperations({
      intent,
      size: { width: internal.workingWidth, height: internal.workingHeight },
      statistics: internal.statistics,
      sample: internal.statsSample,
      referenceProfile: reference,
    }))
  ));
  const backdropChanged = Boolean(adjustment?.backdrop && !adjustment.backdrop.identity
    && (!intent.backgroundFill || (intent.backgroundFill.preserveBackground && !intent.backgroundFill.transparent)));
  const noPeers = adjustment?.notes?.includes(TONE_KEPT_NO_PEERS) ?? false;
  const note = productChanged ? (adjustment?.regional ? COPY.noteProductToneMatched : COPY.noteToneMatched)
    : noPeers ? TONE_KEPT_NO_PEERS : intent.backgroundFill ? null : COPY.noteNoToneChange;
  return {
    notes: [...(adjustment?.notes ?? []).filter(item => item !== TONE_KEPT_NO_PEERS), note,
      backdropChanged ? COPY.noteBackdropToneMatched : null].filter(Boolean),
    outcome: {
      matched: productChanged || backdropChanged,
      noPeers,
      matchedGroup: productChanged && intent.toneScope !== 'whole-set' ? internal.toneSample?.productGroup ?? null : null,
    },
    hasChanges: Boolean(intent.backgroundFill && internal.cutout) || internal.operations.length > 0
      || productChanged || backdropChanged,
  };
}