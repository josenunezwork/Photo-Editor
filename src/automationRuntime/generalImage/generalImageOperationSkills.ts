import { sliceRgbaRect, type AreaEditRect } from '@/lib/automation/generalImage/areaEdit';
import { isWholePhotoEngineRegionCoverage, measureMaskEditableFraction } from '@/lib/automation/generalImage/editScope';
import { sameFrameSize, type GeneralImageRetainedFrame } from '@/lib/automation/generalImage/framing';
import { localFrameProductMatte, type LocalPhotoFrameDraft } from '@/lib/automation/generalImage/localFrameRunner';
import { localSkillIdentityFrame, measureLocalTone, renderGeneralImageDeviceSkill,
  type GeneralImageDeviceSkillRender, type GeneralImageDeviceSkillResult } from '@/lib/automation/generalImage/operationDeviceSkill';
import { runGeneralImageLocalSearch } from '@/lib/automation/generalImage/operationLocalSearch';
import { applyGeneralImageRemovalPatch, GENERAL_IMAGE_REMOVAL_GRID, GENERAL_IMAGE_REMOVAL_MAX_CROP } from '@/lib/automation/generalImage/operationRemoval';
import type { GeneralImageLocalSkillOperation } from '@/lib/automation/generalImage/operationRegistry';
import type { GeneralImageOperationFacts } from '@/lib/automation/generalImage/operationSceneFacts';
import {
  checkedGeneralImageSkillPatch, GENERAL_IMAGE_LOCAL_SKILL_PROGRAM_ID, GENERAL_IMAGE_RECOLOR_EDGE_MARGIN_PX,
  generalImageRecolorRepairProgram, generalImageRecolorSupportMask,
  generalImageSkillCrop, generalImageSkillLocations, projectGeneralImageSkillMask,
  type GeneralImageRecolorRepairMode, type WorkerLocalSkillOperation,
} from '@/lib/automation/generalImage/operationSkillSupport';
import { decodeGeneralImageBytes, decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCanvasPort,
  type GeneralImageSourceBinding, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import type { GeneralImageRegionCapability } from '@/lib/automation/generalImage/regionTypes';
import type { RgbaImage } from '@/lib/marketplace/types';
import { sha256Bytes } from '@/lib/automation/core/digest';

interface SkillContext {
  readonly facts: GeneralImageOperationFacts;
  readonly worker: GeneralImageWorkerPort;
  readonly capability: GeneralImageRegionCapability | undefined;
  readonly source: GeneralImageAsset;
  readonly canvas: GeneralImageCanvasPort;
  readonly binding: GeneralImageSourceBinding | null;
  readonly taskId: string;
  readonly signal: AbortSignal;
}

function toneOrCutoutWorker(input: GeneralImageDeviceSkillRender, signal: AbortSignal): Promise<GeneralImageDeviceSkillResult | null> {
  if (signal.aborted) return Promise.resolve(null);
  if (typeof Worker === 'undefined') return Promise.resolve().then(() => renderGeneralImageDeviceSkill(input));
  return new Promise(resolve => {
    const worker = new Worker(new URL('../../lib/automation/generalImage/operationDeviceSkillWorker.ts', import.meta.url), { type: 'module' });
    const finish = (result: GeneralImageDeviceSkillResult | null) => {
      worker.terminate();
      signal.removeEventListener('abort', cancel);
      resolve(result);
    };
    const cancel = () => finish(null);
    signal.addEventListener('abort', cancel, { once: true });
    worker.onmessage = (event: MessageEvent<GeneralImageDeviceSkillResult | null>) => finish(event.data);
    worker.onerror = cancel;
    worker.onmessageerror = cancel;
    try { worker.postMessage(input); } catch { cancel(); }
  });
}

async function segmentSkillMasks(operation: GeneralImageLocalSkillOperation, context: SkillContext) {
  const { worker, capability, facts, source, signal, taskId } = context;
  const locations = generalImageSkillLocations(operation);
  const sameGrid = { x: 0, y: 0, width: source.width, height: source.height };
  if (locations.length === 1 && facts.frame && !facts.frame.refractiveTrimap
    && (operation.kind === 'masked-tone' || operation.kind === 'cutout-background' && !facts.corners.size)) {
    const matte = localFrameProductMatte(facts.frame, source);
    const projected = projectGeneralImageSkillMask(matte, source, source, sameGrid, locations[0]!);
    const kept = projected?.reduce((sum, value) => sum + value, 0) ?? 0;
    const all = matte.reduce((sum, value) => sum + value, 0);
    if (projected && all > 0 && kept / all >= 0.98) return [{ alpha: projected, id: null }];
  }
  if (!capability || !worker.region) return null;
  const sourceDigest = await sha256Bytes(facts.source.data);
  const masks = [];
  // The local segmenter serializes access to the source embedding.
  for (const location of locations) {
    if (signal.aborted) return null;
    const scale = GENERAL_IMAGE_REMOVAL_GRID;
    const result = await worker.region({
      version: GENERAL_IMAGE_PROTOCOL, taskId, intentEpoch: 0, assets: [source],
      operation: { kind: 'segment', sourceAssetId: source.id, modelId: capability.modelId,
        prompt: { kind: 'geometric', foreground: [], background: [],
          box: [[location.left / scale, location.top / scale], [location.right / scale, location.bottom / scale]] } },
    }, signal).catch(() => null);
    const region = result?.regions.find(candidate => candidate.provenance === 'model' && !candidate.unreliable
      && candidate.modelId === capability.modelId && candidate.checkpointSha256 === capability.checkpointSha256
      && candidate.scoreKind === 'predicted-iou' && candidate.score >= 0.8 && candidate.taskId === taskId
      && candidate.intentEpoch === 0 && candidate.sourceAssetId === source.id
      && candidate.sourceSha256 === sourceDigest && sameFrameSize(candidate, source));
    const alpha = region && decodeGeneralImageBytes(region.alpha8Base64, source.width * source.height);
    if (!region || !alpha || signal.aborted || await sha256Bytes(alpha) !== region.maskSha256) return null;
    masks.push({ alpha, id: region.id });
  }
  return masks;
}

async function readSkillCrop(box: AreaEditRect, context: SkillContext): Promise<Uint8Array | null> {
  const { facts, canvas, binding, signal } = context;
  if (sameFrameSize(facts.source, facts.scene.native)) return sliceRgbaRect(facts.source.data, facts.source.width, box);
  if (!binding || !canvas.readOperationCrop) return null;
  const data = new Uint8Array(box.width * box.height * 4);
  const tile = GENERAL_IMAGE_REMOVAL_MAX_CROP;
  for (let y = 0; y < box.height; y += tile) {
    for (let x = 0; x < box.width; x += tile) {
      if (signal.aborted) return null;
      const width = Math.min(tile, box.width - x), height = Math.min(tile, box.height - y);
      const part = await canvas.readOperationCrop(binding, { x: box.x + x, y: box.y + y, width, height }, signal).catch(() => null);
      if (!part || part.length !== width * height * 4) return null;
      for (let row = 0; row < height; row++) {
        data.set(part.subarray(row * width * 4, (row + 1) * width * 4), ((y + row) * box.width + x) * 4);
      }
    }
  }
  return data;
}

function skillDraft(
  image: RgbaImage,
  frame: GeneralImageRetainedFrame,
  measured: readonly string[],
  targetMask?: Uint8Array,
): LocalPhotoFrameDraft | null {
  const pixels = encodeGeneralImagePixels(image.width, image.height, image.data);
  if (!pixels) return null;
  let opaquePixels = 0;
  for (let p = 3; p < image.data.length; p += 4) opaquePixels += Number(image.data[p] === 255);
  return { pixels, frame, measured, opaquePixels, ...(targetMask ? { targetMask } : {}) };
}

export interface GeneralImageRecolorRepairSession {
  readonly repair: (mode: GeneralImageRecolorRepairMode, signal: AbortSignal) => Promise<LocalPhotoFrameDraft | null>;
}

export interface GeneralImageLocalSkillExecution {
  readonly draft: LocalPhotoFrameDraft;
  readonly recolorRepair?: GeneralImageRecolorRepairSession;
}

async function runWorkerSkill(
  operation: WorkerLocalSkillOperation,
  context: SkillContext,
  masks: Awaited<ReturnType<typeof segmentSkillMasks>>,
): Promise<GeneralImageLocalSkillExecution | null> {
  const { facts, source, signal, taskId, worker } = context;
  const { native } = facts.scene;
  const box = generalImageSkillCrop(operation, native);
  const locations = generalImageSkillLocations(operation);
  if (!box || !masks || masks.length !== locations.length) return null;
  const ids = masks.map(mask => mask.id);
  if (!ids.every(id => id !== null)) return null;
  const alpha = masks.map((mask, index) => projectGeneralImageSkillMask(mask.alpha, source, native, box, locations[index]!));
  if (!alpha.every(mask => mask !== null)) return null;
  const supportMasks = operation.kind === 'recolor-surface'
    ? [generalImageRecolorSupportMask(alpha[0]!, box, native, locations[0]!, GENERAL_IMAGE_RECOLOR_EDGE_MARGIN_PX)]
    : alpha;
  const workingBox = { x: 0, y: 0, width: source.width, height: source.height };
  const workingMaskRaw = projectGeneralImageSkillMask(masks[0]!.alpha, source, source, workingBox, locations[0]!);
  const targetMask = workingMaskRaw
    ? (operation.kind === 'recolor-surface'
      ? generalImageRecolorSupportMask(workingMaskRaw, workingBox, source, locations[0]!, GENERAL_IMAGE_RECOLOR_EDGE_MARGIN_PX)
      : workingMaskRaw)
    : undefined;
  const data = await readSkillCrop(box, context);
  const pixels = data && encodeGeneralImagePixels(box.width, box.height, data);
  if (!pixels || !data || signal.aborted) return null;
  const dispatchProgram = async (program: string, activeSignal: AbortSignal) => {
    const result = await worker.experiment({ version: GENERAL_IMAGE_PROTOCOL, taskId, intentEpoch: 0,
      program, maskRegionIds: ids,
      assets: [{ ...pixels, id: 'source', role: 'source', name: 'Native skill detail' }] }, activeSignal);
    if (result.kind !== 'candidate' || result.frame) return null;
    const after = decodeGeneralImagePixels(result.pixels);
    const draft = after && checkedGeneralImageSkillPatch({ ...box, data }, { ...result.pixels, data: after }, native, box, supportMasks);
    if (!draft) return null;
    const loss = result.report.measurements.skillLoss;
    return { draft, loss: loss === undefined || !Number.isFinite(loss) ? null : loss };
  };
  const patch = await runGeneralImageLocalSearch({ kind: operation.kind, variants: operation.variants.map((_, i) => i), signal,
    render: (_variant, index) => dispatchProgram(`${GENERAL_IMAGE_LOCAL_SKILL_PROGRAM_ID}:${index}`, signal),
  });
  const toDraft = (nativePatch: NonNullable<typeof patch>['draft']) => {
    const frame = localSkillIdentityFrame(facts.source, native);
    return frame ? skillDraft(applyGeneralImageRemovalPatch(facts.source, nativePatch),
      { ...frame, operationRaster: { steps: [{ kind: 'local-skill', patch: nativePatch }], tone: [] } },
      ['outside-support-exact', 'alpha-preserved'], targetMask) : null;
  };
  const initialDraft = patch ? toDraft(patch.draft) : null;
  if (!initialDraft) return null;
  const recolorRepair: GeneralImageRecolorRepairSession | undefined = operation.kind === 'recolor-surface'
    ? {
        async repair(mode, repairSignal) {
          if (repairSignal.aborted) return null;
          const repaired = await dispatchProgram(generalImageRecolorRepairProgram(mode), repairSignal).catch(() => null);
          return repaired && !repairSignal.aborted ? toDraft(repaired.draft) : null;
        },
      }
    : undefined;
  return { draft: initialDraft, ...(recolorRepair ? { recolorRepair } : {}) };
}

export async function executeGeneralImageLocalSkill(operation: GeneralImageLocalSkillOperation, context: SkillContext): Promise<LocalPhotoFrameDraft | null> {
  const executed = await executeGeneralImageLocalSkillSession(operation, context);
  return executed?.draft ?? null;
}

export async function executeGeneralImageLocalSkillSession(
  operation: GeneralImageLocalSkillOperation,
  context: SkillContext,
): Promise<GeneralImageLocalSkillExecution | null> {
  const { facts, signal } = context;
  const { source } = facts;
  const { native } = facts.scene;
  if (operation.kind === 'cutout-background' && (facts.frame?.refractiveTrimap || facts.corners.size)) return null;
  if ((operation.kind === 'recolor-surface' || operation.kind === 'ground-composite') && !generalImageSkillCrop(operation, native)) return null;
  const masks = await segmentSkillMasks(operation, context);
  if (!masks || signal.aborted) return null;
  if (operation.kind === 'recolor-surface' || operation.kind === 'ground-composite') return runWorkerSkill(operation, context, masks);
  const location = operation.parameters;
  const mask = projectGeneralImageSkillMask(masks[0]!.alpha, source, source,
    { x: 0, y: 0, width: source.width, height: source.height }, location);
  if (!mask) return null;
  // Scoped effects preserve a background and use a smaller footprint than the existing whole-photo edit grant.
  if (isWholePhotoEngineRegionCoverage(measureMaskEditableFraction(mask, mask.length))) return null;
  if (operation.kind === 'cutout-background') {
    const chosen = await runGeneralImageLocalSearch({ kind: operation.kind, variants: operation.variants, signal,
      async render(variant) {
        const draft = await toneOrCutoutWorker({ kind: 'cutout', source, mask, native, operation, variant }, signal);
        return draft?.frame ? { draft, loss: draft.measure } : null;
      },
    });
    const draft = chosen?.draft.frame ? skillDraft(chosen.draft.image, chosen.draft.frame, ['output-size'], mask) : null;
    return draft ? { draft } : null;
  }
  const beforeLuma = measureLocalTone(source, mask);
  const { targetLuma, direction } = operation.parameters;
  const sign = direction === 'brighter' ? 1 : -1;
  if (beforeLuma === null || (targetLuma - beforeLuma) * sign <= 0) return null;
  const chosen = await runGeneralImageLocalSearch({ kind: operation.kind, variants: operation.variants, signal,
    async render({ exposureMilliEv }) {
      const draft = await toneOrCutoutWorker({ kind: 'tone', source, mask, native, exposureMilliEv }, signal);
      return draft?.measure != null && (draft.measure - beforeLuma) * sign > 0
        ? { draft: { ...draft, exposureMilliEv }, loss: Math.abs(targetLuma - draft.measure) } : null;
    },
    repair(variant, arm) {
      const measured = arm.draft.measure;
      if (measured === null || Math.abs(targetLuma - measured) < 2 || measured <= 0) return null;
      const correction = Math.round(2000 * Math.log2(targetLuma / measured));
      const exposureMilliEv = sign * Math.max(1, Math.min(2000, sign * (variant.exposureMilliEv + correction)));
      return exposureMilliEv === variant.exposureMilliEv ? null : { exposureMilliEv };
    },
  });
  const frame = chosen && localSkillIdentityFrame(source, native);
  const draft = chosen && frame ? skillDraft(chosen.draft.image, { ...frame, operationRaster: {
    steps: [], tone: [], maskedTone: { mask, size: { width: source.width, height: source.height }, exposureMilliEv: chosen.draft.exposureMilliEv },
  } }, ['outside-support-exact', 'alpha-preserved'], mask) : null;
  return draft ? { draft } : null;
}
