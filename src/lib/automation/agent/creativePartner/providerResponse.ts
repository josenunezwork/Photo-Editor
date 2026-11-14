import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { readExactDataRecord } from '@/lib/automation/core/index';
import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';
import { CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1, parseCreativeAssignmentCp2OperationValueV1 } from './assignmentValidation';
import type { CreativePartnerProviderRequestV1 } from './providerTypes';

export interface CreativePartnerProviderProposalV1 {
  readonly version: 'creative-partner-proposal-v1';
  readonly requestId: string;
  readonly candidates: readonly Readonly<{ operations: readonly CreativeAssignmentOperationValueV1[] }>[];
}
/** Inert absolute parameter suggestions only; no model-authored source, region or node IDs. */
export function parseCreativePartnerProviderProposalV1(input: unknown, request: CreativePartnerProviderRequestV1): CreativePartnerProviderProposalV1 | null {
  try {
    if (request.purpose === 'review') return null;
    const raw: unknown = JSON.parse(canonicalStableJson(input, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1));
    const row = readExactDataRecord(raw, { required: ['version', 'requestId', 'candidates'] });
    if (!row || row.version !== 'creative-partner-proposal-v1' || row.requestId !== request.requestId
      || !Array.isArray(row.candidates) || row.candidates.length < 1 || row.candidates.length > (request.purpose === 'revision' ? 1 : 2)) return null;
    const candidates: Array<Readonly<{ operations: readonly CreativeAssignmentOperationValueV1[] }>> = [];
    const candidateKeys = new Set<string>();
    for (const value of row.candidates) {
      const candidate = readExactDataRecord(value, { required: ['operations'] });
      if (!candidate || !Array.isArray(candidate.operations) || candidate.operations.length < 1 || candidate.operations.length > 7) return null;
      const operations: CreativeAssignmentOperationValueV1[] = [];
      for (const operation of candidate.operations) {
        // ADR 0099: a model proposes inside CP2 § 2 only; the native ranges are for what a person types.
        const parsed = parseCreativeAssignmentCp2OperationValueV1(operation);
        if (!parsed || !request.operations.includes(parsed.kind) || operations.some(previous => previous.kind === parsed.kind)) return null;
        operations.push(parsed);
      }
      const key = canonicalStableJson(operations, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1);
      if (candidateKeys.has(key)) return null;
      candidateKeys.add(key); candidates.push(Object.freeze({ operations: Object.freeze(operations) }));
    }
    return Object.freeze({ version: 'creative-partner-proposal-v1', requestId: request.requestId, candidates: Object.freeze(candidates) });
  } catch { return null; }
}
