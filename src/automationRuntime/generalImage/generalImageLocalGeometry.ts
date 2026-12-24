import { sha256Bytes } from '@/lib/automation/core/digest';
import { renderGeneralImageFrame } from '@/lib/automation/generalImage/framingRaster';
import { applyLayerPhotoResize, applyLayerReframe, createLayerRenderCache, executeLayerProgram, type LayerProgramRunnerDeps } from '@/lib/automation/generalImage/layerProgramRunner';
import type { LayerProgram, PartAtlas, ReframeSpec } from '@/lib/automation/generalImage/layerProgramTypes';
import type { LocalFrameBackdropRelease, LocalPhotoFrameDraft } from '@/lib/automation/generalImage/localFrameRunner';
import { LOCAL_FRAME_ENLARGEMENT_LIMIT } from '@/lib/automation/generalImage/localFrameCopy';
import { localResizeDimensions, readLocalFrameRequest, readLocalResizeRequest } from '@/lib/automation/generalImage/localFrameRequest';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { planFullViewPerspectiveFrame } from '@/lib/automation/generalImage/perspectiveStraighten';
import { PERSPECTIVE_STRAIGHTEN_COPY, readPerspectiveStraightenRequest, readsPerspectiveFaceGeometry } from '@/lib/automation/generalImage/perspectiveStraightenRequest';
import { SCENE_STAGING_COPY, readSceneStagingRequest } from '@/lib/automation/generalImage/sceneStagingRequest';
import { SourceUnavailableError } from '@/lib/automation/generalImage/sources/types';
import type { GeneralImageAsset, GeneralImagePixels, GeneralImageTaskInput } from '@/lib/automation/generalImage/types';
import { generalImageUpscaleDimensions, generalImageUpscaleRequestForSource } from '@/lib/automation/generalImage/upscale';
import type { GeneralImageUpscaler } from '@/lib/automation/generalImage/upscaleRaster';

type Geometry = NonNullable<LayerProgram['reframe']>;
type ProgramWithGeometry<T extends Geometry> = LayerProgram & Readonly<{ reframe: T }>;

/** Whether a photo shows people; null when that could not be checked, which is not "nobody". */
export type PhotoPeopleCheck = (photo: Readonly<{ width: number; height: number; data: Uint8Array }>, signal: AbortSignal) => Promise<boolean | null>;

export type LocalGeometryPlan =
  | Readonly<{ kind: 'frame'; program: ProgramWithGeometry<Extract<Geometry, { kind: 'frame' | 'perspective' }>>; draft: LocalPhotoFrameDraft;
      /** What kept the product smaller than the margins asked for need; absent when they are met or none were asked for. */
      marginsMissed?: 'enlargement' | 'shadow' }>
  | Readonly<{ kind: 'perspective-refused'; summary: string }>
  | Readonly<{ kind: 'upscale'; program: ProgramWithGeometry<Extract<Geometry, { kind: 'upscale' }>>; sharpnessRequested: boolean }>;

async function geometryProgram<T extends ReframeSpec>(
  source: Uint8Array,
  goal: string,
  reframe: T,
): Promise<ProgramWithGeometry<T>> {
  const sourceSha256 = await sha256Bytes(source);
  return Object.freeze({
    programId: `local-geometry-${sourceSha256.slice(0, 16)}`,
    sourceSha256,
    steerEpoch: 0,
    intent: Object.freeze([{ id: 'goal', layerId: 'reframe', say: goal }]),
    queries: Object.freeze([]),
    pre: Object.freeze([]),
    reframe,
    post: Object.freeze([]),
    attempts: Object.freeze([]),
  });
}

async function executeLocalGeometry(
  program: LayerProgram,
  source: GeneralImagePixels,
  data: Uint8Array,
  executeReframe: NonNullable<LayerProgramRunnerDeps['executeReframe']>,
  signal: AbortSignal,
) {
  const atlas: PartAtlas = {
    workingSize: source,
    nativeSize: source,
    getMask: () => null,
    isReliable: () => false,
    listPicks: () => [],
    listParts: () => [],
  };
  const execution = await executeLayerProgram({
    program,
    workingSource: { width: source.width, height: source.height, data },
    target: 'preview',
    cache: createLayerRenderCache(),
    atlas,
    resolveMatte: () => { throw new Error('Local geometry resolves its subject during the reframe.'); },
    runSource: () => { throw new Error('A local geometry plan contains no patch layers.'); },
    executeReframe,
    signal,
  });
  if (execution.aborted || signal.aborted) return null;
  const { raster } = execution;
  const pixels = encodeGeneralImagePixels(raster.width, raster.height, raster.data);
  return pixels ? { pixels: Object.freeze(pixels), frame: execution.reframeFrame } : null;
}

/**
 * A complete local interpretation can bind one reframe. Compound requests go through Plan.
 * A perspective request the reader cannot split goes to the planner when the task has a model allowance;
 * a follow-up correction (`correction`) keeps the refusal, since the controller reads null there as a frame failure.
 */
export async function planLocalGeometry(
  input: GeneralImageTaskInput,
  source: GeneralImageAsset,
  signal: AbortSignal,
  options: Readonly<{ correction?: boolean; showsPeople?: PhotoPeopleCheck }> = {},
): Promise<LocalGeometryPlan | null> {
  // Scene staging is shelved: refuse at admission, before any worker status, planner or model call.
  if (readSceneStagingRequest(input.goal)) return { kind: 'perspective-refused', summary: SCENE_STAGING_COPY.unsupported };
  const perspective = readPerspectiveStraightenRequest(input.goal);
  if (perspective) {
    const hasArea = input.areaEdit || input.canonicalRegionKey || input.canonicalRegion;
    const hasMask = input.assets.some(asset => asset.role === 'mask');
    if (perspective === 'unsupported-scope' && !hasArea && !hasMask) {
      if (input.maxModelCostMicros > 0 && !options.correction) return null;
      return { kind: 'perspective-refused', summary: PERSPECTIVE_STRAIGHTEN_COPY.unsupportedCombination };
    }
    // A face-geometry request ("make the front face rectangular") with a marked area: the area names the face.
    if (perspective === 'unsupported-scope' && readsPerspectiveFaceGeometry(input.goal) && !options.correction
      && input.assets.filter(asset => asset.role !== 'mask').length === 1 && !input.selectedMethods?.length) {
      if (input.maxModelCostMicros > 0) return null;
      return { kind: 'perspective-refused', summary: PERSPECTIVE_STRAIGHTEN_COPY.unsupportedCombination };
    }
    if (perspective === 'unsupported-scope' || input.assets.length !== 1 || hasArea
      || input.selectedMethods?.length) {
      return { kind: 'perspective-refused', summary: perspective === 'full-view' || perspective === 'full-view-choice'
        ? PERSPECTIVE_STRAIGHTEN_COPY.fullViewScope : PERSPECTIVE_STRAIGHTEN_COPY.scope };
    }
    if (perspective === 'full-view-choice') return { kind: 'perspective-refused', summary: PERSPECTIVE_STRAIGHTEN_COPY.fullViewChoice };
    if (typeof perspective === 'object') {
      return input.maxModelCostMicros > 0 ? null : { kind: 'perspective-refused', summary: PERSPECTIVE_STRAIGHTEN_COPY.plannerRequired };
    }
    if (input.requireInitialPlan && perspective === 'crop') return null;
    const bytes = decodeGeneralImagePixels(source);
    if (!bytes || signal.aborted) return null;
    const program = await geometryProgram(bytes, input.goal, Object.freeze({ kind: 'perspective', width: 0, height: 0 }));
    if (signal.aborted) return null;
    try {
      const image = { width: source.width, height: source.height, data: bytes };
      const native = input.nativeSourceSize ?? source;
      const fullView = perspective === 'full-view' ? planFullViewPerspectiveFrame(image, native) : null;
      if (fullView === 'canvas-limit') return { kind: 'perspective-refused', summary: PERSPECTIVE_STRAIGHTEN_COPY.fullViewTooLarge };
      if (perspective === 'full-view' && !fullView) return { kind: 'perspective-refused', summary: PERSPECTIVE_STRAIGHTEN_COPY.unavailable };
      const { frame, raster } = fullView
        ? { frame: fullView, raster: { ...fullView.transform.output,
          data: renderGeneralImageFrame(image, fullView.transform.output, fullView.transform, null) } }
        : applyLayerReframe(image, program.reframe, null, 'preview', native);
      const pixels = encodeGeneralImagePixels(raster.width, raster.height, raster.data);
      if (frame && pixels) {
        let opaquePixels = 0;
        for (let i = 3; i < raster.data.length; i += 4) if (raster.data[i] === 255) opaquePixels++;
        return { kind: 'frame', program, draft: { pixels: Object.freeze(pixels), frame, opaquePixels, measured: ['output-size', 'perspective-verticals'] } };
      }
    } catch (error) {
      if (!(error instanceof SourceUnavailableError) || error.sourceKind !== 'reframe:perspective') throw error;
    }
    return { kind: 'perspective-refused', summary: PERSPECTIVE_STRAIGHTEN_COPY.unavailable };
  }
  const native = input.nativeSourceSize ?? source;
  const resize = readLocalResizeRequest(input.goal);
  const upscale = generalImageUpscaleRequestForSource(input.goal, resize ? native : source);
  if (upscale) {
    const target = generalImageUpscaleDimensions(source, upscale);
    const bytes = decodeGeneralImagePixels(source);
    if (!bytes || signal.aborted) return null;
    const program = await geometryProgram(bytes, input.goal, Object.freeze({
      kind: 'upscale',
      ...target,
      scale: target.width / source.width,
    }));
    return { kind: 'upscale', program, sharpnessRequested: /\bsharp(?:en)?\b/i.test(input.goal) };
  }
  if (input.assets.length !== 1 || input.areaEdit || input.canonicalRegionKey || input.canonicalRegion
    || input.requireInitialPlan || input.selectedMethods?.length) return null;
  if (resize) {
    const size = localResizeDimensions(resize, native);
    const bytes = size && decodeGeneralImagePixels(source);
    if (!size || !bytes || signal.aborted) return null;
    const program = await geometryProgram(bytes, input.goal, Object.freeze({
      kind: 'frame', ...size, square: size.width === size.height,
      margin: null, marginPixels: null, padding: 'transparent',
    }));
    if (signal.aborted) return null;
    const result = applyLayerPhotoResize({ width: source.width, height: source.height, data: bytes }, size, native);
    if (!result) return null;
    const { raster, frame } = result;
    const pixels = encodeGeneralImagePixels(raster.width, raster.height, raster.data);
    if (!pixels) return null;
    let opaquePixels = 0;
    for (let i = 3; i < raster.data.length; i += 4) if (raster.data[i] === 255) opaquePixels++;
    return { kind: 'frame', program, draft: { pixels: Object.freeze(pixels), frame, measured: ['output-size'], opaquePixels } };
  }
  const request = readLocalFrameRequest(input.goal);
  // The typed frame sets the same minimum on all four sides.
  if (!request) return null;
  if ((request.margin !== null || request.marginPixels !== null)
    && /\b(?:longest|shortest)\s+(?:side|axis|dimension)\b/iu.test(input.goal)) return null;
  const bytes = decodeGeneralImagePixels(source);
  if (!bytes || signal.aborted) return null;
  const aspect = request.ratio ?? (request.square ? { width: 1, height: 1 } : null);
  const ratioUnits = aspect ? Math.floor(Math.min(native.width / aspect.width, native.height / aspect.height)) : 0;
  const size = request.size ?? (aspect ? { width: ratioUnits * aspect.width, height: ratioUnits * aspect.height } : native);
  const program = await geometryProgram(bytes, input.goal, Object.freeze({
    kind: 'frame',
    width: size.width,
    height: size.height,
    square: size.width === size.height,
    margin: request.margin,
    marginPixels: request.marginPixels,
    ...(request.frame ? { subject: { part: 'product' } } : {}),
    padding: request.background?.kind === 'solid' ? request.background.rgb : request.background?.kind === 'transparent' ? 'transparent' : 'auto',
  }));
  try {
    const { executeLocalPhotoFrame, readLocalPhotoFrameFacts } = await import('@/lib/automation/generalImage/localFrameRunner');
    if (signal.aborted) return null;
    let measured: readonly string[] = [];
    let opaquePixels = 0;
    const rendered = await executeLocalGeometry(program, source, bytes, async (image, reframe) => {
      if (reframe.kind !== 'frame') throw new Error('Expected a framing program.');
      const facts = readLocalPhotoFrameFacts(image);
      const cut = (release?: LocalFrameBackdropRelease) => facts && executeLocalPhotoFrame({
        frame: Boolean(reframe.subject),
        square: reframe.square,
        ratio: null,
        size: { width: reframe.width, height: reframe.height },
        margin: reframe.margin,
        marginPixels: reframe.marginPixels,
        background: reframe.padding === 'auto' ? null
          : reframe.padding === 'transparent'
            ? { kind: 'transparent', rgb: [0, 0, 0], label: '', isWhiteStudio: false }
            : { kind: 'solid', rgb: reframe.padding, label: '', isWhiteStudio: false },
      }, image, native, facts, { literalPixelMargins: true, releaseBackdrop: release });
      const frame = await cutReleasingBackdrop(cut, request.background !== null ? options.showsPeople : undefined, image, signal);
      if (!frame) throw new Error('The local frame could not be measured.');
      measured = frame.measured;
      for (let offset = 3; offset < frame.rgba.length; offset += 4) if (frame.rgba[offset] === 255) opaquePixels++;
      return { frame: frame.frame, raster: { ...frame.frame.transform.output, data: frame.rgba } };
    }, signal);
    if (!rendered?.frame || (rendered.pixels.rgbaBase64 === source.rgbaBase64 && size.width === source.width && size.height === source.height)) return null;
    const explicitMargin = request.margin !== null || request.marginPixels !== null;
    if (request.background === null && explicitMargin && !measured.includes('subject-fill')
      && input.sharePreviews && input.maxModelCostMicros > 0) return null;
    // The frame stops short of an asked margin for two reasons: the runner's enlargement limit, or room for a cast shadow.
    const { scale, output } = rendered.frame.transform;
    const enlarged = scale / Math.min(native.width / source.width * output.width / size.width, native.height / source.height * output.height / size.height);
    const missed = request.frame && explicitMargin && !measured.includes('subject-fill');
    return { kind: 'frame', program, draft: { pixels: rendered.pixels, frame: rendered.frame, measured, opaquePixels },
      ...(missed ? { marginsMissed: enlarged > LOCAL_FRAME_ENLARGEMENT_LIMIT - 1e-3 ? 'enlargement' as const : 'shadow' as const } : {}) };
  } catch {
    return null;
  }
}

/**
 * A person's new cut-out gives back the backdrop its matte holds (the gap in a handle, the lit wall along the outline),
 * as single-photo replace does. Arms and hair enclose background that colour cannot settle, so a photo with people, or
 * one that could not be checked for them, keeps the cut-out without it, and so does a caller without a check. It runs
 * only when there is something to give back: it costs an inference.
 */
async function cutReleasingBackdrop<T>(cut: (release?: LocalFrameBackdropRelease) => T, showsPeople: PhotoPeopleCheck | undefined,
  photo: Readonly<{ width: number; height: number; data: Uint8Array }>, signal: AbortSignal): Promise<T> {
  if (!showsPeople) return cut();
  const { findCutoutRelease } = await import('@/lib/automation/agent/creativePartner/regions/replacementSubjectMatte');
  let released = false;
  const frame = cut((width, height, rgba, matte) => {
    const most = findCutoutRelease(width, height, rgba, matte);
    if (most) released = true;
    return most;
  });
  if (!released) return frame;
  return await showsPeople(photo, signal) === false ? frame : cut();
}

export async function renderLocalUpscaleProgram(
  plan: Extract<LocalGeometryPlan, { kind: 'upscale' }>,
  source: GeneralImagePixels,
  upscale: GeneralImageUpscaler,
  signal: AbortSignal,
): Promise<GeneralImagePixels | null> {
  const bytes = decodeGeneralImagePixels(source);
  if (!bytes) return null;
  const rendered = await executeLocalGeometry(plan.program, source, bytes, async (_image, reframe) => {
    const pixels = await upscale(source, { width: reframe.width, height: reframe.height }, signal);
    const data = decodeGeneralImagePixels(pixels);
    if (!data) throw new Error('The local enlargement could not be decoded.');
    return { frame: null, raster: { width: pixels.width, height: pixels.height, data } };
  }, signal);
  return rendered?.pixels ?? null;
}
