import {
  LOCAL_AI_COMPANION_NONCE_HEADER,
  localAiCompanionNonce,
} from './aiTreatmentCompanion';
import {
  LocalPlanningFailureError,
  isLocalPlanningFailureCode,
  localPlanningFailureErrorFromJsonWire,
} from './localPlanningFailure';
import { type ProjectIntentCompanionTarget } from './projectIntentCompanion';
import {
  parseProjectIntentPlanV1,
  type ProjectIntentPlanV1,
} from '@/lib/automation/project/projectIntentPlan';
import {
  parseProjectVisualAnalysisBundle,
  type ProjectVisualAnalysisBundle,
} from '@/lib/automation/project/projectVisualAnalysis';
import {
  GEMINI_PLANNING_PROFILES,
  type GeminiPlanningProfile,
} from './providerDefaults';
import {
  inspectPlanningGoalSafety,
  snapshotPlainData,
} from '@/lib/automation/core/planningGoalSafety';

/** A dev-only, two-stage companion route for efficient large-project visual review. */
export const LOCAL_PROJECT_ANALYSIS_COMPANION_PATH =
  '/__gimpshop/local-ai/project-analysis-plan';
export const LOCAL_PROJECT_ANALYSIS_COMPANION_REQUEST_VERSION = 1 as const;

export type ProjectAnalysisCompanionPhase = 'overview' | 'reviewed-details';
export type ProjectAnalysisCompanionPlanRequest = Readonly<{
  allowRemoteContent: true;
  bundle: ProjectVisualAnalysisBundle;
  goal: string;
  phase: ProjectAnalysisCompanionPhase;
  planningProfile?: GeminiPlanningProfile;
  project: { id: string; updatedAt: number };
  representativeTargetId: string;
  selectedProjectRefIds: string[];
  targets: ProjectIntentCompanionTarget[];
  version: typeof LOCAL_PROJECT_ANALYSIS_COMPANION_REQUEST_VERSION;
}>;
export type ProjectAnalysisCompanionResult =
  | Readonly<{ kind: 'plan'; plan: ProjectIntentPlanV1 }>
  | Readonly<{
      detailTokens: readonly string[];
      kind: 'detail-review-required';
    }>;

type RecordValue = Record<string, unknown>;
function record(value: unknown): RecordValue | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    return null;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null
    ? (value as RecordValue)
    : null;
}
function id(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim() === value &&
    value.length > 0 &&
    value.length <= 128
  );
}

/** Reuses Project Intent's identity/goal/image-consent validation, then binds the detached visual bundle. */
export function parseProjectAnalysisCompanionPlanRequest(value: unknown): {
  errors: string[];
  request: ProjectAnalysisCompanionPlanRequest | null;
} {
  const snapshot = snapshotPlainData(value);
  const input = snapshot.ok ? record(snapshot.value) : null;
  if (!input)
    return {
      errors: ['Project Analysis request must be a plain data object.'],
      request: null,
    };
  const allowed = [
    'allowRemoteContent',
    'bundle',
    'goal',
    'phase',
    'planningProfile',
    'project',
    'representativeTargetId',
    'selectedProjectRefIds',
    'targets',
    'version',
  ];
  const errors = Object.keys(input)
    .filter((key) => !allowed.includes(key))
    .map(
      (key) => `Project Analysis request contains unsupported field: ${key}.`,
    );
  if (input.version !== LOCAL_PROJECT_ANALYSIS_COMPANION_REQUEST_VERSION)
    errors.push('Project Analysis request version is not supported.');
  if (input.phase !== 'overview' && input.phase !== 'reviewed-details')
    errors.push('Project Analysis request phase is not supported.');
  if (input.allowRemoteContent !== true)
    errors.push(
      'Project Analysis requires explicit allowRemoteContent consent.',
    );
  if (
    typeof input.goal !== 'string' ||
    input.goal.length === 0 ||
    input.goal.length > 12_000
  )
    errors.push('Project Analysis goal must be non-empty bounded text.');
  else {
    const safety = inspectPlanningGoalSafety(input.goal);
    if (!safety.safe) errors.push(safety.message);
  }
  if (
    input.planningProfile !== undefined &&
    !(
      typeof input.planningProfile === 'string' &&
      (GEMINI_PLANNING_PROFILES as readonly string[]).includes(
        input.planningProfile,
      )
    )
  )
    errors.push(
      'planningProfile must be one of the published planning profiles.',
    );
  const project = record(input.project);
  if (
    !project ||
    Object.keys(project).some((key) => key !== 'id' && key !== 'updatedAt') ||
    !id(project?.id) ||
    !Number.isSafeInteger(project?.updatedAt) ||
    (project.updatedAt as number) < 0
  )
    errors.push(
      'project must contain exact safe id and non-negative integer updatedAt.',
    );
  if (!id(input.representativeTargetId))
    errors.push('representativeTargetId must be bounded safe text.');
  const refs = Array.isArray(input.selectedProjectRefIds)
    ? input.selectedProjectRefIds
    : null;
  if (
    !refs ||
    refs.length < 1 ||
    refs.length > 1000 ||
    refs.some((entry) => !id(entry)) ||
    new Set(refs).size !== refs?.length
  )
    errors.push(
      'selectedProjectRefIds must contain 1 to 1000 unique safe ids.',
    );
  const targets: ProjectIntentCompanionTarget[] = [];
  if (
    !Array.isArray(input.targets) ||
    input.targets.length < 1 ||
    input.targets.length > 1000
  )
    errors.push('targets must contain 1 to 1000 entries.');
  else
    input.targets.forEach((entry, index) => {
      const target = record(entry);
      if (
        !target ||
        Object.keys(target).some((key) => key !== 'id' && key !== 'version') ||
        !id(target.id) ||
        !(
          target.version === null ||
          (typeof target.version === 'number' &&
            Number.isSafeInteger(target.version) &&
            target.version >= 0)
        )
      )
        errors.push(
          `targets[${index}] must contain exactly id and nullable non-negative integer version.`,
        );
      else
        targets.push({
          id: target.id,
          version: target.version as number | null,
        });
    });
  if (new Set(targets.map((target) => target.id)).size !== targets.length)
    errors.push('targets must have unique ids.');
  if (
    id(input.representativeTargetId) &&
    !targets.some((target) => target.id === input.representativeTargetId)
  )
    errors.push('representativeTargetId must be one of targets.');
  if (
    refs &&
    (refs.length !== targets.length ||
      refs.some((ref, index) => ref !== targets[index]?.id))
  )
    errors.push('selectedProjectRefIds must exactly match ordered target ids.');
  const parsedBundle = parseProjectVisualAnalysisBundle(input.bundle);
  if (!parsedBundle.bundle) errors.push(...parsedBundle.errors);
  if (
    parsedBundle.bundle &&
    input.phase === 'overview' &&
    parsedBundle.bundle.details.length !== 0
  )
    errors.push(
      'Overview Project Analysis requests cannot include detail images.',
    );
  if (
    parsedBundle.bundle &&
    input.phase === 'reviewed-details' &&
    (parsedBundle.bundle.details.length < 1 ||
      parsedBundle.bundle.details.length > 6)
  )
    errors.push(
      'Reviewed-detail Project Analysis requests require one to six exact detail images.',
    );
  if (
    errors.length ||
    !project ||
    !id(project.id) ||
    !Number.isSafeInteger(project.updatedAt) ||
    !refs ||
    !parsedBundle.bundle ||
    (input.phase !== 'overview' && input.phase !== 'reviewed-details')
  )
    return { errors, request: null };
  return {
    errors: [],
    request: {
      allowRemoteContent: true,
      bundle: parsedBundle.bundle,
      goal: input.goal as string,
      phase: input.phase,
      ...(input.planningProfile === undefined
        ? {}
        : { planningProfile: input.planningProfile as GeminiPlanningProfile }),
      project: { id: project.id, updatedAt: project.updatedAt as number },
      representativeTargetId: input.representativeTargetId as string,
      selectedProjectRefIds: [...refs],
      targets,
      version: LOCAL_PROJECT_ANALYSIS_COMPANION_REQUEST_VERSION,
    },
  };
}

async function responseJson(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown;
  } catch {
    return null;
  }
}

function hasExactKeys(value: RecordValue, keys: readonly string[]): boolean {
  const actual = Object.keys(value);
  return (
    actual.length === keys.length &&
    keys.every((key) => Object.prototype.hasOwnProperty.call(value, key))
  );
}

function safeDetailReviewTokens(
  value: RecordValue,
  request: ProjectAnalysisCompanionPlanRequest,
): readonly string[] | null {
  if (
    !hasExactKeys(value, ['detailTokens', 'type']) ||
    value.type !== 'detail-review-required' ||
    !Array.isArray(value.detailTokens) ||
    value.detailTokens.length < 1 ||
    value.detailTokens.length > 6 ||
    value.detailTokens.some((token) => typeof token !== 'string')
  )
    return null;
  const tokens = value.detailTokens as string[];
  const roster = new Set(
    request.bundle.sheets.flatMap((sheet) => [...sheet.tokens]),
  );
  return new Set(tokens).size === tokens.length &&
    tokens.every((token) => roster.has(token))
    ? [...tokens]
    : null;
}

export async function requestProjectAnalysisCompanionPlan(
  request: ProjectAnalysisCompanionPlanRequest,
  options: {
    documentRef?: Pick<Document, 'querySelector'>;
    fetcher?: typeof fetch;
    locationRef?: Pick<Location, 'origin'>;
    onActivity?: (activity: {
      maxRounds: number;
      round: number;
      stage: string;
    }) => void;
    signal?: AbortSignal;
    timeoutMs?: number;
  } = {},
): Promise<ProjectAnalysisCompanionResult> {
  const parsed = parseProjectAnalysisCompanionPlanRequest(request);
  if (!parsed.request) throw new Error(parsed.errors.join(' '));
  const nonce = localAiCompanionNonce(options.documentRef);
  if (!nonce)
    throw new Error(
      'Local AI companion is not enabled for this development server.',
    );
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? 45_000;
  let externalAbort = false;
  let timedOut = false;
  const abort = () => {
    externalAbort = true;
    controller.abort(options.signal?.reason);
  };
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  options.signal?.addEventListener('abort', abort, { once: true });
  try {
    const fetcher = options.fetcher ?? fetch;
    const origin = (options.locationRef ?? window.location).origin;
    const response = await fetcher(
      new URL(LOCAL_PROJECT_ANALYSIS_COMPANION_PATH, origin),
      {
        body: JSON.stringify(parsed.request),
        credentials: 'same-origin',
        method: 'POST',
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          [LOCAL_AI_COMPANION_NONCE_HEADER]: nonce,
        },
      },
    );
    const value = record(await responseJson(response));
    if (externalAbort || options.signal?.aborted)
      throw (
        options.signal?.reason ??
        new DOMException('Local companion request was aborted.', 'AbortError')
      );
    const detailTokens = value && safeDetailReviewTokens(value, parsed.request);
    if (response.ok && detailTokens)
      return {
        detailTokens,
        kind: 'detail-review-required',
      };
    const parsedPlan =
      response.ok &&
      value &&
      hasExactKeys(value, ['plan', 'type']) &&
      value.type === 'plan'
        ? parseProjectIntentPlanV1(value.plan)
        : { plan: null };
    if (response.ok && parsedPlan.plan)
      return { kind: 'plan', plan: parsedPlan.plan };
    throw (
      localPlanningFailureErrorFromJsonWire(value) ??
      new LocalPlanningFailureError(
        isLocalPlanningFailureCode(value?.code) ? value.code : 'invalid-plan',
      )
    );
  } catch (error) {
    if (externalAbort || options.signal?.aborted)
      throw options.signal?.reason ?? error;
    if (error instanceof LocalPlanningFailureError) throw error;
    throw new LocalPlanningFailureError(
      timedOut || controller.signal.aborted
        ? 'timeout'
        : 'provider-unavailable',
    );
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', abort);
  }
}
