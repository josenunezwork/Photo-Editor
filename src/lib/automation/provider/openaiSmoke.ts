import { OPENAI_AUTOMATION_DEFAULT_MODEL } from './providerDefaults';
import {
  OpenAiAutomationIncompleteRunError,
  openAiAutomationRunResultText,
  openAiAutomationMutationProofs,
  runOpenAiAutomationInstruction,
  type OpenAiAutomationImageContext,
  type OpenAiAutomationMutationProof,
  type OpenAiResponsesRequest,
  type OpenAiAutomationRunResult,
} from './responsesProtocol';
import { openAiAutomationErrorLines } from '@/lib/automation/recipe/reports';
import { AUTOMATION_PHOTO_ACTIONS, type AutomationPhotoActionId } from '@/lib/automation/recipe/recipeTypes';
import type { AutomationOpenImageDataUrlPayload } from '@/lib/automation/recipe/commands';
import { APP_SHORT_NAME } from '@/lib/brand';

export type OpenAiAutomationSmokeMode = 'live' | 'mock';

export const OPENAI_AUTOMATION_MOCK_SOURCE_IMAGE_NAME = 'openai-mock-source.png';
export const OPENAI_AUTOMATION_MOCK_SOURCE_IMAGE_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAG0lEQVR42mP47+Dw36Hh/38Gh/8L/v9/4PAfAF6tCzmOBOTtAAAAAElFTkSuQmCC';

const MOCK_ACTION_MATCHERS: Array<{ action: AutomationPhotoActionId; patterns: RegExp[] }> = [
  { action: 'content-aware-fill', patterns: [/\bcontent[- ]aware\b/, /\binpaint\b/, /\bremove object\b/, /\bfill (the )?gap\b/] },
  { action: 'adaptive-equalize', patterns: [/\badaptive equalize\b/, /\bclahe\b/, /\blocal contrast\b/] },
  { action: 'anisotropic-smooth', patterns: [/\banisotropic\b/, /\bedge[- ]preserving smooth\b/] },
  { action: 'canny-edges', patterns: [/\bcanny\b/, /\bedge detect\b/, /\bedges?\b/, /\boutline\b/] },
  { action: 'crosshatch', patterns: [/\bcrosshatch\b/, /\bcross hatch\b/] },
  { action: 'dehaze', patterns: [/\bdehaze\b/, /\bhaze\b/, /\bfog\b/, /\bmist\b/] },
  { action: 'dither', patterns: [/\bdither\b/, /\bdithering\b/] },
  { action: 'extract-palette', patterns: [/\bextract palette\b/, /\bcolor palette\b/, /\bpalette\b/] },
  { action: 'halftone', patterns: [/\bhalftone\b/, /\bprint dots\b/, /\bcomic dots\b/] },
  { action: 'ink-sketch', patterns: [/\bink sketch\b/, /\bline art\b/, /\bsketch\b/] },
  { action: 'low-poly', patterns: [/\blow poly\b/, /\blow-poly\b/, /\bpolygon\b/] },
  { action: 'match-color-to-below', patterns: [/\bmatch color\b/, /\bmatch colours?\b/, /\bcolor match\b/] },
  { action: 'median-denoise', patterns: [/\bmedian denoise\b/, /\bspeckles?\b/] },
  { action: 'normal-map', patterns: [/\bnormal map\b/, /\bbump map\b/, /\brelief map\b/] },
  { action: 'oil-paint', patterns: [/\boil paint\b/, /\boil-paint\b/, /\bpainterly\b/, /\bpainting\b/] },
  { action: 'pixel-art', patterns: [/\bpixel art\b/, /\bpixelated\b/, /\b8[- ]bit\b/, /\bsprite\b/] },
  { action: 'pixel-sort', patterns: [/\bpixel sort\b/, /\bpixel-sort\b/, /\bglitch\b/] },
  { action: 'quantize-colors', patterns: [/\bquantize\b/, /\bquantise\b/, /\breduce colors\b/, /\breduce colours\b/, /\blimited palette\b/] },
  { action: 'retinex', patterns: [/\bretinex\b/, /\bshadow detail\b/, /\bdynamic range\b/] },
  { action: 'stipple', patterns: [/\bstipple\b/, /\bstippling\b/] },
  { action: 'surface-blur', patterns: [/\bsurface blur\b/, /\bskin smoothing\b/, /\bsmooth skin\b/] },
  { action: 'superpixel-mosaic', patterns: [/\bsuperpixel\b/, /\bmosaic\b/] },
  { action: 'total-variation-denoise', patterns: [/\btotal variation\b/, /\btv denoise\b/] },
  { action: 'equalize', patterns: [/\bequalize\b/, /\bequalise\b/, /\bhistogram\b/] },
  { action: 'denoise', patterns: [/\bdenoise\b/, /\bnoise\b/, /\bgrain\b/, /\bclean up\b/, /\bcleanup\b/] },
];

export interface OpenAiAutomationSmokeOptions {
  expectedAction?: AutomationPhotoActionId;
  imageContext?: OpenAiAutomationImageContext | null;
  instruction?: string;
  maxRounds?: number;
  mode?: OpenAiAutomationSmokeMode;
  model?: string;
  /** Required for live CLI execution; browser callers must only use mock mode. */
  responder?: (request: OpenAiResponsesRequest) => Promise<unknown>;
  sourceImageName?: string;
}

export interface OpenAiAutomationSmokeReport {
  agentCommandJsons: string[];
  appliedMutationCount: number;
  errors: string[];
  expectedAction: AutomationPhotoActionId;
  imageEditCommandCount: number;
  imageContextIncluded: boolean;
  imageContextLabel: string;
  instruction: string;
  mode: OpenAiAutomationSmokeMode;
  model: string;
  mutationProofs: OpenAiAutomationMutationProof[];
  ok: boolean;
  resultText: string;
  responseIds: string[];
  rounds: number;
  sourceImageName: string;
  toolCallCount: number;
}

export function openAiAutomationSmokeInstruction(action: AutomationPhotoActionId): string {
  return 'Use the ' + APP_SHORT_NAME + ' function tools to edit the active image. Use gimpshop_invoke_tool with tool '
    + '"gimpshop.apply_photo_action" and arguments {"action":"' + action + '"}, then return a short confirmation after the tool output.';
}

export function openAiAutomationMockSourceImagePayload(): AutomationOpenImageDataUrlPayload {
  return {
    dataUrl: OPENAI_AUTOMATION_MOCK_SOURCE_IMAGE_DATA_URL,
    mode: 'open',
    name: OPENAI_AUTOMATION_MOCK_SOURCE_IMAGE_NAME,
  };
}

export function openAiAutomationMockActionForInstruction(
  instruction: string,
  fallback: AutomationPhotoActionId = 'denoise',
): AutomationPhotoActionId {
  const normalized = instruction.toLowerCase();
  const matched = MOCK_ACTION_MATCHERS.find((matcher) => (
    matcher.patterns.some((pattern) => pattern.test(normalized))
  ));

  return matched?.action ?? fallback;
}

function smokeStatus(action: AutomationPhotoActionId): Record<string, unknown> {
  return {
    activeLayer: { name: 'OpenAI harness smoke layer', type: 'raster' },
    canRunRecipes: true,
    document: {
      height: 128,
      name: 'OpenAI harness smoke',
      width: 128,
    },
    hasDocument: true,
    recommendedAction: action,
  };
}

export function mockOpenAiAutomationSmokeFetcher(action: AutomationPhotoActionId): typeof fetch {
  let requestCount = 0;

  return async () => {
    requestCount += 1;

    if (requestCount === 1) {
      return new Response(JSON.stringify({
        id: 'resp_mock_openai_smoke_1',
        output: [
          {
            arguments: JSON.stringify({
              arguments: { action },
              tool: 'gimpshop.apply_photo_action',
            }),
            call_id: 'call_mock_photo_action',
            name: 'gimpshop_invoke_tool',
            type: 'function_call',
          },
        ],
      }));
    }

    return new Response(JSON.stringify({
      id: 'resp_mock_openai_smoke_2',
      output: [],
      output_text: 'Applied ' + action + ' through the ' + APP_SHORT_NAME + ' automation harness.',
    }));
  };
}

export function mockOpenAiAutomationEditFetcher(instruction: string): typeof fetch {
  return mockOpenAiAutomationSmokeFetcher(openAiAutomationMockActionForInstruction(instruction));
}

export function mockOpenAiAutomationResponder(fetcher: typeof fetch): (request: OpenAiResponsesRequest) => Promise<unknown> {
  return async () => (await fetcher('mock://gimpshop-openai', { method: 'POST' })).json() as Promise<unknown>;
}

function commandMatchesExpectedAction(commandJson: string, action: AutomationPhotoActionId): boolean {
  return commandJson.includes('"apply-photo-action"') && commandJson.includes('"' + action + '"');
}

function smokeErrors(result: OpenAiAutomationRunResult, action: AutomationPhotoActionId): string[] {
  const commandJsons = result.executions.map((execution) => execution.agentCommandJson);
  const imageEditCommandCount = commandJsons.filter((commandJson) => commandMatchesExpectedAction(commandJson, action)).length;
  const proofs = openAiAutomationMutationProofs(result);
  const expectedCommandValidated = result.executions.some((execution, index) => (
    commandMatchesExpectedAction(execution.agentCommandJson, action)
    && proofs[index]?.validationOk === true
  ));
  const errors: string[] = [];

  if (result.toolCallCount === 0) {
    errors.push('OpenAI smoke expected at least one automation tool call.');
  }

  if (imageEditCommandCount === 0) {
    errors.push('OpenAI smoke expected an apply-photo-action command for ' + action + '.');
  }

  if (!expectedCommandValidated) {
    errors.push('OpenAI smoke expected a validated apply-photo-action command for ' + action + '.');
  }

  return errors;
}

function failedSmokeReport(options: {
  errors: string[];
  expectedAction: AutomationPhotoActionId;
  imageContext: OpenAiAutomationImageContext | null;
  instruction: string;
  mode: OpenAiAutomationSmokeMode;
  model: string;
  sourceImageName: string;
}): OpenAiAutomationSmokeReport {
  return {
    agentCommandJsons: [],
    appliedMutationCount: 0,
    errors: options.errors,
    expectedAction: options.expectedAction,
    imageEditCommandCount: 0,
    imageContextIncluded: false,
    imageContextLabel: options.imageContext?.label ?? '',
    instruction: options.instruction,
    mode: options.mode,
    model: options.model,
    mutationProofs: [],
    ok: false,
    resultText: '',
    responseIds: [],
    rounds: 0,
    sourceImageName: options.sourceImageName,
    toolCallCount: 0,
  };
}

function reportFromRunResult(options: {
  errors: string[];
  expectedAction: AutomationPhotoActionId;
  imageContext: OpenAiAutomationImageContext | null;
  instruction: string;
  mode: OpenAiAutomationSmokeMode;
  result: OpenAiAutomationRunResult;
  sourceImageName: string;
}): OpenAiAutomationSmokeReport {
  const agentCommandJsons = options.result.executions.map((execution) => execution.agentCommandJson);
  const imageEditCommandCount = agentCommandJsons.filter((commandJson) => commandMatchesExpectedAction(commandJson, options.expectedAction)).length;
  // Node smoke only plans browser-ready commands. It has no editor runtime,
  // so it must never report an applied document mutation.
  const mutationProofs = openAiAutomationMutationProofs(options.result).map((proof) => ({
    ...proof,
    applied: false,
    appliedOutcomeCount: 0,
    mutationVerified: null,
    outcomeCount: 0,
    ranStepCount: 0,
  }));
  const appliedMutationCount = 0;

  return {
    agentCommandJsons,
    appliedMutationCount,
    errors: options.errors,
    expectedAction: options.expectedAction,
    imageEditCommandCount,
    imageContextIncluded: options.result.imageContextIncluded,
    imageContextLabel: options.imageContext?.label ?? '',
    instruction: options.instruction,
    mode: options.mode,
    model: options.result.model,
    mutationProofs,
    ok: options.errors.length === 0,
    resultText: openAiAutomationRunResultText(options.result),
    responseIds: options.result.responseIds,
    rounds: options.result.rounds,
    sourceImageName: options.sourceImageName,
    toolCallCount: options.result.toolCallCount,
  };
}

export function isAutomationPhotoActionId(value: string): value is AutomationPhotoActionId {
  return AUTOMATION_PHOTO_ACTIONS.some((action) => action.id === value);
}

export async function runOpenAiAutomationSmoke(options: OpenAiAutomationSmokeOptions = {}): Promise<OpenAiAutomationSmokeReport> {
  const expectedAction = options.expectedAction ?? 'denoise';
  const mode = options.mode ?? 'mock';
  const instruction = options.instruction?.trim() || openAiAutomationSmokeInstruction(expectedAction);
  const model = options.model?.trim() || OPENAI_AUTOMATION_DEFAULT_MODEL;
  const sourceImageName = options.sourceImageName?.trim() ?? '';
  const errors: string[] = [];

  if (mode === 'live' && !options.responder) {
    return failedSmokeReport({
      errors: ['A Node-side responder is required for --live smoke mode.'],
      expectedAction,
      instruction,
      imageContext: options.imageContext ?? null,
      mode,
      model,
      sourceImageName,
    });
  }

  try {
    const runResult = await runOpenAiAutomationInstruction({
      executeToolCall: async (toolCall) => ({
        agentCommand: toolCall.agentCommand,
        ok: toolCall.validation.ok,
        planned: true,
        status: smokeStatus(expectedAction),
        validation: toolCall.validation,
      }),
      imageContext: options.imageContext ?? null,
      instruction,
      maxRounds: options.maxRounds ?? 4,
      model,
      respond: options.responder ?? mockOpenAiAutomationResponder(mockOpenAiAutomationSmokeFetcher(expectedAction)),
      status: smokeStatus(expectedAction),
    });

    errors.push(...smokeErrors(runResult, expectedAction));

    return reportFromRunResult({
      errors,
      expectedAction,
      imageContext: options.imageContext ?? null,
      instruction,
      mode,
      result: runResult,
      sourceImageName,
    });
  } catch (error) {
    if (error instanceof OpenAiAutomationIncompleteRunError) {
      return reportFromRunResult({
        errors: openAiAutomationErrorLines(error, 'OpenAI smoke failed.'),
        expectedAction,
        imageContext: options.imageContext ?? null,
        instruction,
        mode,
        result: error.result,
        sourceImageName,
      });
    }

    return failedSmokeReport({
      errors: openAiAutomationErrorLines(error, 'OpenAI smoke failed.'),
      expectedAction,
      imageContext: options.imageContext ?? null,
      instruction,
      mode,
      model,
      sourceImageName,
    });
  }
}
