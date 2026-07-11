import {
  OPENAI_AUTOMATION_DEFAULT_MODEL,
  OpenAiAutomationIncompleteRunError,
  openAiAutomationMutationProofs,
  openAiAutomationRunResultText,
  runOpenAiAutomationInstruction,
  type OpenAiAutomationImageContext,
  type OpenAiAutomationMutationProof,
  type OpenAiAutomationRunResult,
} from './openaiHarness';
import { openAiAutomationErrorLines } from './reports';

export interface OpenAiAutomationEditPlanOptions {
  apiKey?: string;
  fetcher?: typeof fetch;
  imageContext?: OpenAiAutomationImageContext | null;
  instruction: string;
  maxRounds?: number;
  model?: string;
  sourceImageName?: string;
  status?: unknown;
}

export interface OpenAiAutomationEditPlanReport {
  agentCommandJsons: string[];
  appliedMutationCount: number;
  errors: string[];
  imageContextIncluded: boolean;
  imageContextLabel: string;
  instruction: string;
  model: string;
  mutationProofs: OpenAiAutomationMutationProof[];
  ok: boolean;
  outputText: string;
  responseIds: string[];
  resultText: string;
  rounds: number;
  sourceImageName: string;
  toolCallCount: number;
}

function defaultStatus(imageContext: OpenAiAutomationImageContext | null): Record<string, unknown> {
  return {
    canRunRecipes: true,
    document: imageContext
      ? {
        name: imageContext.label ?? 'OpenAI CLI image',
        source: 'cli-image-context',
      }
      : null,
    hasDocument: imageContext !== null,
  };
}

function failedReport(options: {
  errors: string[];
  imageContext: OpenAiAutomationImageContext | null;
  instruction: string;
  model: string;
  sourceImageName: string;
}): OpenAiAutomationEditPlanReport {
  return {
    agentCommandJsons: [],
    appliedMutationCount: 0,
    errors: options.errors,
    imageContextIncluded: false,
    imageContextLabel: options.imageContext?.label ?? '',
    instruction: options.instruction,
    model: options.model,
    mutationProofs: [],
    ok: false,
    outputText: '',
    responseIds: [],
    resultText: '',
    rounds: 0,
    sourceImageName: options.sourceImageName,
    toolCallCount: 0,
  };
}

function reportFromRunResult(
  result: OpenAiAutomationRunResult,
  options: {
    errors: string[];
    imageContext: OpenAiAutomationImageContext | null;
    instruction: string;
    ok: boolean;
    sourceImageName: string;
  },
): OpenAiAutomationEditPlanReport {
  const mutationProofs = openAiAutomationMutationProofs(result);

  return {
    agentCommandJsons: result.executions.map((execution) => execution.agentCommandJson),
    appliedMutationCount: mutationProofs.filter((proof) => proof.applied).length,
    errors: options.errors,
    imageContextIncluded: result.imageContextIncluded,
    imageContextLabel: options.imageContext?.label ?? '',
    instruction: options.instruction,
    model: result.model,
    mutationProofs,
    ok: options.ok,
    outputText: result.outputText,
    responseIds: result.responseIds,
    resultText: openAiAutomationRunResultText(result),
    rounds: result.rounds,
    sourceImageName: options.sourceImageName,
    toolCallCount: result.toolCallCount,
  };
}

export async function runOpenAiAutomationEditPlan(
  options: OpenAiAutomationEditPlanOptions,
): Promise<OpenAiAutomationEditPlanReport> {
  const instruction = options.instruction.trim();
  const model = options.model?.trim() || OPENAI_AUTOMATION_DEFAULT_MODEL;
  const apiKey = options.apiKey?.trim() ?? '';
  const imageContext = options.imageContext ?? null;
  const sourceImageName = options.sourceImageName?.trim() ?? '';

  if (instruction.length === 0) {
    return failedReport({
      errors: ['--instruction is required.'],
      imageContext,
      instruction,
      model,
      sourceImageName,
    });
  }

  if (apiKey.length === 0) {
    return failedReport({
      errors: ['OPENAI_API_KEY is required for OpenAI edit planning.'],
      imageContext,
      instruction,
      model,
      sourceImageName,
    });
  }

  try {
    const status = options.status ?? defaultStatus(imageContext);
    const result = await runOpenAiAutomationInstruction({
      apiKey,
      executeToolCall: async (toolCall) => ({
        agentCommand: toolCall.agentCommand,
        ok: toolCall.validation.ok,
        status,
        validation: toolCall.validation,
      }),
      fetcher: options.fetcher,
      imageContext,
      instruction,
      maxRounds: options.maxRounds ?? 4,
      model,
      status,
    });

    return reportFromRunResult(result, {
      errors: [],
      imageContext,
      instruction,
      ok: true,
      sourceImageName,
    });
  } catch (error) {
    if (error instanceof OpenAiAutomationIncompleteRunError) {
      return reportFromRunResult(error.result, {
        errors: openAiAutomationErrorLines(error, 'OpenAI edit plan failed.'),
        imageContext,
        instruction,
        ok: false,
        sourceImageName,
      });
    }

    return failedReport({
      errors: openAiAutomationErrorLines(error, 'OpenAI edit plan failed.'),
      imageContext,
      instruction,
      model,
      sourceImageName,
    });
  }
}
