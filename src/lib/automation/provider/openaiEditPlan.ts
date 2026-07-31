import {
  OPENAI_AUTOMATION_DEFAULT_MODEL,
  OpenAiAutomationIncompleteRunError,
  openAiAutomationMutationProofs,
  openAiAutomationRunResultText,
  runOpenAiAutomationInstruction,
  type OpenAiAutomationCommandExecution,
  type OpenAiAutomationImageContext,
  type OpenAiAutomationMutationProof,
  type OpenAiResponsesRequest,
  type OpenAiAutomationRunResult,
} from './responsesProtocol';
import { openAiAutomationErrorLines } from '../recipe/reports';

/**
 * These commands carry a complete recipe (or recipe queue) in their payload.
 * A planning run does not need a prose acknowledgement after one has been
 * validated: the serialized Agent Command is the handoff to the caller.
 */
const PLAN_HANDOFF_COMMANDS = new Set([
  // The compact semantic gateway is an executable browser handoff too. The
  // status -> list -> preview -> run flow commonly finishes on this command.
  'run-editor-command',
  'run-recipe-json',
  'run-recipe-json-variants',
  'create-and-run-recipe-json',
  'create-and-run-recipe-json-variants',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isCompletedValidatedPlanExecution(execution: OpenAiAutomationCommandExecution): boolean {
  const command = execution.agentCommand.command;

  if (typeof command !== 'string' || !PLAN_HANDOFF_COMMANDS.has(command) || !isRecord(execution.result)) {
    return false;
  }

  const validation = execution.result.validation;

  return execution.result.ok === true && isRecord(validation) && validation.ok === true;
}

export interface OpenAiAutomationEditPlanOptions {
  /**
   * Legacy single-image input. New callers should preserve their visual input
   * order with imageContexts so the model can distinguish roles.
   */
  imageContext?: OpenAiAutomationImageContext | null;
  imageContexts?: OpenAiAutomationImageContext[];
  instruction: string;
  maxRounds?: number;
  model?: string;
  responder: (request: OpenAiResponsesRequest) => Promise<unknown>;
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
  /** Last validated executable handoff, suitable for CLI --command-out. */
  terminalAgentCommandJson: string | null;
  toolCallCount: number;
}

function defaultStatus(imageContext: OpenAiAutomationImageContext | null): Record<string, unknown> {
  return {
    canRunRecipes: true,
    document: imageContext
      ? {
        height: 0,
        width: 0,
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
    terminalAgentCommandJson: null,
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
  const outputText = result.outputText
    ? 'Planning-only provider response (no editor mutation was executed): ' + result.outputText
    : '';
  const plannedResult = { ...result, outputText };
  const terminalExecution = [...result.executions]
    .reverse()
    .find((execution) => isCompletedValidatedPlanExecution(execution));
  const terminalAgentCommandJson = terminalExecution?.agentCommandJson ?? null;
  const executionErrors = terminalAgentCommandJson
    ? options.errors
    : [...options.errors, 'No validated executable automation handoff was returned.'];

  return {
    agentCommandJsons: result.executions.map((execution) => execution.agentCommandJson),
    appliedMutationCount: mutationProofs.filter((proof) => proof.applied).length,
    errors: executionErrors,
    imageContextIncluded: result.imageContextIncluded,
    imageContextLabel: options.imageContext?.label ?? '',
    instruction: options.instruction,
    model: result.model,
    mutationProofs,
    ok: options.ok && terminalAgentCommandJson !== null,
    outputText,
    responseIds: result.responseIds,
    resultText: openAiAutomationRunResultText(plannedResult),
    rounds: result.rounds,
    sourceImageName: options.sourceImageName,
    terminalAgentCommandJson,
    toolCallCount: result.toolCallCount,
  };
}

export async function runOpenAiAutomationEditPlan(
  options: OpenAiAutomationEditPlanOptions,
): Promise<OpenAiAutomationEditPlanReport> {
  const instruction = options.instruction.trim();
  const model = options.model?.trim() || OPENAI_AUTOMATION_DEFAULT_MODEL;
  // An explicitly supplied empty list means no image context. Otherwise retain
  // the established single-image API for browser and older CLI callers.
  const imageContexts = options.imageContexts ?? (options.imageContext ? [options.imageContext] : []);
  const imageContext = imageContexts[0] ?? null;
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

  try {
    const status = options.status ?? defaultStatus(imageContext);
    const result = await runOpenAiAutomationInstruction({
      executeToolCall: async (toolCall) => ({
        agentCommand: toolCall.agentCommand,
        ok: toolCall.validation.ok,
        planned: true,
        status,
        validation: toolCall.validation,
        validationErrors: toolCall.validation.ok ? [] : toolCall.validation.errors.slice(0, 8),
      }),
      imageContexts,
      instruction,
      maxRounds: options.maxRounds ?? 4,
      model,
      respond: options.responder,
      shouldStopAfterToolExecution: ({ execution }) => isCompletedValidatedPlanExecution(execution),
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
