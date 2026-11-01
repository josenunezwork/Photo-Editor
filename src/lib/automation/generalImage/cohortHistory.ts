/** Storage compatibility preserves manifest data; historical policies never gain a live adapter identity. */
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import type { GeneralImageCohortManifest, GeneralImageCohortPolicyIdentity, GeneralImageHistoricalCohortManifest, GeneralImageHistoricalModelRoutingPolicy, GeneralImageStoredCohortManifest } from './cohortTypes';
import { parseCohortManifestShape } from './cohortManifestShape';
import { parseGeneralImageModelRoutingPolicy } from './modelRouting';

const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const model = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9._-]{1,100}$/.test(value);
const integer = (value: unknown, max: number): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= max;

/** The exact pre-identity policy shape is admitted only by the storage reader. */
function parseHistoricalPolicy(value: unknown): GeneralImageHistoricalModelRoutingPolicy | null {
  const v = readExactDataRecord(value, { required: ['policyId', 'routine', 'repair', 'critic', 'expert-critic', 'maxRepairCallsPerTask', 'maxConcurrentModelCalls', 'maxInputTokens', 'maxOutputTokens'] });
  const route = (value: unknown) => {
    const row = readExactDataRecord(value, { required: ['model', 'maxCostMicrosPerCall'] });
    return row && model(row.model) && integer(row.maxCostMicrosPerCall, 100_000_000)
      ? Object.freeze({ model: row.model, maxCostMicrosPerCall: row.maxCostMicrosPerCall }) : null;
  };
  const routine = v ? route(v.routine) : null; const repair = v ? route(v.repair) : null;
  const critic = v ? route(v.critic) : null; const expertCritic = v ? route(v['expert-critic']) : null;
  if (!v || !digest(v.policyId) || !routine || !repair || !critic || !expertCritic
    || !integer(v.maxRepairCallsPerTask, 24) || !integer(v.maxConcurrentModelCalls, 8)
    || !integer(v.maxInputTokens, 64000) || !integer(v.maxOutputTokens, 8192)) return null;
  return Object.freeze({ policyId: v.policyId, routine, repair, critic, 'expert-critic': expertCritic,
    maxRepairCallsPerTask: v.maxRepairCallsPerTask, maxConcurrentModelCalls: v.maxConcurrentModelCalls,
    maxInputTokens: v.maxInputTokens, maxOutputTokens: v.maxOutputTokens });
}

export type GeneralImageStoredCohortManifestRead =
  | Readonly<{ kind: 'current'; manifest: GeneralImageCohortManifest }>
  | Readonly<{ kind: 'historical-openai'; manifest: GeneralImageHistoricalCohortManifest }>;

/** Validates either complete shape and returns the original data without adding fields or rewriting digests. */
export function parseGeneralImageStoredCohortManifest(value: unknown): GeneralImageStoredCohortManifestRead | null {
  if (parseCohortManifestShape(value, parseGeneralImageModelRoutingPolicy)) return { kind: 'current', manifest: value as GeneralImageCohortManifest };
  const historical = parseCohortManifestShape(value, parseHistoricalPolicy);
  if (historical && historical.method.definition.schema !== 'general-image-method-v3' && historical.canarySelectionPolicy === undefined) return { kind: 'historical-openai', manifest: value as GeneralImageHistoricalCohortManifest };
  return null;
}

/** Presentation metadata stays outside the manifest and cannot supply an execution identity. */
export function readGeneralImageCohortPolicyIdentity(manifest: GeneralImageStoredCohortManifest): GeneralImageCohortPolicyIdentity {
  const policy = manifest.routingPolicy;
  return policy.plannerProvider === undefined
    ? { kind: 'historical-openai', plannerProvider: 'openai', plannerAdapterRevision: null }
    : { kind: 'current', plannerProvider: policy.plannerProvider, plannerAdapterRevision: policy.plannerAdapterRevision };
}
