/**
 * Closed, provider-neutral planner policy shared by the loopback route and
 * deterministic contract evaluator. This module has no transport, environment,
 * filesystem, or network dependencies.
 */
import type { OpenAiAutomationFunctionCall } from '../src/lib/automation/provider/responsesProtocol';

type Capability = { argumentHint?: unknown; batchRecipeHint?: unknown; toolName: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isPlainJsonRecord(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && Object.getPrototypeOf(value) === Object.prototype
    && Object.getOwnPropertySymbols(value).length === 0;
}

function stringArray(value: unknown): string[] | null {
  return Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype
    && value.every((entry) => typeof entry === 'string' && entry.length > 0) ? [...value] : null;
}

function stringArrayRecord(value: unknown): Record<string, string[]> | null {
  if (!isPlainJsonRecord(value)) return null;
  const entries = Object.entries(value).map(([key, forms]) => {
    const parsed = stringArray(forms);
    return parsed && key.length > 0 ? [key, parsed] as const : null;
  });
  return entries.every((entry) => entry !== null) ? Object.fromEntries(entries as Array<readonly [string, string[]]>) : null;
}

/** Safe, bounded correction disclosure: never echoes provider arguments. */
export function projectIntentRetryCorrection(options: { errors: readonly string[]; value: unknown; capabilities: readonly Capability[] }): Record<string, unknown> | null {
  if (options.errors.length === 0
    || options.errors.some((error) => !/^oneOffActions\[\d+\]/.test(error))
    || options.errors.some((error) => /unsafe|portable|byte limit|prototype|not an available|not permitted|binary|secret|authority/i.test(error))) return null;
  const value = isRecord(options.value) ? options.value : null;
  const actions = value && Array.isArray(value.oneOffActions) ? value.oneOffActions : [];
  if (actions.length === 0 || actions.length > 4) return null;
  const toolNames = actions.flatMap((action) => isRecord(action) && typeof action.toolName === 'string' ? [action.toolName] : []).slice(0, 4);
  const schemas = toolNames.flatMap((toolName) => {
    const capability = options.capabilities.find((entry) => entry.toolName === toolName);
    return capability ? [{ argumentHint: capability.argumentHint ?? {}, toolName }] : [];
  });
  if (toolNames.length !== actions.length || schemas.length !== toolNames.length) return null;
  const result = { issueCodes: ['invalid-one-off-input'], ok: false, planned: true, readOnly: true,
    requiredNext: 'Submit one corrected Project Intent DTO using only the listed tool input keys.', schemas };
  return new TextEncoder().encode(JSON.stringify(result)).byteLength <= 12 * 1024 ? result : null;
}

export function projectIntentBatchRetryCorrection(options: { errors: readonly string[]; value: unknown; capabilities: readonly Capability[] }): Record<string, unknown> | null {
  const onlyError = options.errors.length === 1 ? options.errors[0] : '';
  if (/sensitive|binary|not permitted|byte limit|fingerprint|authority|secret|prototype|constructor|__proto__/i.test(onlyError)
    || (onlyError !== 'batchRecipe must be a valid automation recipe.' && !onlyError.startsWith('replayableBatch.recipe'))) return null;
  if (!isRecord(options.value) || !isRecord(options.value.batchRecipe)) return null;
  const hint = options.capabilities.find((capability) => capability.toolName === 'gimpshop.run_project_batch')?.batchRecipeHint;
  if (!isPlainJsonRecord(hint)) return null;
  const required = stringArray(hint.required);
  const stepForms = stringArrayRecord(hint.stepForms);
  if (!required || !stepForms) return null;
  const result = { batchRecipeContract: { direct: true, required, stepForms }, issueCodes: ['invalid-batch-recipe'], ok: false, planned: true, readOnly: true,
    requiredNext: 'Submit one corrected Project Intent DTO. batchRecipe must be the direct recipe object and every step must use one listed type form.' };
  return new TextEncoder().encode(JSON.stringify(result)).byteLength <= 12 * 1024 ? result : null;
}

export interface ProjectIntentPlannerHarnessDependencies {
  capabilities: () => Capability[];
  compile: (dto: unknown, context: unknown) => { errors: string[]; plan: unknown | null };
  describe: (toolName: string) => Record<string, unknown>;
  parse: (dto: unknown) => { errors: string[]; dto: unknown | null };
  toolDefinitionsForRound: (round: number, previous: readonly string[]) => unknown[];
}

/** The one shared repair budget deliberately covers no-call and invalid DTO repairs. */
export const PROJECT_INTENT_MAX_REPAIR_ATTEMPTS = 1;

export function createProjectIntentPlannerHarnessOptions(options: {
  context: unknown;
  dependencies: ProjectIntentPlannerHarnessDependencies;
  maxOutputTokens: number;
  maxRounds: number;
  missingFunctionCallRetryInstruction: string;
  onCompiledPlan: (plan: unknown) => void;
}): Record<string, unknown> {
  let retryIssued = false;
  const isDescribeExecution = (execution: unknown) => isRecord(execution) && isRecord(execution.toolCall) && execution.toolCall.name === 'gimpshop_describe_tool'
    && isRecord(execution.result) && execution.result.ok === true && execution.result.readOnly === true;
  return {
    describeToolCall: (call: { arguments: Record<string, unknown>; name: string }) => call.name === 'gimpshop_describe_tool' && typeof call.arguments.tool === 'string' ? options.dependencies.describe(call.arguments.tool) : null,
    maxOutputTokens: options.maxOutputTokens,
    maxRounds: options.maxRounds,
    maxRepairAttempts: PROJECT_INTENT_MAX_REPAIR_ATTEMPTS,
    missingFunctionCallRetryInstruction: options.missingFunctionCallRetryInstruction,
    rejectOutputTextWithFunctionCalls: true,
    toolChoice: 'auto' as const,
    toolDefinitionSelector: ({ previouslyCalledToolNames, round }: { previouslyCalledToolNames: readonly string[]; round: number }) => options.dependencies.toolDefinitionsForRound(retryIssued ? 1 : round, previouslyCalledToolNames),
    terminalFunctionCallDecision: (call: OpenAiAutomationFunctionCall) => {
      if (call.name !== 'gimpshop_submit_project_intent') return 'non-terminal' as const;
      const parsed = options.dependencies.parse(call.arguments);
      const compiled = parsed.dto ? options.dependencies.compile(parsed.dto, options.context) : { errors: [], plan: null };
      if (!compiled.plan) {
        if (retryIssued) return 'rejected' as const;
        const correction = parsed.dto
          ? projectIntentBatchRetryCorrection({ errors: compiled.errors, value: parsed.dto, capabilities: options.dependencies.capabilities() })
          : projectIntentRetryCorrection({ errors: parsed.errors, value: call.arguments, capabilities: options.dependencies.capabilities() });
        if (!correction) return 'rejected' as const;
        retryIssued = true;
        return { retryableInvalidResult: correction };
      }
      options.onCompiledPlan(compiled.plan);
      return 'accepted' as const;
    },
    isTerminalFunctionCall: (call: OpenAiAutomationFunctionCall) => {
      if (call.name !== 'gimpshop_submit_project_intent') return false;
      const parsed = options.dependencies.parse(call.arguments);
      const compiled = parsed.dto ? options.dependencies.compile(parsed.dto, options.context) : { plan: null };
      if (!compiled.plan) return false;
      options.onCompiledPlan(compiled.plan);
      return true;
    },
    mayAcceptTerminalFunctionCallAfterExecutions: ({ executions }: { executions: unknown[] }) => executions.length === 1 && isDescribeExecution(executions[0]),
    mayRetryTerminalFunctionCallAfterExecutions: ({ executions }: { executions: unknown[] }) => executions.length === 1 && isDescribeExecution(executions[0]),
  };
}
