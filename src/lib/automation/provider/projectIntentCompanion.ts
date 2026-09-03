import {
  LOCAL_AI_COMPANION_NONCE_HEADER,
  localAiCompanionNonce,
  parseAiTreatmentCompanionPlanRequest,
  parseAiTreatmentNdjsonPlan,
  type AiTreatmentCompanionImage,
  type AiTreatmentCompanionMode,
} from './aiTreatmentCompanion';
import {
  LocalPlanningFailureError,
  isLocalPlanningFailureCode,
  localPlanningFailureErrorFromJsonWire,
} from './localPlanningFailure';
import { parseProjectIntentPlanV1, type ProjectIntentPlanV1 } from '@/lib/automation/project/projectIntentPlan';
import { GEMINI_PLANNING_PROFILES, type GeminiPlanningProfile } from './providerDefaults';
import { snapshotPlainData } from '@/lib/automation/core/planningGoalSafety';
import {
  OUTCOME_ACTION_PROJECTIONS,
  PROVIDER_OUTCOME_PARAMETER_KEYS,
  parseOutcomeTaskProfileV1,
  type OutcomeParameterValueV1,
  type ProviderOutcomeExemplarV1,
} from '@/lib/automation/project/memory';
import { AGENT_LAYER_BLEND_MODE_IDS } from '@/lib/automation/agent/agentDocumentGraph';

/** A separately-scoped loopback conversation; it is never an editor bridge. */
export const LOCAL_PROJECT_INTENT_COMPANION_PATH = '/__gimpshop/local-ai/project-intent-plan';
export const LOCAL_PROJECT_INTENT_COMPANION_REQUEST_VERSION = 1 as const;

export interface ProjectIntentCompanionTarget { id: string; version: number | null }
export interface ProjectIntentCompanionPlanRequest {
  allowRemoteContent: boolean;
  goal: string;
  images: AiTreatmentCompanionImage[];
  mode: AiTreatmentCompanionMode;
  /** Optional, explicitly consented, provider-safe local outcome summaries. */
  outcomeExamples?: readonly ProviderOutcomeExemplarV1[];
  /** A closed intent-level route; omitted requests remain on Fast. */
  planningProfile?: GeminiPlanningProfile;
  project: { id: string; updatedAt: number };
  representativeTargetId: string;
  selectedProjectRefIds: string[];
  targets: ProjectIntentCompanionTarget[];
  version: typeof LOCAL_PROJECT_INTENT_COMPANION_REQUEST_VERSION;
}
export interface ProjectIntentCompanionParseResult { errors: string[]; request: ProjectIntentCompanionPlanRequest | null }

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function id(value: unknown): value is string { return typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 128; }

const OUTCOME_EXAMPLE_MAXIMUM = 3;
const outcomeActions = new Set<string>(OUTCOME_ACTION_PROJECTIONS);
const parameterKeys = new Set<string>(PROVIDER_OUTCOME_PARAMETER_KEYS);
const mutationBands = new Set(['0', '1', '2-4', '5-8', '9-16', '17+']);
const assertionBands = new Set(['0', '1-2', '3-4', '5-8', '9-16']);
const reviewBands = new Set(['0', '1', '2-4']);
const recoveryBands = new Set(['0', '1', '2+']);

function exactKeys(source: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(source).length === keys.length && keys.every((key) => Object.prototype.hasOwnProperty.call(source, key));
}

function outcomeParameter(value: unknown): OutcomeParameterValueV1 | null {
  const source = record(value);
  if (!source || !exactKeys(source, ['key', 'value']) || typeof source.key !== 'string' || !parameterKeys.has(source.key)) return null;
  const parameter = source as { key: OutcomeParameterValueV1['key']; value: unknown };
  if (parameter.key === 'visible' && typeof parameter.value === 'boolean') return Object.freeze({ key: parameter.key, value: parameter.value });
  if ((parameter.key === 'opacity-bps' || parameter.key === 'strength-bps') && typeof parameter.value === 'number' && Number.isSafeInteger(parameter.value) && parameter.value >= 0 && parameter.value <= 10_000) return Object.freeze({ key: parameter.key, value: parameter.value });
  if (parameter.key === 'blend-mode' && typeof parameter.value === 'string' && (AGENT_LAYER_BLEND_MODE_IDS as readonly string[]).includes(parameter.value)) return Object.freeze({ key: parameter.key, value: parameter.value });
  if (parameter.key === 'operation-class' && typeof parameter.value === 'string' && ['flip', 'organize', 'selection', 'transform'].includes(parameter.value)) return Object.freeze({ key: parameter.key, value: parameter.value });
  return null;
}

function outcomeExample(value: unknown): ProviderOutcomeExemplarV1 | null {
  const source = record(value);
  if (!source || !exactKeys(source, ['taskProfile', 'actionProjection', 'acceptedProof'])) return null;
  const taskProfile = parseOutcomeTaskProfileV1(source.taskProfile);
  const actionProjection = record(source.actionProjection);
  const acceptedProof = record(source.acceptedProof);
  if (!taskProfile || !actionProjection || !exactKeys(actionProjection, ['action', 'parameters']) || typeof actionProjection.action !== 'string' || !outcomeActions.has(actionProjection.action)
    || !Array.isArray(actionProjection.parameters) || actionProjection.parameters.length > 5
    || !acceptedProof || !exactKeys(acceptedProof, ['mutationBand', 'assertionBand', 'reviewBand', 'recoveryBand'])
    || typeof acceptedProof.mutationBand !== 'string' || !mutationBands.has(acceptedProof.mutationBand)
    || typeof acceptedProof.assertionBand !== 'string' || !assertionBands.has(acceptedProof.assertionBand)
    || typeof acceptedProof.reviewBand !== 'string' || !reviewBands.has(acceptedProof.reviewBand)
    || typeof acceptedProof.recoveryBand !== 'string' || !recoveryBands.has(acceptedProof.recoveryBand)) return null;
  const parameters: OutcomeParameterValueV1[] = [];
  for (const item of actionProjection.parameters) {
    const parameter = outcomeParameter(item);
    if (!parameter || parameters.some((current) => current.key === parameter.key)) return null;
    parameters.push(parameter);
  }
  return Object.freeze({
    taskProfile,
    actionProjection: Object.freeze({ action: actionProjection.action as ProviderOutcomeExemplarV1['actionProjection']['action'], parameters: Object.freeze(parameters) }),
    acceptedProof: Object.freeze({
      mutationBand: acceptedProof.mutationBand as ProviderOutcomeExemplarV1['acceptedProof']['mutationBand'],
      assertionBand: acceptedProof.assertionBand as ProviderOutcomeExemplarV1['acceptedProof']['assertionBand'],
      reviewBand: acceptedProof.reviewBand as ProviderOutcomeExemplarV1['acceptedProof']['reviewBand'],
      recoveryBand: acceptedProof.recoveryBand as ProviderOutcomeExemplarV1['acceptedProof']['recoveryBand'],
    }),
  });
}

/** Validate local identity bindings before any image-bearing request leaves the browser. */
export function parseProjectIntentCompanionPlanRequest(value: unknown): ProjectIntentCompanionParseResult {
  const snapshot = snapshotPlainData(value);
  const input = snapshot.ok ? record(snapshot.value) : null;
  if (!input) return { errors: ['Project Intent planner request must be a plain data object.'], request: null };
  const allowed = ['allowRemoteContent', 'goal', 'images', 'mode', 'outcomeExamples', 'planningProfile', 'project', 'representativeTargetId', 'selectedProjectRefIds', 'targets', 'version'];
  const errors = Object.keys(input).filter((key) => !allowed.includes(key)).map((key) => `Project Intent planner request contains unsupported field: ${key}.`);
  if (input.version !== LOCAL_PROJECT_INTENT_COMPANION_REQUEST_VERSION) errors.push('Project Intent planner request version is not supported.');
  if (input.planningProfile !== undefined && !(typeof input.planningProfile === 'string' && (GEMINI_PLANNING_PROFILES as readonly string[]).includes(input.planningProfile))) {
    errors.push('planningProfile must be one of the published planning profiles.');
  }
  const outcomeExamples: ProviderOutcomeExemplarV1[] = [];
  if (input.outcomeExamples !== undefined) {
    if (!Array.isArray(input.outcomeExamples) || input.outcomeExamples.length > OUTCOME_EXAMPLE_MAXIMUM) {
      errors.push('outcomeExamples must contain at most three compact outcome examples.');
    } else {
      input.outcomeExamples.forEach((example, index) => {
        const parsedExample = outcomeExample(example);
        if (!parsedExample) errors.push(`outcomeExamples[${index}] must be an exact provider-safe outcome projection.`);
        else outcomeExamples.push(parsedExample);
      });
    }
  }
  // The mature treatment parser remains the common consent/image/metadata
  // boundary. Deliberately do not let its optional planning profile leak here.
  const base = parseAiTreatmentCompanionPlanRequest({
    allowRemoteContent: input.allowRemoteContent, goal: input.goal, images: input.images,
    mode: input.mode, project: input.project, selectedProjectRefIds: input.selectedProjectRefIds,
    version: 1,
  });
  if (!base.request) errors.push(...base.errors);
  if (base.request && !id(base.request.project.id)) errors.push('project.id must be at most 128 characters for a durable plan.');
  if (!id(input.representativeTargetId)) errors.push('representativeTargetId must be bounded safe text.');
  if (!Array.isArray(input.targets) || input.targets.length < 1 || input.targets.length > 1000) {
    errors.push('targets must contain 1 to 1000 entries.');
  }
  const targets: ProjectIntentCompanionTarget[] = [];
  if (Array.isArray(input.targets)) input.targets.forEach((entry, index) => {
    const target = record(entry);
    if (!target || Object.keys(target).some((key) => key !== 'id' && key !== 'version') || !id(target.id)
      || !(target.version === null || (typeof target.version === 'number' && Number.isSafeInteger(target.version) && target.version >= 0))) {
      errors.push(`targets[${index}] must contain exactly id and nullable non-negative integer version.`); return;
    }
    targets.push({ id: target.id, version: target.version as number | null });
  });
  if (new Set(targets.map((target) => target.id)).size !== targets.length) errors.push('targets must have unique ids.');
  if (id(input.representativeTargetId) && !targets.some((target) => target.id === input.representativeTargetId)) errors.push('representativeTargetId must be one of targets.');
  if (base.request && base.request.selectedProjectRefIds.length !== targets.length
    || base.request && base.request.selectedProjectRefIds.some((ref, index) => ref !== targets[index]?.id)) errors.push('selectedProjectRefIds must exactly match ordered target ids.');
  if (input.mode !== 'describe-goal') errors.push('Project Intent planning requires describe-goal mode.');
  if (base.request && (base.request.images.length !== 1 || base.request.images[0]?.role !== 'target')) errors.push('images must contain exactly one target image.');
  if (errors.length || !base.request || !id(input.representativeTargetId) || targets.length === 0) return { errors, request: null };
  // Do not spread the treatment request: its compatibility parser injects a
  // treatment-only planningProfile default which this closed route rejects.
  return {
    errors: [],
    request: {
      allowRemoteContent: base.request.allowRemoteContent,
      goal: base.request.goal,
      images: [base.request.images[0]!],
      mode: 'describe-goal',
      ...(input.outcomeExamples === undefined ? {} : { outcomeExamples: Object.freeze(outcomeExamples) }),
      ...(input.planningProfile === undefined ? {} : { planningProfile: input.planningProfile as GeminiPlanningProfile }),
      project: base.request.project,
      representativeTargetId: input.representativeTargetId,
      selectedProjectRefIds: base.request.selectedProjectRefIds,
      targets,
      version: LOCAL_PROJECT_INTENT_COMPANION_REQUEST_VERSION,
    },
  };
}

async function responseJson(response: Response): Promise<unknown> { try { return await response.json() as unknown; } catch { return null; } }

/**
 * Custom/test fetch implementations do not always honor AbortSignal. Race the
 * transport promise as well as passing the signal so the local companion's
 * absolute deadline and user cancellation remain real client boundaries.
 */
async function fetchProjectIntentCompanion(
  fetcher: typeof fetch,
  input: RequestInfo | URL,
  init: RequestInit,
  signal: AbortSignal,
): Promise<Response> {
  if (signal.aborted) throw signal.reason ?? new DOMException('Local companion request was aborted.', 'AbortError');
  return new Promise<Response>((resolve, reject) => {
    let settled = false;
    const settle = (callback: () => void) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      callback();
    };
    const onAbort = () => settle(() => reject(signal.reason ?? new DOMException('Local companion request was aborted.', 'AbortError')));
    signal.addEventListener('abort', onAbort, { once: true });
    void fetcher(input, { ...init, signal }).then(
      (response) => settle(() => resolve(response)),
      (error: unknown) => settle(() => reject(error)),
    );
  });
}

export async function requestProjectIntentCompanionPlan(request: ProjectIntentCompanionPlanRequest, options: {
  documentRef?: Pick<Document, 'querySelector'>; fetcher?: typeof fetch; locationRef?: Pick<Location, 'origin'>;
  onActivity?: (activity: { maxRounds: number; round: number; stage: string }) => void; signal?: AbortSignal; timeoutMs?: number;
} = {}): Promise<ProjectIntentPlanV1> {
  const parsed = parseProjectIntentCompanionPlanRequest(request);
  if (!parsed.request) throw new Error(parsed.errors.join(' '));
  const nonce = localAiCompanionNonce(options.documentRef);
  if (!nonce) throw new Error('Local AI companion is not enabled for this development server.');
  if (options.signal?.aborted) throw options.signal.reason ?? new DOMException('Local companion request was aborted.', 'AbortError');
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? 45_000;
  const deadline = Date.now() + timeoutMs;
  let externalAbort = false;
  let timedOut = false;
  const abort = () => { externalAbort = true; controller.abort(options.signal?.reason); };
  const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  options.signal?.addEventListener('abort', abort, { once: true });
  try {
    const response = await fetchProjectIntentCompanion(options.fetcher ?? fetch, new URL(LOCAL_PROJECT_INTENT_COMPANION_PATH, (options.locationRef ?? window.location).origin), {
      body: JSON.stringify(parsed.request), credentials: 'same-origin', method: 'POST', signal: controller.signal,
      headers: { Accept: 'application/x-ndjson', 'Content-Type': 'application/json', [LOCAL_AI_COMPANION_NONCE_HEADER]: nonce },
    }, controller.signal);
    const streamed = /^application\/x-ndjson(?:;|$)/i.test(response.headers.get('content-type') ?? '')
      ? await parseAiTreatmentNdjsonPlan(response, options.onActivity, controller.signal, Math.max(1, deadline - Date.now())) : null;
    if (externalAbort || options.signal?.aborted) throw options.signal?.reason ?? new DOMException('Local companion request was aborted.', 'AbortError');
    if (/^application\/x-ndjson(?:;|$)/i.test(response.headers.get('content-type') ?? '') && streamed === null) throw new LocalPlanningFailureError('malformed-ndjson');
    const value = streamed ?? await responseJson(response);
    const plan = record(value)?.type === 'plan' ? record(value)?.plan : record(value)?.plan;
    const parsedPlan = parseProjectIntentPlanV1(plan);
    if (response.ok && parsedPlan.plan) return parsedPlan.plan;
    const code = record(value)?.code;
    const provenLocalFailure = localPlanningFailureErrorFromJsonWire(value);
    throw provenLocalFailure ?? new LocalPlanningFailureError(isLocalPlanningFailureCode(code) ? code : 'invalid-plan');
  } catch (error) {
    if (externalAbort || options.signal?.aborted) throw options.signal?.reason ?? error;
    if (error instanceof LocalPlanningFailureError) throw error;
    throw new LocalPlanningFailureError(timedOut || controller.signal.aborted ? 'timeout' : 'provider-unavailable');
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener('abort', abort);
  }
}
