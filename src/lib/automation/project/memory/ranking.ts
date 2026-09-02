import {
  PROVIDER_OUTCOME_PARAMETER_KEYS,
  parseOutcomeTaskProfileV1,
  type OutcomeExemplarV1,
  type OutcomeMutationBand,
  type OutcomeParameterValueV1,
  type OutcomeTaskProfileV1,
} from './types';
import { AGENT_LAYER_BLEND_MODE_IDS } from '@/lib/automation/agent/agentDocumentGraph';

export const MAX_RANKED_OUTCOME_EXEMPLARS = 3;

export interface RankedOutcomeExemplarV1 {
  readonly exemplar: OutcomeExemplarV1;
  readonly score: number;
}

export interface ProviderOutcomeExemplarV1 {
  readonly taskProfile: OutcomeTaskProfileV1;
  readonly actionProjection: Readonly<{
    readonly action: OutcomeExemplarV1['actionProjection']['action'];
    readonly parameters: readonly OutcomeParameterValueV1[];
  }>;
  readonly acceptedProof: Readonly<{
    readonly mutationBand: OutcomeMutationBand;
    readonly assertionBand: '0' | '1-2' | '3-4' | '5-8' | '9-16';
    readonly reviewBand: '0' | '1' | '2-4';
    readonly recoveryBand: '0' | '1' | '2+';
  }>;
}

function overlapScore(left: readonly string[], right: readonly string[]): number {
  let overlap = 0;
  for (const value of left) if (right.includes(value)) overlap += 1;
  return overlap * 12 - (left.length + right.length - overlap * 2) * 2;
}

/**
 * Deterministic local ranking over closed classifications only. Free text is
 * intentionally not an input, and no runtime identity participates in rank.
 */
export function rankOutcomeExemplarsV1(
  exemplars: readonly OutcomeExemplarV1[],
  requestedProfile: OutcomeTaskProfileV1,
  now = Date.now(),
): readonly RankedOutcomeExemplarV1[] {
  const profile = parseOutcomeTaskProfileV1(requestedProfile);
  if (!profile || !Number.isSafeInteger(now) || now < 0) return Object.freeze([]);
  const ranked: RankedOutcomeExemplarV1[] = [];
  for (const exemplar of exemplars) {
    if (exemplar.expiresAt <= now) continue;
    const exactTaskPack = exemplar.taskProfile.taskPack === profile.taskPack;
    const score = (exactTaskPack ? 100 : 0)
      + (exemplar.taskProfile.assetClass === profile.assetClass ? 30 : 0)
      + (exemplar.taskProfile.complexity === profile.complexity ? 10 : 0)
      + overlapScore(exemplar.taskProfile.effects, profile.effects)
      + exemplar.result.assertionsPassed
      - exemplar.result.recoveryCount * 4;
    ranked.push(Object.freeze({ exemplar, score }));
  }
  ranked.sort((left, right) => right.score - left.score
    || right.exemplar.createdAt - left.exemplar.createdAt
    || left.exemplar.exemplarDigest.localeCompare(right.exemplar.exemplarDigest));
  return Object.freeze(ranked.slice(0, MAX_RANKED_OUTCOME_EXEMPLARS));
}

function assertionBand(value: number): ProviderOutcomeExemplarV1['acceptedProof']['assertionBand'] {
  if (value === 0) return '0';
  if (value <= 2) return '1-2';
  if (value <= 4) return '3-4';
  if (value <= 8) return '5-8';
  return '9-16';
}

function reviewBand(value: number): ProviderOutcomeExemplarV1['acceptedProof']['reviewBand'] {
  return value === 0 ? '0' : value === 1 ? '1' : '2-4';
}

function recoveryBand(value: number): ProviderOutcomeExemplarV1['acceptedProof']['recoveryBand'] {
  return value === 0 ? '0' : value === 1 ? '1' : '2+';
}

function providerSafeParameter(parameter: OutcomeParameterValueV1): boolean {
  if (!(PROVIDER_OUTCOME_PARAMETER_KEYS as readonly string[]).includes(parameter.key)) return false;
  if (parameter.key === 'visible') return typeof parameter.value === 'boolean';
  if (parameter.key === 'opacity-bps' || parameter.key === 'strength-bps') {
    return typeof parameter.value === 'number'
      && Number.isSafeInteger(parameter.value)
      && parameter.value >= 0
      && parameter.value <= 10_000;
  }
  if (parameter.key === 'blend-mode') {
    return typeof parameter.value === 'string'
      && (AGENT_LAYER_BLEND_MODE_IDS as readonly string[]).includes(parameter.value);
  }
  return parameter.key === 'operation-class'
    && typeof parameter.value === 'string'
    && ['flip', 'organize', 'selection', 'transform'].includes(parameter.value);
}

/**
 * Provider-safe few-shot projection. Ranking happens before projection and is
 * capped at three; internal digests, IDs, timestamps, lineage, and exact proof
 * counts never cross this boundary.
 */
export function providerOutcomeExemplarProjectionV1(
  exemplars: readonly OutcomeExemplarV1[],
  requestedProfile: OutcomeTaskProfileV1,
  now = Date.now(),
): readonly ProviderOutcomeExemplarV1[] {
  return Object.freeze(rankOutcomeExemplarsV1(exemplars, requestedProfile, now).map(({ exemplar }) => {
    const parameters = exemplar.actionProjection.parameters
      .filter(providerSafeParameter)
      .slice(0, PROVIDER_OUTCOME_PARAMETER_KEYS.length)
      .map((parameter) => Object.freeze({ ...parameter }));
    return Object.freeze({
      taskProfile: exemplar.taskProfile,
      actionProjection: Object.freeze({
        action: exemplar.actionProjection.action,
        parameters: Object.freeze(parameters),
      }),
      acceptedProof: Object.freeze({
        mutationBand: exemplar.result.mutationBand,
        assertionBand: assertionBand(exemplar.result.assertionsPassed),
        reviewBand: reviewBand(exemplar.result.milestoneReviews),
        recoveryBand: recoveryBand(exemplar.result.recoveryCount),
      }),
    });
  }));
}
