/**
 * A small, intentionally boring live compatibility canary for the companion
 * planning routes that do not mutate an editor. It uses only a fixed 1×1 PNG
 * and fixed metadata; it never opens a Library project or prints provider
 * content, identifiers, requests, paths, or errors.
 */
import { GEMINI_AUTOMATION_DEFAULT_MODEL } from '@/lib/automation/provider/providerDefaults';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isRecord } from '@/lib/guards';
import {
  createProcedureSkillCompanionRequestV1,
  buildProcedureSkillCompanionProviderRequestV1,
  parseProcedureSkillCompanionProviderResponseV1,
  parseProcedureSkillCompanionResponseV1,
} from '@/lib/automation/provider/procedureSkillCompanion';
import {
  buildRegionSuggestionCompanionProviderRequestV1,
  parseRegionSuggestionCompanionProviderResponseV1,
  parseRegionSuggestionCompanionRequest,
  regionSuggestionCompanionEvidence,
  type RegionSuggestionCompanionRequestV1,
} from '@/lib/automation/provider/regionSuggestionCompanion';
import {
  createRegionSuggestionArtifactV1,
  normalizeRegionSuggestionProviderDto,
  verifyRegionSuggestionArtifactV1,
} from '@/lib/automation/spatial/regionSuggestion';
import {
  parseAiTreatmentCompanionPlanRequest,
  type AiTreatmentCompanionPlanRequest,
} from '@/lib/automation/provider/aiTreatmentCompanion';
import { parseProjectIntentCompanionPlanRequest, type ProjectIntentCompanionPlanRequest } from '@/lib/automation/provider/projectIntentCompanion';
import {
  compileProjectIntentPlanningDto,
  parseProjectIntentPlanningDto,
  projectIntentCapabilityIndex,
} from '@/lib/automation/project/projectIntentPlanningContract';
import {
  parseProjectIntentPlanV1,
  serializeProjectIntentPlanV1,
} from '@/lib/automation/project/projectIntentPlan';
import {
  projectIntentPlanningInstruction,
  projectIntentFollowUpInstruction,
  projectIntentMissingFunctionCallRetryInstruction,
  projectIntentSystemInstruction,
} from '@/lib/automation/project/projectIntentDisclosure';
import { localAiTreatmentCompilerInstructions, localAiTreatmentPlanningInstruction } from './local-ai-companion-plugin';
import { createProjectIntentPlannerHarnessOptions } from './local-planning-harness-contract';
import { parseAiTreatmentPlanningDto } from '@/lib/automation/project/aiTreatmentPlanningContract';
import { parseAutomationRecipeJson } from '@/lib/automation/recipe/recipeValidation';
import {
  aiTreatmentPlanningToolDefinitionsForRound,
  projectIntentPlanningToolDefinitionsForRound,
} from '@/lib/automation/recipe/toolCatalog';
import {
  disposeGeminiNodeResponder,
  geminiInteractionsNodeResponder,
  geminiNodeResponder,
  resolveGeminiApiKey,
  type GeminiNodeResponder,
} from '@/lib/automation/provider/geminiNodeTransport';
import {
  parseOpenAiAutomationResponse,
  runOpenAiAutomationInstruction,
  type OpenAiResponsesRequest,
} from '@/lib/automation/provider/responsesProtocol';
import { createOpenAiAutomationVisionGrid } from '@/lib/automation/provider/visionGrid';
import { projectIntentDescribeToolResult } from '@/lib/automation/project/projectIntentPlanningContract';
import { ProviderCassetteError } from '@/lib/automation/provider/providerCassette';
import { ProviderDeadlineError, createProviderDeadline } from './provider-deadline';
import { createCassetteTransport, parseCassetteModeArgs } from './provider-cassette-io';

const CANARY_ID = 'gemini-workflow-canary';

const MODEL = GEMINI_AUTOMATION_DEFAULT_MODEL;
const MAX_PROVIDER_REQUESTS = 4;
const PER_SCENARIO_DEADLINE_MS = 45_000;
const TOTAL_DEADLINE_MS = 150_000;
const EXACT_FLAGS = new Set([
  '--live',
  '--allow-remote-content',
  '--max-provider-requests=4',
]);
export const GEMINI_WORKFLOW_CANARY_SYNTHETIC_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL5WQAAAABJRU5ErkJggg==';
const SYNTHETIC_PNG = GEMINI_WORKFLOW_CANARY_SYNTHETIC_PNG;
const HASH = 'a'.repeat(64);

export const GEMINI_WORKFLOW_CANARY_SCENARIOS = [
  'ai-treatment',
  'project-intent',
  'procedure-skill',
  'region-suggestions',
] as const;
export type GeminiWorkflowCanaryScenario = typeof GEMINI_WORKFLOW_CANARY_SCENARIOS[number];
export type GeminiWorkflowCanaryClassification =
  | 'accepted'
  | 'cassette-corpus-empty'
  | 'cassette-miss'
  | 'invalid-cli-arguments'
  | 'invalid-fixture'
  | 'provider-call-cap-exceeded'
  | 'provider-error'
  | 'provider-rejected'
  | 'provider-timeout'
  | 'provider-unavailable'
  | 'rate-limited'
  | 'proposal-rejected';
export type GeminiWorkflowCanaryOutput = Readonly<{
  classification: GeminiWorkflowCanaryClassification;
  mountedEditorMutations: 0;
  planningMutations: 0;
  providerDispatches: number;
  requestCeiling: typeof MAX_PROVIDER_REQUESTS;
  scenarios: Readonly<Record<GeminiWorkflowCanaryScenario, 'accepted' | 'failed' | 'not-run'>>;
  status: 'accepted' | 'failed';
  userFilesRead: 0;
  version: 1;
}>;

export interface GeminiWorkflowCanaryDependencies {
  readonly createDeadline: typeof createProviderDeadline;
  readonly createResponder: typeof geminiNodeResponder;
  readonly createInteractionsResponder: typeof geminiInteractionsNodeResponder;
  readonly disposeResponder: typeof disposeGeminiNodeResponder;
  readonly resolveApiKey: typeof resolveGeminiApiKey;
  /** Test seam. Production validates all fixed fixtures before key resolution. */
  readonly validateFixtures: () => Promise<boolean>;
}
const productionDependencies: GeminiWorkflowCanaryDependencies = {
  createDeadline: createProviderDeadline,
  createResponder: geminiNodeResponder,
  createInteractionsResponder: geminiInteractionsNodeResponder,
  disposeResponder: disposeGeminiNodeResponder,
  resolveApiKey: resolveGeminiApiKey,
  validateFixtures: fixturesAreValid,
};

class ProviderRequestCapError extends Error {
  constructor() { super('Provider request cap exceeded.'); this.name = 'ProviderRequestCapError'; }
}

/** A total timeout must cancel the active provider fetch, not only its await. */
function combinedAbortSignal(primary: AbortSignal, total: AbortSignal): { clear: () => void; signal: AbortSignal } {
  const controller = new AbortController();
  const abort = (source: AbortSignal) => controller.abort(source.reason);
  if (primary.aborted) abort(primary);
  else if (total.aborted) abort(total);
  else {
    const abortPrimary = () => abort(primary);
    const abortTotal = () => abort(total);
    primary.addEventListener('abort', abortPrimary, { once: true });
    total.addEventListener('abort', abortTotal, { once: true });
    return {
      clear: () => {
        primary.removeEventListener('abort', abortPrimary);
        total.removeEventListener('abort', abortTotal);
      },
      signal: controller.signal,
    };
  }
  return { clear: () => undefined, signal: controller.signal };
}

function exactCli(args: readonly string[]): boolean {
  return args.length === EXACT_FLAGS.size && new Set(args).size === EXACT_FLAGS.size && args.every((arg) => EXACT_FLAGS.has(arg));
}
function scenarioState(value: 'accepted' | 'failed' | 'not-run' = 'not-run'): Record<GeminiWorkflowCanaryScenario, 'accepted' | 'failed' | 'not-run'> {
  return { 'ai-treatment': value, 'project-intent': value, 'procedure-skill': value, 'region-suggestions': value };
}
function output(classification: GeminiWorkflowCanaryClassification, dispatches: number, scenarios: Record<GeminiWorkflowCanaryScenario, 'accepted' | 'failed' | 'not-run'>): GeminiWorkflowCanaryOutput {
  return Object.freeze({ classification, mountedEditorMutations: 0, planningMutations: 0, providerDispatches: Math.max(0, Math.min(MAX_PROVIDER_REQUESTS, dispatches)), requestCeiling: MAX_PROVIDER_REQUESTS, scenarios: Object.freeze({ ...scenarios }), status: classification === 'accepted' ? 'accepted' : 'failed', userFilesRead: 0, version: 1 });
}
function failure(error: unknown): GeminiWorkflowCanaryClassification {
  if (error instanceof ProviderRequestCapError) return 'provider-call-cap-exceeded';
  if (error instanceof ProviderDeadlineError || (error instanceof DOMException && error.name === 'AbortError')) return 'provider-timeout';
  if (error instanceof ProviderCassetteError) return 'cassette-miss';
  // Gemini transports expose only this bounded status prefix. Do not inspect
  // arbitrary provider error bodies, which could contain request content.
  const status = error instanceof Error
    ? /^Gemini(?: Interactions)? request failed: ([1-5]\d\d)$/u.exec(error.message)?.[1]
    : undefined;
  if (status === '429') return 'rate-limited';
  if (status?.startsWith('4')) return 'provider-rejected';
  if (status?.startsWith('5')) return 'provider-unavailable';
  return 'provider-error';
}
function oneCall(response: unknown, expectedName: string): Record<string, unknown> | null {
  const parsed = parseOpenAiAutomationResponse(response);
  if (parsed.errors.length !== 0 || parsed.outputText !== '' || parsed.functionCalls.length !== 1) return null;
  const call = parsed.functionCalls[0];
  return call?.name === expectedName ? call.arguments : null;
}

function treatmentFixture(): AiTreatmentCompanionPlanRequest | null {
  return parseAiTreatmentCompanionPlanRequest({
    allowRemoteContent: true, goal: 'Reduce visible noise with one safe whole-image action.',
    images: [{ dataUrl: SYNTHETIC_PNG, gridApplied: true, height: 1, role: 'target', width: 1 }],
    mode: 'describe-goal', planningProfile: 'fast', project: { id: 'synthetic-project', updatedAt: 1 },
    selectedProjectRefIds: ['synthetic-target'], version: 1,
  }).request;
}

function projectIntentFixture(): ProjectIntentCompanionPlanRequest | null {
  return parseProjectIntentCompanionPlanRequest({
    allowRemoteContent: true, goal: 'For the one fixed synthetic target, submit exactly one replayable batch recipe: apply denoise, then export a PNG copy. Do not add other actions or gaps.',
    images: [{ dataUrl: SYNTHETIC_PNG, gridApplied: true, height: 1, role: 'target', width: 1 }],
    mode: 'describe-goal', planningProfile: 'fast', project: { id: 'synthetic-project', updatedAt: 1 },
    representativeTargetId: 'synthetic-target', selectedProjectRefIds: ['synthetic-target'], targets: [{ id: 'synthetic-target', version: 1 }], version: 1,
  }).request;
}

type FixedRegionFixture = Readonly<{
  evidence: Awaited<ReturnType<typeof regionSuggestionCompanionEvidence>>;
  request: RegionSuggestionCompanionRequestV1;
}>;

/**
 * The first parse/evidence pass obtains the real digest of the fixed PNG. The
 * second parse binds that digest as the fixed synthetic source witness. This
 * gives the artifact the same local request/evidence path as the companion,
 * while keeping all identity values generic and non-user-derived.
 */
export async function createFixedRegionSuggestionCanaryFixture(): Promise<FixedRegionFixture | null> {
  const requestInput = (sourceHash: string) => ({
    allowRemoteContent: true,
    binding: {
      documentRefId: 'synthetic-document', projectId: 'synthetic-project',
      projectUpdatedAt: '2026-08-01T00:00:00.000Z', requestId: 'synthetic-request',
      source: { kind: 'snapshot-content-v1', sha256: sourceHash },
      sourceDimensions: { height: 1, orientation: 'decoded-upright-v1', width: 1 },
    },
    preview: { dataUrl: SYNTHETIC_PNG, height: 1, width: 1 }, query: 'subject', requestId: 'synthetic-request', version: 1,
  });
  const provisional = await parseRegionSuggestionCompanionRequest(requestInput(HASH));
  if (!provisional) return null;
  const provisionalEvidence = await regionSuggestionCompanionEvidence(provisional);
  const request = await parseRegionSuggestionCompanionRequest(requestInput(provisionalEvidence.preview.sha256));
  if (!request) return null;
  const evidence = await regionSuggestionCompanionEvidence(request);
  return evidence.preview.sha256 === request.binding.source.sha256 ? Object.freeze({ evidence, request }) : null;
}

async function fixturesAreValid(): Promise<boolean> {
  const treatment = treatmentFixture();
  const projectIntent = projectIntentFixture();
  if (!treatment || !projectIntent) return false;
  const skill = await createProcedureSkillCompanionRequestV1(
    'Set the reviewed layer opacity to 72% using the saved procedure.',
    { operationClasses: ['set-layer-properties'], parameters: [{ ref: 'p1', type: 'basis-points', value: 7200 }], roleCount: 1, targetSetCount: 1, worstCase: { assertions: 1, executions: 1, inspections: 0, mutations: 1 } },
  );
  if (!skill) return false;
  // These builders repeat their own strict validation. Calling them before the
  // key lookup makes malformed fixed canary data a zero-dispatch failure.
  if (!checkedWorkflowProviderRequest(buildProcedureSkillCompanionProviderRequestV1(skill, MODEL))) return false;
  if (!await createFixedRegionSuggestionCanaryFixture()) return false;
  if (!checkedWorkflowProviderRequest(buildRegionSuggestionCompanionProviderRequestV1({ previewDataUrl: SYNTHETIC_PNG, query: 'subject', model: MODEL }))) return false;
  return true;
}

function treatmentRequest(request: AiTreatmentCompanionPlanRequest): OpenAiResponsesRequest {
  return {
    input: [{ content: [...request.images.map((image) => ({ detail: 'low' as const, image_url: image.dataUrl, type: 'input_image' as const })), { text: localAiTreatmentPlanningInstruction(request), type: 'input_text' as const }], role: 'user' }],
    instructions: localAiTreatmentCompilerInstructions(), max_output_tokens: 512, model: MODEL,
    parallel_tool_calls: false, store: false, tool_choice: 'auto', tools: aiTreatmentPlanningToolDefinitionsForRound(0, []),
  };
}

/** Normalize the two Gemini-only builders into the transport's checked request envelope. */
function checkedWorkflowProviderRequest(
  value: Record<string, unknown>,
): OpenAiResponsesRequest | null {
  if (!Array.isArray(value.input)
    || value.input.length === 0
    || typeof value.instructions !== 'string'
    || value.instructions.length === 0
    || typeof value.max_output_tokens !== 'number'
    || !Number.isSafeInteger(value.max_output_tokens)
    || value.max_output_tokens < 1
    || typeof value.model !== 'string'
    || value.model.trim().length === 0
    || (value.tool_choice !== 'auto' && value.tool_choice !== 'required')
    || !Array.isArray(value.tools)
    || value.tools.length === 0
    || (value.parallel_tool_calls !== undefined && value.parallel_tool_calls !== false)
    || (value.store !== undefined && value.store !== false)) return null;
  const tools = [] as OpenAiResponsesRequest['tools'];
  for (const candidate of value.tools) {
    if (!isRecord(candidate)
      || typeof candidate.description !== 'string'
      || candidate.description.length === 0
      || typeof candidate.name !== 'string'
      || candidate.name.length === 0
      || !isRecord(candidate.parameters)
      || (candidate.type !== undefined && candidate.type !== 'function')) return null;
    tools.push({
      description: candidate.description,
      name: candidate.name,
      parameters: candidate.parameters,
      // `responsesProtocol.ts` declares every tool `strict: false` and nothing in the transport
      // reads the flag. The procedure-skill builder still emits `strict: true` (a contract drift
      // recorded in the NAV4 PLAN entry); the checked envelope carries the protocol's value.
      strict: false,
      type: 'function',
    });
  }
  return {
    input: value.input,
    instructions: value.instructions,
    max_output_tokens: value.max_output_tokens,
    model: value.model,
    parallel_tool_calls: false,
    store: false,
    tool_choice: value.tool_choice,
    tools,
  };
}
function acceptsTreatment(response: unknown): boolean {
  const args = oneCall(response, 'gimpshop_apply_recipe');
  const recipe = args ? parseAiTreatmentPlanningDto(args).recipe : null;
  const reparsed = recipe ? parseAutomationRecipeJson(JSON.stringify(recipe)).recipe : null;
  return reparsed !== null && reparsed.steps.length === 2
    && reparsed.steps[0]?.type === 'apply-photo-action' && reparsed.steps[0].action === 'denoise'
    && reparsed.steps[1]?.type === 'export' && reparsed.steps[1].export.format === 'png' && reparsed.steps[1].export.fileSuffix === 'ai-treatment';
}
function acceptsProjectIntentPlan(value: unknown): boolean {
  try {
    const parsed = parseProjectIntentPlanV1(value).plan;
    const reparsed = parsed ? parseProjectIntentPlanV1(JSON.parse(serializeProjectIntentPlanV1(parsed))).plan : null;
    const recipe = reparsed?.replayableBatch?.recipe;
    return reparsed !== null && reparsed.project.id === 'synthetic-project' && reparsed.representativeTargetId === 'synthetic-target'
      && reparsed.targets.length === 1 && reparsed.targets[0]?.id === 'synthetic-target' && recipe !== undefined
      && recipe.steps.length === 2 && recipe.steps[0]?.type === 'apply-photo-action' && recipe.steps[0].action === 'denoise'
      && recipe.steps[1]?.type === 'export' && recipe.steps[1].export.format === 'png';
  } catch { return false; }
}

/** Exported for zero-network unit tests and for the canary's pre-key gate. */
export async function validateGeminiWorkflowCanaryFixtures(): Promise<boolean> { return fixturesAreValid(); }

export async function main(
  args = process.argv.slice(2),
  env: { GEMINI_API_KEY?: string; GOOGLE_API_KEY?: string } = process.env,
  write: (line: string) => void = console.log,
  dependencies: GeminiWorkflowCanaryDependencies = productionDependencies,
): Promise<number> {
  const scenarios = scenarioState();
  const cassetteArgs = parseCassetteModeArgs(args);
  if (!cassetteArgs || !exactCli(cassetteArgs.rest)) { write(JSON.stringify(output('invalid-cli-arguments', 0, scenarios))); return 2; }
  if (!await dependencies.validateFixtures()) { write(JSON.stringify(output('invalid-fixture', 0, scenarios))); return 1; }
  const regionFixture = await createFixedRegionSuggestionCanaryFixture();
  if (!regionFixture) { write(JSON.stringify(output('invalid-fixture', 0, scenarios))); return 1; }
  // One corpus for the whole canary: it spans four scenarios across both the
  // generateContent and Interactions transports, and the cassette key already
  // separates them by endpoint path.
  const cassette = await createCassetteTransport({
    mode: cassetteArgs.mode,
    ref: { canaryId: CANARY_ID, scenario: 'workflow' },
  });
  if (cassetteArgs.mode === 'replay' && cassette.cassetteCount === 0) {
    write(JSON.stringify(output('cassette-corpus-empty', 0, scenarios)));
    return 2;
  }
  let apiKey: string;
  if (cassette.apiKeyOverride !== null) { apiKey = cassette.apiKeyOverride; } else {
    try { apiKey = dependencies.resolveApiKey(env); } catch { write(JSON.stringify(output('provider-unavailable', 0, scenarios))); return 1; }
    if (!apiKey) { write(JSON.stringify(output('provider-unavailable', 0, scenarios))); return 1; }
  }

  let dispatches = 0;
  const fetcher: typeof fetch = async (input, init) => {
    if (dispatches >= MAX_PROVIDER_REQUESTS) throw new ProviderRequestCapError();
    dispatches += 1;
    return cassette.transport(input, init);
  };
  const totalDeadline = dependencies.createDeadline({ timeoutMs: TOTAL_DEADLINE_MS });
  const run = async (scenario: GeminiWorkflowCanaryScenario, interaction: boolean, attempt: (responder: GeminiNodeResponder) => boolean | Promise<boolean>): Promise<boolean> => {
    const deadline = dependencies.createDeadline({ timeoutMs: PER_SCENARIO_DEADLINE_MS });
    const combined = combinedAbortSignal(deadline.signal, totalDeadline.signal);
    const responder = interaction
      ? dependencies.createInteractionsResponder({ apiKey, fetcher, signal: combined.signal, thinkingLevel: 'low' })
      : dependencies.createResponder({ apiKey, fetcher, signal: combined.signal, thinkingLevel: 'low' });
    try {
      const accepted = await totalDeadline.race(deadline.race(Promise.resolve(attempt(responder))));
      scenarios[scenario] = accepted ? 'accepted' : 'failed';
      return accepted;
    } finally {
      if (!interaction) dependencies.disposeResponder(responder);
      combined.clear();
      deadline.clear();
    }
  };
  try {
    const treatment = treatmentFixture();
    const projectIntent = projectIntentFixture();
    const skill = await createProcedureSkillCompanionRequestV1('Set the reviewed layer opacity to 72% using the saved procedure.', { operationClasses: ['set-layer-properties'], parameters: [{ ref: 'p1', type: 'basis-points', value: 7200 }], roleCount: 1, targetSetCount: 1, worstCase: { assertions: 1, executions: 1, inspections: 0, mutations: 1 } });
    const skillRequest = skill ? checkedWorkflowProviderRequest(buildProcedureSkillCompanionProviderRequestV1(skill, MODEL)) : null;
    const regionRequest = checkedWorkflowProviderRequest(buildRegionSuggestionCompanionProviderRequestV1({ previewDataUrl: regionFixture.request.preview.dataUrl, query: regionFixture.request.query, model: MODEL }));
    if (!treatment || !projectIntent || !skill || !skillRequest || !regionRequest) throw new Error('Invalid fixed fixture.');
    if (!await run('ai-treatment', false, async (responder) => acceptsTreatment(await responder(treatmentRequest(treatment))))) throw new Error('Rejected proposal.');
    if (!await run('project-intent', false, async (responder) => {
      let compiledPlan: unknown = null;
      await runOpenAiAutomationInstruction({
        imageContexts: [{ detail: 'low', imageUrl: projectIntent.images[0]!.dataUrl, role: 'target', visionGrid: createOpenAiAutomationVisionGrid(1, 1) }],
        instruction: projectIntentPlanningInstruction(projectIntent.goal, projectIntent.targets.length, projectIntentCapabilityIndex()),
        followUpInstruction: projectIntentFollowUpInstruction(projectIntent.goal, projectIntent.targets.length),
        systemInstructions: projectIntentSystemInstruction(), model: MODEL,
        ...createProjectIntentPlannerHarnessOptions({
          context: { project: { id: projectIntent.project.id, version: projectIntent.project.updatedAt }, representativeTargetId: projectIntent.representativeTargetId, targets: projectIntent.targets },
          dependencies: { capabilities: projectIntentCapabilityIndex, compile: compileProjectIntentPlanningDto, describe: projectIntentDescribeToolResult, parse: parseProjectIntentPlanningDto, toolDefinitionsForRound: projectIntentPlanningToolDefinitionsForRound },
          maxOutputTokens: 1024, maxRounds: 2, missingFunctionCallRetryInstruction: projectIntentMissingFunctionCallRetryInstruction(), onCompiledPlan: (plan) => { compiledPlan = plan; },
        }),
        respond: responder,
      });
      return acceptsProjectIntentPlan(compiledPlan);
    })) throw new Error('Rejected proposal.');
    if (!await run('procedure-skill', false, async (responder) => {
      const response = await responder(skillRequest);
      const advice = parseProcedureSkillCompanionProviderResponseV1(response, skill.summary);
      const reparsed = advice ? parseProcedureSkillCompanionResponseV1(JSON.parse(JSON.stringify(advice)), skill.summary) : null;
      return reparsed?.applicability === 'applicable' && reparsed.assignments.length === 1
        && reparsed.assignments[0]?.ref === 'p1' && reparsed.assignments[0].value === 7200;
    })) throw new Error('Rejected proposal.');
    if (!await run('region-suggestions', true, async (responder) => {
      const response = await responder(regionRequest);
      const terminal = parseRegionSuggestionCompanionProviderResponseV1(response);
      if (!terminal) return false;
      const normalized = normalizeRegionSuggestionProviderDto(terminal.outcome);
      try {
        const artifact = await createRegionSuggestionArtifactV1({ createdAt: '2026-08-01T00:00:00.000Z', documentRefId: regionFixture.request.binding.documentRefId, model: MODEL, preview: regionFixture.evidence.preview, projectId: regionFixture.request.binding.projectId, projectUpdatedAt: regionFixture.request.binding.projectUpdatedAt, providerFunctionCall: { id: terminal.callId, idOrigin: 'provider', responseId: terminal.responseId, transport: 'gemini-interactions-v1' }, providerOutcome: normalized.value, queryDigest: regionFixture.evidence.queryDigest, requestId: regionFixture.request.requestId, source: regionFixture.request.binding.source, sourceDimensions: regionFixture.request.binding.sourceDimensions });
        return await verifyRegionSuggestionArtifactV1(JSON.parse(JSON.stringify(artifact))) !== null;
      } catch { return false; }
    })) throw new Error('Rejected proposal.');
    await cassette.flush();
    write(JSON.stringify(output('accepted', dispatches, scenarios)));
    return 0;
  } catch (error) {
    const classification = scenarios['ai-treatment'] === 'failed' || scenarios['project-intent'] === 'failed' || scenarios['procedure-skill'] === 'failed' || scenarios['region-suggestions'] === 'failed' ? 'proposal-rejected' : failure(error);
    write(JSON.stringify(output(classification, dispatches, scenarios)));
    return 1;
  } finally { totalDeadline.clear(); }
}

export function isDirectGeminiWorkflowCanaryEntry(entryPath: string | undefined = process.argv[1], moduleUrl: string = import.meta.url): boolean {
  return Boolean(entryPath) && (resolve(entryPath!) === fileURLToPath(moduleUrl) || /(?:^|[\\/])vite-node(?:\.m?js)?$/u.test(entryPath!));
}
if (isDirectGeminiWorkflowCanaryEntry()) void main().then((code) => { process.exitCode = code; });
