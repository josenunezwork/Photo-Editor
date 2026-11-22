import { formatGeneralImagePreservationRubric, generalImagePreservationRubric, type GeneralImagePreservationCheck, type GeneralImagePreservationCheckResult } from '@/lib/automation/generalImage/preservationRubric';
import { requestContract, type GeneralImageRequestContract } from '@/lib/automation/generalImage/requestContract';
import type { GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { isRecord } from '@/lib/guards';

export function criticPreservationChecks(request: GeneralImageModelRequest, contract?: GeneralImageRequestContract): readonly GeneralImagePreservationCheck[] {
  if (request.role !== 'critic' || !request.preservationReview || !request.shareEvidence || request.batchReview) return [];
  if (!request.previews.some(view => view.role === 'source' && !view.crop)
    || !request.previews.some(view => view.role === 'candidate' && !view.crop)) return [];
  return generalImagePreservationRubric(contract ?? requestContract(request.goal, request.userDirections));
}

export function criticPreservationSchema(checks: readonly GeneralImagePreservationCheck[]) {
  const row = {
    type: 'object', additionalProperties: false, required: ['result', 'observation'],
    properties: {
      result: { type: 'string', enum: ['pass', 'fail', 'unclear'] },
      observation: { type: 'string', minLength: 1, maxLength: 400 },
    },
  };
  return {
    type: 'object', additionalProperties: false, required: checks.map(({ id }) => id),
    properties: Object.fromEntries(checks.map(({ id }) => [id, row])),
  };
}

export function criticPreservationGuidance(checks: readonly GeneralImagePreservationCheck[], protectedDetails: readonly string[]): string {
  if (checks.length === 0) return '';
  return ` Preservation checklist (sourceComparison.preservationChecks). ${formatGeneralImagePreservationRubric(checks, protectedDetails)}\nAny fail requires revise or reject, with the repair location in issues and a localized finding where supported. If the only unresolved checks are unclear, use uncertain. Accept only after every check passes and the task requirements are met.`;
}

export function readCriticPreservationChecks(value: unknown, checks: readonly GeneralImagePreservationCheck[]) {
  if (!isRecord(value) || Object.keys(value).length !== checks.length) return null;
  return checks.reduce<GeneralImagePreservationCheckResult[] | null>((rows, { id }) => {
    const row = value[id];
    if (rows === null || !Object.hasOwn(value, id) || !isRecord(row) || Object.keys(row).length !== 2
      || (row.result !== 'pass' && row.result !== 'fail' && row.result !== 'unclear')
      || typeof row.observation !== 'string' || !row.observation.trim() || row.observation.length > 400) return null;
    rows.push({ id, result: row.result, observation: row.observation.trim() });
    return rows;
  }, []);
}
