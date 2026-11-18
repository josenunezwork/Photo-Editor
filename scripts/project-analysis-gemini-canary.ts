/**
 * A deliberately tiny, key-gated Gemini transport canary for Adaptive Project
 * Analysis. It sends fixed synthetic raster bytes only; it never reads a
 * Library project, source image, filename, path, or local identity.
 */
import { GEMINI_AUTOMATION_DEFAULT_MODEL } from '@/lib/automation/provider/providerDefaults';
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
  projectIntentSystemInstruction,
} from '@/lib/automation/project/projectIntentDisclosure';
import { projectIntentPlanningToolDefinitionsForRound } from '@/lib/automation/recipe/toolCatalog';
import {
  extractProjectVisualAnalysisTerminalResponse,
  projectVisualAnalysisInstruction,
  projectVisualAnalysisSystemInstruction,
  projectVisualAnalysisToolDefinition,
} from '@/lib/automation/project/projectVisualAnalysisPlanning';
import {
  PROJECT_VISUAL_ANALYSIS_BUNDLE_KIND,
  PROJECT_VISUAL_ANALYSIS_BUNDLE_VERSION,
  createProjectVisualAnalysisBundle,
  type ProjectVisualAnalysisBundle,
} from '@/lib/automation/project/projectVisualAnalysis';
import {
  disposeGeminiNodeResponder,
  geminiNodeResponder,
  resolveGeminiApiKey,
  type GeminiNodeResponder,
} from '@/lib/automation/provider/geminiNodeTransport';
import type { OpenAiResponsesRequest } from '@/lib/automation/provider/responsesProtocol';
import {
  ProviderDeadlineError,
  createProviderDeadline,
} from './provider-deadline';

const MODEL = GEMINI_AUTOMATION_DEFAULT_MODEL;
const MAX_PROVIDER_REQUESTS = 2;
const DEADLINE_MS = 45_000;
const EXACT_FLAGS = new Set([
  '--live',
  '--allow-remote-content',
  '--max-provider-requests=2',
  '--scenario=project-analysis-synthetic',
]);
// A fixed 1×1 PNG. The different labels are only local constants; provider
// inputs intentionally contain no labels or identity-bearing metadata.
const SYNTHETIC_RASTER =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL5WQAAAABJRU5ErkJggg==';
const SHEET_TOKEN = 'S1-A1';
const textEncoder = new TextEncoder();

export type ProjectAnalysisGeminiCanaryClassification =
  | 'overview-sufficient'
  | 'details-planned'
  | 'invalid-cli-arguments'
  | 'invalid-provider-result'
  | 'provider-call-cap-exceeded'
  | 'provider-error'
  | 'provider-timeout'
  | 'provider-unavailable';

export type ProjectAnalysisGeminiCanaryOutput = Readonly<{
  classification: ProjectAnalysisGeminiCanaryClassification;
  dispatches: number;
  imageCount: number;
  imageBytes: number;
  model: typeof MODEL;
  provider: 'gemini';
  scenario: 'project-analysis-synthetic';
  status: 'accepted' | 'failed';
}>;

export interface ProjectAnalysisGeminiCanaryDependencies {
  readonly createDeadline: typeof createProviderDeadline;
  readonly createResponder: typeof geminiNodeResponder;
  readonly disposeResponder: typeof disposeGeminiNodeResponder;
  readonly resolveApiKey: typeof resolveGeminiApiKey;
}

const productionDependencies: ProjectAnalysisGeminiCanaryDependencies = {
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
  return (
    args.length === EXACT_FLAGS.size &&
    new Set(args).size === EXACT_FLAGS.size &&
    args.every((arg) => EXACT_FLAGS.has(arg))
  );
}

function byteLength(value: string): number {
  return textEncoder.encode(value).byteLength;
}

/** A valid portable bundle is constructed before credentials are resolved. */
export function createSyntheticProjectVisualAnalysisBundle(
  details: readonly string[] = [],
): ProjectVisualAnalysisBundle {
  return createProjectVisualAnalysisBundle({
    details: details.map((token) => ({
      imageDataUrl: SYNTHETIC_RASTER,
      token,
    })),
    kind: PROJECT_VISUAL_ANALYSIS_BUNDLE_KIND,
    sheets: [{ imageDataUrl: SYNTHETIC_RASTER, tokens: [SHEET_TOKEN] }],
    version: PROJECT_VISUAL_ANALYSIS_BUNDLE_VERSION,
  });
}

function imageContent(
  bundle: ProjectVisualAnalysisBundle,
): OpenAiResponsesRequest['input'][number] {
  return {
    content: [
      {
        image_url: bundle.sheets[0]!.imageDataUrl,
        type: 'input_image' as const,
      },
      ...bundle.details.map((detail) => ({
        image_url: detail.imageDataUrl,
        type: 'input_image' as const,
      })),
      {
        text: 'Synthetic visual analysis material only.',
        type: 'input_text' as const,
      },
    ],
    role: 'user' as const,
  };
}

export function createOverviewRequest(
  bundle = createSyntheticProjectVisualAnalysisBundle(),
): OpenAiResponsesRequest {
  return {
    input: [imageContent(bundle)],
    instructions:
      projectVisualAnalysisSystemInstruction() +
      '\n' +
      projectVisualAnalysisInstruction({
        goal: 'Assess this synthetic visual overview for planning transport only.',
        visibleSampleCount: 1,
        visibleSamples: [SHEET_TOKEN],
      }),
    max_output_tokens: 512,
    model: MODEL,
    parallel_tool_calls: false,
    store: false,
    tool_choice: 'required',
    tools: [
      {
        strict: false,
        ...projectVisualAnalysisToolDefinition(new Set([SHEET_TOKEN])),
      },
    ],
  };
}

export function createReviewedDetailsRequest(
  bundle: ProjectVisualAnalysisBundle,
): OpenAiResponsesRequest {
  return {
    input: [imageContent(bundle)],
    instructions:
      projectIntentSystemInstruction() +
      '\n' +
      projectIntentPlanningInstruction(
        'Create a planning-only proposal for this synthetic visual-analysis transport check. Do not execute.',
        1,
        projectIntentCapabilityIndex(),
      ),
    max_output_tokens: 1024,
    model: MODEL,
    parallel_tool_calls: false,
    store: false,
    tool_choice: 'required',
    tools: projectIntentPlanningToolDefinitionsForRound(1, []),
  };
}

function terminalSubmitDto(response: unknown): unknown | null {
  if (
    response === null ||
    typeof response !== 'object' ||
    Array.isArray(response)
  )
    return null;
  const value = response as Record<string, unknown>;
  if (
    value.output_text !== '' ||
    !Array.isArray(value.output) ||
    value.output.length !== 1
  )
    return null;
  const call = value.output[0];
  if (call === null || typeof call !== 'object' || Array.isArray(call))
    return null;
  const record = call as Record<string, unknown>;
  if (
    record.type !== 'function_call' ||
    record.name !== 'gimpshop_submit_project_intent'
  )
    return null;
  const argumentsValue = record.arguments;
  if (
    typeof argumentsValue !== 'string' ||
    argumentsValue.length === 0 ||
    argumentsValue.length > 96 * 1024
  )
    return null;
  try {
    return JSON.parse(argumentsValue) as unknown;
  } catch {
    return null;
  }
}

function detailsPlanIsValid(response: unknown): boolean {
  const dto = terminalSubmitDto(response);
  const parsed = dto === null ? null : parseProjectIntentPlanningDto(dto).dto;
  const compiled =
    parsed === null
      ? null
      : compileProjectIntentPlanningDto(parsed, {
          project: { id: 'synthetic', version: 1 },
          representativeTargetId: 'synthetic-target',
          targets: [{ id: 'synthetic-target', version: 1 }],
        }).plan;
  if (!compiled) return false;
  try {
    return (
      parseProjectIntentPlanV1(
        JSON.parse(serializeProjectIntentPlanV1(compiled)),
      ).plan !== null
    );
  } catch {
    return false;
  }
}

function output(
  classification: ProjectAnalysisGeminiCanaryClassification,
  dispatches: number,
  imageCount: number,
): ProjectAnalysisGeminiCanaryOutput {
  return {
    classification,
    dispatches: Math.max(0, Math.min(MAX_PROVIDER_REQUESTS, dispatches)),
    imageBytes: imageCount * byteLength(SYNTHETIC_RASTER),
    imageCount,
    model: MODEL,
    provider: 'gemini',
    scenario: 'project-analysis-synthetic',
    status:
      classification === 'overview-sufficient' ||
      classification === 'details-planned'
        ? 'accepted'
        : 'failed',
  };
}

function failureClassification(
  error: unknown,
): ProjectAnalysisGeminiCanaryClassification {
  if (error instanceof ProviderRequestCapError)
    return 'provider-call-cap-exceeded';
  if (
    error instanceof ProviderDeadlineError ||
    (error instanceof DOMException && error.name === 'AbortError')
  )
    return 'provider-timeout';
  return 'provider-error';
}

/**
 * There are never more than two provider dispatches. A valid detail request
 * disposes its first responder before a completely new, stateless planning
 * responder is created. Provider output is only parsed locally and never
 * included in the JSON result.
 */
export async function main(
  args = process.argv.slice(2),
  env: { GEMINI_API_KEY?: string; GOOGLE_API_KEY?: string } = process.env,
  write: (line: string) => void = console.log,
  dependencies: ProjectAnalysisGeminiCanaryDependencies = productionDependencies,
): Promise<number> {
  if (!exactCli(args)) {
    write(JSON.stringify(output('invalid-cli-arguments', 0, 0)));
    return 2;
  }
  let apiKey: string;
  try {
    apiKey = dependencies.resolveApiKey(env);
  } catch {
    write(JSON.stringify(output('provider-unavailable', 0, 0)));
    return 1;
  }
  if (!apiKey) {
    write(JSON.stringify(output('provider-unavailable', 0, 0)));
    return 1;
  }

  const deadline = dependencies.createDeadline({ timeoutMs: DEADLINE_MS });
  let dispatches = 0;
  let responder: GeminiNodeResponder | null = null;
  let imageCount = 0;
  const createResponder = (): GeminiNodeResponder =>
    dependencies.createResponder({
      apiKey,
      fetcher: async (input, init) => {
        if (dispatches >= MAX_PROVIDER_REQUESTS)
          throw new ProviderRequestCapError();
        dispatches += 1;
        return fetch(input, init);
      },
      signal: deadline.signal,
      thinkingLevel: 'low',
    });
  try {
    const overviewBundle = createSyntheticProjectVisualAnalysisBundle();
    imageCount = 1;
    responder = createResponder();
    const overview = await deadline.race(
      responder(createOverviewRequest(overviewBundle)),
    );
    const result = extractProjectVisualAnalysisTerminalResponse(
      overview,
      new Set([SHEET_TOKEN]),
    );
    dependencies.disposeResponder(responder);
    responder = null;
    if (result.outcome === 'overview-sufficient') {
      write(
        JSON.stringify(output('overview-sufficient', dispatches, imageCount)),
      );
      return 0;
    }
    const detailsBundle = createSyntheticProjectVisualAnalysisBundle(
      result.detailTokens,
    );
    imageCount = 1 + detailsBundle.details.length;
    responder = createResponder();
    const plan = await deadline.race(
      responder(createReviewedDetailsRequest(detailsBundle)),
    );
    const classification: ProjectAnalysisGeminiCanaryClassification =
      detailsPlanIsValid(plan) ? 'details-planned' : 'invalid-provider-result';
    write(JSON.stringify(output(classification, dispatches, imageCount)));
    return classification === 'details-planned' ? 0 : 1;
  } catch (error) {
    write(
      JSON.stringify(
        output(failureClassification(error), dispatches, imageCount),
      ),
    );
    return 1;
  } finally {
    if (responder) dependencies.disposeResponder(responder);
    deadline.clear();
  }
}
