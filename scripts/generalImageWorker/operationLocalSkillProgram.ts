import { sameFrameSize } from '@/lib/automation/generalImage/framing';
import { parseGeneralImageOperationPlanReply, type GeneralImageLocalSkillOperation } from '@/lib/automation/generalImage/operationRegistry';
import {
  GENERAL_IMAGE_RECOLOR_EDGE_MARGIN_PX,
  isGeneralImageRecolorRepairMode,
  type GeneralImageRecolorRepairMode,
} from '@/lib/automation/generalImage/operationSkillSupport';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_LIMITS, type GeneralImageExperimentRequest } from '@/lib/automation/generalImage/types';

import { packedWorkerPythonSource } from './pythonPreludes';

export type WorkerLocalSkillOperation = Extract<GeneralImageLocalSkillOperation, { kind: 'recolor-surface' | 'ground-composite' }>;

export interface WorkerLocalSkillOptions {
  readonly scope?: readonly [number, number, number, number];
  readonly edgeMarginPx?: number;
  readonly repairMode?: GeneralImageRecolorRepairMode;
}

const programs = {
  'recolor-surface': packedWorkerPythonSource('operationLocalSkillProgram.py'),
  'ground-composite': packedWorkerPythonSource('groundLocalSkillProgram.py'),
};

/** The task grant binds the masks and variant to the admitted plan before this function is called. */
export function prepareGeneralImageWorkerSkillVariant(
  request: GeneralImageExperimentRequest,
  operation: WorkerLocalSkillOperation,
  variantIndex: number,
  options: WorkerLocalSkillOptions = {},
): GeneralImageExperimentRequest | null {
  const parsed = parseGeneralImageOperationPlanReply({ kind: 'operation-plan', operations: [operation] });
  const skill = parsed?.kind === 'operation-plan' ? parsed.operations[0] : null;
  if (!skill || (skill.kind !== 'recolor-surface' && skill.kind !== 'ground-composite')
    || !Number.isSafeInteger(variantIndex) || variantIndex < 0 || variantIndex >= skill.variants.length
    || (options.repairMode !== undefined && (skill.kind !== 'recolor-surface' || !isGeneralImageRecolorRepairMode(options.repairMode)))
    || Object.keys(request).length !== 5) return null;
  const { assets, version, taskId, intentEpoch } = request;
  const [source, subject, floor] = assets;
  if (assets.length !== (skill.kind === 'ground-composite' ? 3 : 2)
    || !source || source.id !== 'source' || source.role !== 'source'
    || !subject || subject.id !== 'subject-mask' || subject.role !== 'mask'
    || !sameFrameSize(source, subject)
    || source.width < 8 || source.height < 8 || source.width * source.height * assets.length > GENERAL_IMAGE_LIMITS.maxTotalPixels
    || skill.kind === 'ground-composite' && (!floor || floor.id !== 'floor-mask' || floor.role !== 'reference' || !sameFrameSize(source, floor))) return null;
  const sourcePixels = decodeGeneralImagePixels(source);
  const mask = decodeGeneralImagePixels(subject);
  const floorPixels = floor ? decodeGeneralImagePixels(floor) : null;
  if (!sourcePixels || !mask || floor && !floorPixels) return null;
  let inside = 0, outside = 0, floorOnly = 0;
  for (let index = 3; index < mask.length; index += 4) {
    if (mask[index]) inside++;
    else {
      outside++;
      if (floorPixels?.[index]) floorOnly++;
    }
  }
  if (!inside || !outside || floor && !floorOnly) return null;
  const variant = skill.variants[variantIndex]!;
  const edgeMarginPx = options.scope
    ? Math.max(0, Math.min(GENERAL_IMAGE_RECOLOR_EDGE_MARGIN_PX, Math.floor(options.edgeMarginPx ?? GENERAL_IMAGE_RECOLOR_EDGE_MARGIN_PX)))
    : 0;
  const config = skill.kind === 'recolor-surface'
    ? { kind: skill.kind, red: skill.parameters.red, green: skill.parameters.green, blue: skill.parameters.blue,
      ...variant,
      ...(options.scope ? { scope: options.scope, edgeMarginPx } : {}),
      ...(options.repairMode ? { repairMode: options.repairMode } : {}) }
    : { kind: skill.kind, ...variant };
  return { version, taskId, intentEpoch, program: `${programs[skill.kind]}\n_LOCAL_SKILL = ${JSON.stringify(config)}`, assets };
}
