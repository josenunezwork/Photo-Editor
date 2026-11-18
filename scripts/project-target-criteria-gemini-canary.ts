/**
 * A fixed, text-only Gemini canary for Project Mission metadata criteria.
 * It intentionally has no project, document, title, path, or image inputs.
 */
import { GEMINI_AUTOMATION_DEFAULT_MODEL } from '@/lib/automation/provider/providerDefaults';
import {
  PROJECT_TARGET_CRITERIA_PLANNING_TOOL_DEFINITION,
  compileProjectTargetCriteriaPlanningDto,
  projectTargetCriteriaPlanningInstruction,
  type ProjectTargetCriteriaPlanningResult,
} from '@/lib/automation/project/projectTargetCriteriaPlanningContract';
import {
  disposeGeminiNodeResponder,
  geminiNodeResponder,
  resolveGeminiApiKey,
  type GeminiNodeResponder,
} from '@/lib/automation/provider/geminiNodeTransport';
import type { OpenAiResponsesRequest } from '@/lib/automation/provider/responsesProtocol';
import { parseProjectTargetCriteriaProviderSubmit } from './local-ai-companion-plugin';
import { ProviderDeadlineError, createProviderDeadline } from './provider-deadline';

// Use only the metadata vocabulary admitted by the local compiler. This keeps
// the canary in the metadata branch rather than accidentally requesting a
// visual-content review because of conversational filler such as “select”.
const FIXED_CRITERIA_TEXT = 'Landscape photos rating at least 4 stars added newest maximum 12.';
const MODEL = GEMINI_AUTOMATION_DEFAULT_MODEL;
const MAX_PROVIDER_REQUESTS = 2;
const EXACT_FLAGS = new Set([
  '--live',
  '--allow-remote-content',
  '--max-provider-requests=2',
  '--scenario=metadata-landscape',
]);

export type ProjectTargetCriteriaGeminiCanaryOutcome =
  | 'accepted-metadata-landscape'
  | 'invalid-cli-arguments'
  | 'invalid-provider-result'
  | 'provider-call-cap-exceeded'
  | 'provider-error'
  | 'provider-timeout'
  | 'provider-unavailable';

export type ProjectTargetCriteriaGeminiCanaryRoundResult =
  | 'invalid-envelope'
  | 'invalid-dto'
  | 'criteria-expected'
  | 'criteria-valid-unexpected'
  | 'requires-visual-review'
  | 'unsupported-criteria';

export type ProjectTargetCriteriaGeminiCanaryOutput = Readonly<{
  outcome: ProjectTargetCriteriaGeminiCanaryOutcome;
  providerDispatches: number;
  roundResults: readonly ProjectTargetCriteriaGeminiCanaryRoundResult[];
  status: 'accepted' | 'failed';
}>;

export interface ProjectTargetCriteriaGeminiCanaryDependencies {
  readonly createDeadline: typeof createProviderDeadline;
  readonly createResponder: typeof geminiNodeResponder;
  readonly disposeResponder: typeof disposeGeminiNodeResponder;
  readonly resolveApiKey: typeof resolveGeminiApiKey;
}

const productionDependencies: ProjectTargetCriteriaGeminiCanaryDependencies = {
  createDeadline: createProviderDeadline,
  createResponder: geminiNodeResponder,
  disposeResponder: disposeGeminiNodeResponder,
  resolveApiKey: resolveGeminiApiKey,
};

class ProviderRequestCapError extends Error {
  constructor() {
    super('Provider request cap exceeded.');
    this.name = 'ProviderRequestCapError';
  }
}

function exactCli(args: readonly string[]): boolean {
  return args.length === EXACT_FLAGS.size
    && new Set(args).size === EXACT_FLAGS.size
    && args.every((arg) => EXACT_FLAGS.has(arg));
}

function fixedOutput(
  outcome: ProjectTargetCriteriaGeminiCanaryOutcome,
  providerDispatches: number,
  roundResults: readonly ProjectTargetCriteriaGeminiCanaryRoundResult[],
): ProjectTargetCriteriaGeminiCanaryOutput {
  return {
    outcome,
    providerDispatches: Math.max(0, Math.min(MAX_PROVIDER_REQUESTS, providerDispatches)),
    roundResults: roundResults.slice(0, MAX_PROVIDER_REQUESTS),
    status: outcome === 'accepted-metadata-landscape' ? 'accepted' : 'failed',
  };
}

function roundResultFor(
  response: unknown,
  dto: unknown | null,
  compiled: ProjectTargetCriteriaPlanningResult | null,
): ProjectTargetCriteriaGeminiCanaryRoundResult {
  if (!hasOneTerminalSubmitEnvelope(response)) return 'invalid-envelope';
  if (dto === null || compiled === null) return 'invalid-dto';
  if (compiled.kind === 'requires-visual-review') return 'requires-visual-review';
  if (compiled.kind === 'unsupported-criteria') return 'unsupported-criteria';
  return isExpectedLandscapeResult(compiled) ? 'criteria-expected' : 'criteria-valid-unexpected';
}

/** This does not inspect provider arguments; the shared parser owns that boundary. */
function hasOneTerminalSubmitEnvelope(value: unknown): boolean {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (record.output_text !== '' || !Array.isArray(record.output) || record.output.length !== 1) return false;
  const call = record.output[0];
  return call !== null && typeof call === 'object' && !Array.isArray(call)
    && (call as Record<string, unknown>).type === 'function_call'
    && (call as Record<string, unknown>).name === 'gimpshop_submit_project_target_criteria';
}

function isExpectedLandscapeResult(result: ProjectTargetCriteriaPlanningResult | null): boolean {
  if (!result || result.kind !== 'criteria') return false;
  const criteria = result.criteria;
  if (criteria.match !== 'all' || criteria.order !== 'added-newest' || criteria.take !== 12 || criteria.predicates.length !== 2) return false;
  return criteria.predicates.some((predicate) => predicate.field === 'orientation' && predicate.operator === 'eq' && predicate.value === 'landscape')
    && criteria.predicates.some((predicate) => predicate.field === 'rating' && predicate.operator === 'gte' && predicate.value === 4);
}

export function createProjectTargetCriteriaGeminiCanaryRequest(instructions: string): OpenAiResponsesRequest {
  return {
    input: [{ content: [{ text: FIXED_CRITERIA_TEXT, type: 'input_text' }], role: 'user' }],
    instructions,
    max_output_tokens: 1024,
    model: MODEL,
    parallel_tool_calls: false,
    store: false,
    tool_choice: 'required',
    tools: [{ type: 'function', strict: false, ...PROJECT_TARGET_CRITERIA_PLANNING_TOOL_DEFINITION }],
  };
}

function failureOutcome(error: unknown): ProjectTargetCriteriaGeminiCanaryOutcome {
  if (error instanceof ProviderRequestCapError) return 'provider-call-cap-exceeded';
  if (error instanceof ProviderDeadlineError || (error instanceof DOMException && error.name === 'AbortError')) return 'provider-timeout';
  return 'provider-error';
}

/**
 * Invalid CLI input exits before credential lookup. A second provider request
 * is admitted only after exactly one terminal function-call envelope that
 * fails the local closed-contract compiler; prose and malformed envelopes end
 * immediately.
 */
export async function main(
  args = process.argv.slice(2),
  env: { GEMINI_API_KEY?: string; GOOGLE_API_KEY?: string } = process.env,
  write: (line: string) => void = console.log,
  dependencies: ProjectTargetCriteriaGeminiCanaryDependencies = productionDependencies,
): Promise<number> {
  if (!exactCli(args)) {
    write(JSON.stringify(fixedOutput('invalid-cli-arguments', 0, [])));
    return 2;
  }
  let apiKey: string;
  try { apiKey = dependencies.resolveApiKey(env); } catch {
    write(JSON.stringify(fixedOutput('provider-unavailable', 0, [])));
    return 1;
  }
  if (!apiKey) {
    write(JSON.stringify(fixedOutput('provider-unavailable', 0, [])));
    return 1;
  }

  const deadline = dependencies.createDeadline();
  let providerDispatches = 0;
  const roundResults: ProjectTargetCriteriaGeminiCanaryRoundResult[] = [];
  let responder: GeminiNodeResponder | undefined;
  try {
    responder = dependencies.createResponder({
      apiKey,
      fetcher: async (input, init) => {
        if (providerDispatches >= MAX_PROVIDER_REQUESTS) throw new ProviderRequestCapError();
        providerDispatches += 1;
        return fetch(input, init);
      },
      signal: deadline.signal,
      thinkingLevel: 'low',
    });
    const submit = async (instructions: string): Promise<{ compiled: ProjectTargetCriteriaPlanningResult | null; correctable: boolean }> => {
      const response = await deadline.race(responder!(createProjectTargetCriteriaGeminiCanaryRequest(instructions)));
      const dto = parseProjectTargetCriteriaProviderSubmit(response);
      const compiled = compileProjectTargetCriteriaPlanningDto({ criteriaText: FIXED_CRITERIA_TEXT }, dto).result;
      roundResults.push(roundResultFor(response, dto, compiled));
      return { compiled, correctable: hasOneTerminalSubmitEnvelope(response) };
    };
    let result = await submit(projectTargetCriteriaPlanningInstruction('initial'));
    if (result.compiled === null && result.correctable) {
      result = await submit(projectTargetCriteriaPlanningInstruction('correction'));
    }
    const outcome: ProjectTargetCriteriaGeminiCanaryOutcome = isExpectedLandscapeResult(result.compiled)
      ? 'accepted-metadata-landscape'
      : 'invalid-provider-result';
    write(JSON.stringify(fixedOutput(outcome, providerDispatches, roundResults)));
    return outcome === 'accepted-metadata-landscape' ? 0 : 1;
  } catch (error) {
    write(JSON.stringify(fixedOutput(failureOutcome(error), providerDispatches, roundResults)));
    return 1;
  } finally {
    if (responder) dependencies.disposeResponder(responder);
    deadline.clear();
  }
}
