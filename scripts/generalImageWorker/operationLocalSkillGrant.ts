import { sliceRgbaRect, type AreaEditRect } from '@/lib/automation/generalImage/areaEdit';
import { sameFrameSize } from '@/lib/automation/generalImage/framing';
import type { GeneralImageOperationScene } from '@/lib/automation/generalImage/operationRegistry';
import {
  checkedGeneralImageSkillPatch, GENERAL_IMAGE_LOCAL_SKILL_PROGRAM_ID, generalImageSkillCrop, generalImageSkillLocations,
  projectGeneralImageSkillMask, type WorkerLocalSkillOperation,
} from '@/lib/automation/generalImage/operationSkillSupport';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageAsset, GeneralImageExperimentOutcome, GeneralImageExperimentRequest } from '@/lib/automation/generalImage/types';
import { prepareGeneralImageWorkerSkillVariant } from './operationLocalSkillProgram';
import type { GeneralImageTaskRegionRegistry } from './taskRegionRegistry';

export interface LocalSkillGrant {
  readonly intentEpoch: number;
  readonly scene: GeneralImageOperationScene;
  readonly operation: WorkerLocalSkillOperation;
  readonly crop: AreaEditRect;
  readonly used: Set<number>;
  dispatch?: Readonly<{ ids: readonly string[]; cropPixels: string }>;
}

export function createLocalSkillGrant(operation: WorkerLocalSkillOperation, scene: GeneralImageOperationScene, intentEpoch: number): LocalSkillGrant | undefined {
  const crop = generalImageSkillCrop(operation, scene.native);
  return crop ? { intentEpoch, scene, operation, crop, used: new Set() } : undefined;
}

export function prepareLocalSkillDispatch(input: GeneralImageExperimentRequest, grant: LocalSkillGrant, registry: GeneralImageTaskRegionRegistry) {
  const suffix = input.program.slice(GENERAL_IMAGE_LOCAL_SKILL_PROGRAM_ID.length);
  if (!/^:[0-2]$/u.test(suffix)) return null;
  const variant = Number(suffix[1]);
  const locations = generalImageSkillLocations(grant.operation);
  const ids = input.maskRegionIds;
  const [crop] = input.assets;
  if (Object.keys(input).length !== 6 || input.assets.length !== 1 || !crop || crop.name !== 'Native skill detail'
    || !sameFrameSize(crop, grant.crop) || input.intentEpoch !== grant.intentEpoch || !ids || ids.length !== locations.length
    || variant >= grant.operation.variants.length || grant.used.has(variant)
    || grant.dispatch && (grant.dispatch.cropPixels !== crop.rgbaBase64 || !ids.every((id, index) => id === grant.dispatch!.ids[index]))) return null;
  const source = registry.sourceAsset();
  const before = decodeGeneralImagePixels(crop);
  if (!before || !sameFrameSize(source, grant.scene.working)) return null;
  if (sameFrameSize(source, grant.scene.native)) {
    const original = decodeGeneralImagePixels(source);
    if (!original || !sliceRgbaRect(original, source.width, grant.crop).every((value, index) => value === before[index])) return null;
  }
  const masks = ids.map((id, index) => {
    const ref = registry.reference(id);
    const mask = ref?.provenance === 'model' && !ref.unreliable && ref.intentEpoch === grant.intentEpoch
      && ref.sourceAssetId === source.id && ref.scoreKind === 'predicted-iou' && ref.score >= 0.8 && registry.getEffectiveMask(id);
    return mask ? projectGeneralImageSkillMask(mask, source, grant.scene.native, grant.crop, locations[index]!) : null;
  });
  if (!masks.every(mask => mask !== null)) return null;
  const assets = masks.map((mask, index): GeneralImageAsset | null => {
    const rgba = new Uint8Array(mask.length * 4);
    mask.forEach((value, i) => { rgba[i * 4 + 3] = value; });
    const pixels = encodeGeneralImagePixels(crop.width, crop.height, rgba);
    return pixels && { ...pixels, id: index === 0 ? 'subject-mask' : 'floor-mask',
      name: index === 0 ? 'Admitted subject' : 'Admitted floor', role: index === 0 ? 'mask' : 'reference' };
  });
  if (!assets.every(asset => asset !== null)) return null;
  const request = prepareGeneralImageWorkerSkillVariant({ version: input.version, taskId: input.taskId,
    intentEpoch: input.intentEpoch, program: input.program, assets: [crop, ...assets] }, grant.operation, variant);
  if (!request) return null;
  grant.dispatch ??= { ids: [...ids], cropPixels: crop.rgbaBase64 };
  grant.used.add(variant);
  return { request, before, masks, box: grant.crop, native: grant.scene.native };
}

export function verifyLocalSkillDispatch(dispatch: NonNullable<ReturnType<typeof prepareLocalSkillDispatch>>, result: GeneralImageExperimentOutcome | null) {
  if (result?.kind !== 'candidate') return result;
  const after = decodeGeneralImagePixels(result.pixels);
  return !result.frame && after && checkedGeneralImageSkillPatch({ ...dispatch.box, data: dispatch.before },
    { ...result.pixels, data: after }, dispatch.native, dispatch.box, dispatch.masks) ? result : null;
}
