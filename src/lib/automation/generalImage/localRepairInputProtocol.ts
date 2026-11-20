import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { isExactDataRecord } from '@/lib/automation/guards';
import { parseGeneralImageRepairActivationRequest, parseGeneralImageRepairActivation, parseGeneralImageRepairInputCapability, parseGeneralImageRepairInputPlanningContext, parseGeneralImageRepairServiceInput, parseGeneralImageRepairPixels } from './repairInputProtocol';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, GENERAL_IMAGE_REPAIR_INPUT_PURPOSE } from './repairInputTypes';
import { GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA as SCHEMA, GENERAL_IMAGE_LOCAL_REPAIR_INPUT_PURPOSE as PURPOSE, GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID, type GeneralImageLocalRepairInputCapability, type GeneralImageLocalRepairInputPlanningContext, type GeneralImageLocalRepairActivationRequest, type GeneralImageLocalRepairActivation, type GeneralImageLocalRepairInput } from './localRepairInputTypes';

export function parseGeneralImageLocalRepairInputCapability(value: unknown): GeneralImageLocalRepairInputCapability | null {
  const parsed = isExactDataRecord(value) && value.version === SCHEMA ? parseGeneralImageRepairInputCapability({ ...value, version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA }) : null;
  return parsed ? Object.freeze({ ...parsed, version: SCHEMA }) : null;
}
export function parseGeneralImageLocalRepairInputPlanningContext(value: unknown): GeneralImageLocalRepairInputPlanningContext | null {
  const v = readExactDataRecord(value, { required: ['version', 'sourceAssetId', 'parentAssetId', 'verdict', 'summary', 'issues'], optional: ['findings'] });
  if (!v || v.version !== SCHEMA || v.parentAssetId !== 'source' && v.parentAssetId !== GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID) return null;
  const { parentAssetId, ...rest } = v;
  const parsed = parseGeneralImageRepairInputPlanningContext({ ...rest, version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA });
  return parsed ? Object.freeze({ ...parsed, version: SCHEMA, parentAssetId }) : null;
}
export function parseGeneralImageLocalRepairActivationRequest(value: unknown): GeneralImageLocalRepairActivationRequest | null {
  const parsed = isExactDataRecord(value) && value.purpose === PURPOSE ? parseGeneralImageRepairActivationRequest({ ...value, purpose: GENERAL_IMAGE_REPAIR_INPUT_PURPOSE }) : null;
  return parsed ? Object.freeze({ ...parsed, purpose: PURPOSE }) : null;
}
export function parseGeneralImageLocalRepairActivation(value: unknown): GeneralImageLocalRepairActivation | null {
  const parsed = isExactDataRecord(value) && value.purpose === PURPOSE ? parseGeneralImageRepairActivation({ ...value, purpose: GENERAL_IMAGE_REPAIR_INPUT_PURPOSE }) : null;
  return parsed ? Object.freeze({ ...parsed, purpose: PURPOSE }) : null;
}
export function parseGeneralImageLocalRepairInput(value: unknown): GeneralImageLocalRepairInput | null {
  const v = readExactDataRecord(value, { required: ['purpose', 'activationId', 'selectionRevision', 'scopeDigest', 'pixels', 'footprint', 'parent'] });
  if (!v || v.purpose !== PURPOSE) return null;
  const { parent: rawParent, ...rest } = v;
  const parsed = parseGeneralImageRepairServiceInput({ ...rest, purpose: GENERAL_IMAGE_REPAIR_INPUT_PURPOSE });
  if (!parsed) return null;
  const original = readExactDataRecord(rawParent, { required: ['kind'] });
  if (original?.kind === 'original') return Object.freeze({ ...parsed, purpose: PURPOSE, parent: Object.freeze({ kind: 'original' as const }) });
  const parent = readExactDataRecord(rawParent, { required: ['kind', 'outputId', 'pixels'] });
  const pixels = parent ? parseGeneralImageRepairPixels(parent.pixels) : null;
  return parent?.kind === 'registered-parent' && typeof parent.outputId === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(parent.outputId) && pixels && pixels.width === parsed.pixels.width && pixels.height === parsed.pixels.height
    ? Object.freeze({ ...parsed, purpose: PURPOSE, parent: Object.freeze({ kind: 'registered-parent' as const, outputId: parent.outputId, pixels }) }) : null;
}
