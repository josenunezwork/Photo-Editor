import { errorMessage } from '@/lib/platform/errors';
import { isRecord } from '@/lib/guards';
import { AUTOMATION_COMMAND_EVENT, AUTOMATION_RESULT_EVENT } from '@/lib/automation/recipe/bridge';
import { automationCanonicalToolName } from '@/lib/automation/recipe/llmToolManifest';
import { automationRecipeStepLabel } from '@/lib/automation/recipe/recipeStats';
import { parseAutomationRecipeJson } from '@/lib/automation/recipe/recipeValidation';
import {
  automationFullToolDefinitions,
  automationToolDefinitionsForRound,
  type AutomationFunctionToolDefinition,
} from '@/lib/automation/recipe/toolCatalog';
import {
  automationToolCallToAgentCommand,
  type AutomationToolCall,
  type AutomationToolCallAdapterResult,
} from '@/lib/automation/recipe/toolCalls';
import {
  openAiAutomationVisionGridProviderMetadata,
  type OpenAiAutomationVisionGrid,
} from './visionGrid';
// The model name is data, not protocol: it lives in the always-precached
// `providerDefaults.ts` so a synchronous render can show it without awaiting
// this module, which is on-demand since 2026-09-05. Imported rather than
// re-exported from here — a re-export would let a precached consumer pull this
// whole graph back into install precache while every byte fence stayed green.
import { OPENAI_AUTOMATION_DEFAULT_MODEL } from './providerDefaults';
import { APP_SHORT_NAME } from '@/lib/brand';
import { arrowText, countNoun, dimensionText } from '@/lib/shell/copyFormat';
export const OPENAI_AUTOMATION_DEFAULT_MAX_OUTPUT_TOKENS = 4096;
export const OPENAI_AUTOMATION_MIN_MAX_OUTPUT_TOKENS = 256;
export const OPENAI_AUTOMATION_MAX_MAX_OUTPUT_TOKENS = 4096;
export const OPENAI_AUTOMATION_SNAPSHOT_SELECTOR = '#canvas-workspace canvas';
export const OPENAI_AUTOMATION_SNAPSHOT_MAX_EDGE = 768;
const OPENAI_AUTOMATION_MAX_RESPONSE_OUTPUT_ITEMS = 128;
const OPENAI_AUTOMATION_MAX_RESPONSE_TEXT_LENGTH = 32_768;
const OPENAI_AUTOMATION_MAX_PROVIDER_ID_LENGTH = 512;
const OPENAI_AUTOMATION_MAX_PROVIDER_TOOL_NAME_LENGTH = 128;
const OPENAI_AUTOMATION_MAX_RESPONSE_DEPTH = 16;
const OPENAI_AUTOMATION_MAX_RESPONSE_NODES = 2_048;
const OPENAI_AUTOMATION_MAX_RESPONSE_OBJECT_KEYS = 64;
const PROVIDER_RESPONSE_ENVELOPE_ERROR = 'Provider response was blocked or incomplete.';
const PROVIDER_RESPONSE_MALFORMED_ERROR = 'Provider response is malformed.';
const PROVIDER_FUNCTION_CALL_MALFORMED_ERROR = 'Provider function call is malformed.';
const PROVIDER_FUNCTION_CALL_ID_ERROR = 'Provider function call ID is invalid.';
const PROVIDER_FUNCTION_CALL_DUPLICATE_ID_ERROR = 'Provider function call IDs must be unique.';
const PROVIDER_FUNCTION_CALL_UNAVAILABLE_ERROR = 'Provider function call is unavailable in this run.';

export type OpenAiAutomationImageDetail = 'auto' | 'high' | 'low';
export type OpenAiAutomationImageRole = 'before' | 'desired-after' | 'reference' | 'target';

export interface OpenAiAutomationFunctionTool {
  description: string;
  name: string;
  parameters: unknown;
  strict: false;
  type: 'function';
}

export interface OpenAiAutomationFunctionCall extends AutomationToolCall {
  callId: string;
}

export interface OpenAiAutomationImageContext {
  detail?: OpenAiAutomationImageDetail;
  imageUrl: string;
  label?: string;
  /**
   * ADR 0033 / research principle 5 (sequential labeled images, never a
   * collage): when set, an `input_text` part carrying exactly this text is
   * emitted immediately BEFORE the image part, and the legacy trailing
   * metadata descriptor is suppressed for this image. Fixed harness-authored
   * text only (for example "IMAGE 2 — diff").
   */
  inlineLabel?: string;
  role?: OpenAiAutomationImageRole;
  visionGrid?: OpenAiAutomationVisionGrid;
}

/** A generic ordered role label for a provider request; never derive it from a local file name. */
export function openAiAutomationProviderImageLabel(role: OpenAiAutomationImageRole = 'reference', ordinal = 1): string {
  const position = Math.max(1, Math.floor(ordinal));

  if (role === 'before') return 'Original example ' + position.toString();
  if (role === 'desired-after') return 'Desired result example ' + position.toString();
  if (role === 'target') return 'Planning target';
  return 'Reference ' + position.toString();
}

export interface OpenAiAutomationParsedResponse {
  errors: string[];
  functionCalls: OpenAiAutomationFunctionCall[];
  outputItems: unknown[];
  outputText: string;
  responseId: string | null;
}

export interface OpenAiAutomationCommandExecution {
  agentCommand: Record<string, unknown>;
  agentCommandJson: string;
  capability: AutomationToolCallAdapterResult['capability'];
  result: unknown;
  toolCall: OpenAiAutomationFunctionCall;
}

export interface OpenAiAutomationRunResult {
  executions: OpenAiAutomationCommandExecution[];
  imageContextIncluded: boolean;
  model: string;
  outputText: string;
  responseIds: string[];
  rounds: number;
  toolCallCount: number;
  /** A profile-specific, non-command terminal outcome accepted before command conversion. */
  terminalFunctionCall?: OpenAiAutomationFunctionCall;
}

export class OpenAiAutomationIncompleteRunError extends Error {
  readonly result: OpenAiAutomationRunResult;

  constructor(message: string, result: OpenAiAutomationRunResult) {
    super(message);
    this.name = 'OpenAiAutomationIncompleteRunError';
    this.result = result;
  }
}

/** A provider response violated the closed tool profile before any command conversion. */
export class OpenAiAutomationInvalidPlanError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OpenAiAutomationInvalidPlanError';
  }
}

export interface OpenAiAutomationExecutionSummary {
  command: string;
  stepLabels: string[];
  tool: string;
}

export interface OpenAiAutomationMutationProof {
  applied: boolean;
  appliedOutcomeCount: number;
  command: string;
  documentRevisionAfter: number | null;
  documentRevisionBefore: number | null;
  documentName: string | null;
  exportFiles: string[];
  mutationVerified: boolean | null;
  ok: boolean | null;
  outcomeCount: number;
  ranStepCount: number;
  statusHasDocument: boolean | null;
  stepCount: number;
  stepLabels: string[];
  tool: string;
  validationOk: boolean | null;
}

export interface OpenAiAutomationStopAfterToolExecutionContext {
  /** The execution that has just completed and had its result added to the run. */
  execution: OpenAiAutomationCommandExecution;
  /** All completed executions, including `execution`, in call order. */
  executions: readonly OpenAiAutomationCommandExecution[];
  /** One-based Responses round containing `execution`. */
  round: number;
}

export interface OpenAiAutomationToolDefinitionSelectorContext {
  previouslyCalledToolNames: readonly string[];
  round: number;
  /** True only when a closed profile discarded an invalid provider call. */
  statelessRepair: boolean;
}

/**
 * A closed profile may explicitly permit a terminal function outcome after
 * earlier validation-only calls. Generic and mutation-capable runs leave this
 * unset, so a terminal call after any execution remains fail-closed.
 */
export interface OpenAiAutomationTerminalFunctionCallContext {
  executions: readonly OpenAiAutomationCommandExecution[];
  terminalFunctionCall: OpenAiAutomationFunctionCall;
}
export type OpenAiAutomationTerminalDecision = 'accepted' | 'non-terminal' | 'rejected' | { retryableInvalidResult: unknown; stateless?: boolean; correctionInstruction?: string };

/** Closed, provider-neutral progress only. Never include prompt, response, tool arguments, or identifiers. */
export type OpenAiAutomationActivityStage = 'correction' | 'failed' | 'plan-validated' | 'preparing' | 'provider-response' | 'request-sent' | 'validating';
export interface OpenAiAutomationActivity { maxRounds: number; round: number; stage: OpenAiAutomationActivityStage; }

export interface RunOpenAiAutomationInstructionOptions {
  /** Converts a closed provider DTO to a normal tool call before shared command validation. */
  convertToolCall?: (call: OpenAiAutomationFunctionCall) => { errors: string[]; toolCall: AutomationToolCall | null };
  /** Closed planners can replace the generic describe response with a planning-safe schema. */
  describeToolCall?: (call: OpenAiAutomationFunctionCall) => Record<string, unknown> | null;
  executeToolCall?: (toolCall: AutomationToolCallAdapterResult, source: OpenAiAutomationFunctionCall) => Promise<unknown>;
  imageContext?: OpenAiAutomationImageContext | null;
  /** Ordered visual context. Use roles to distinguish source, desired state, and targets. */
  imageContexts?: OpenAiAutomationImageContext[];
  instruction: string;
  /** Bounded provider completion budget. Omit to retain the generic 4,096-token ceiling. */
  maxOutputTokens?: number;
  maxRounds?: number;
  model?: string;
  /** Generic callers remain automatic; closed compilers can require an outcome tool call. */
  toolChoice?: 'auto' | 'required';
  /**
   * Closed compilers may spend one remaining round on this fixed instruction
   * after a no-call response. The rejected provider output is not replayed.
   */
  missingFunctionCallRetryInstruction?: string;
  /**
   * Optional shared cap for closed-profile repairs. A missing function call
   * and a retryable invalid terminal DTO each consume one attempt; ordinary
   * read-only tool continuations do not. Omit to preserve generic behavior.
   */
  maxRepairAttempts?: number;
  /**
   * Opt-in stateless continuation text. When supplied, it replaces only the
   * initial user turn on every follow-up request; provider history and images
   * remain byte-for-byte in the request graph.
   */
  followUpInstruction?: string;
  /** Closed profile-specific system instructions, when a planner exposes a restricted tool set. */
  systemInstructions?: string;
  onActivity?: (activity: OpenAiAutomationActivity) => void;
  /** Provider-neutral response callback. Browser code may only supply deterministic local responders. */
  respond: (request: OpenAiResponsesRequest) => Promise<unknown>;
  /**
   * Opt in to finish a planning loop after a completed tool execution. Omit it
   * to preserve the normal provider follow-up round and final assistant text.
   */
  shouldStopAfterToolExecution?: (context: OpenAiAutomationStopAfterToolExecutionContext) => boolean;
  /** Recognizes a closed terminal call before it reaches the Agent Command adapter. */
  isTerminalFunctionCall?: (call: OpenAiAutomationFunctionCall) => boolean;
  /** Opt-in closed-profile repair: never executes or converts the rejected call. */
  terminalFunctionCallDecision?: (call: OpenAiAutomationFunctionCall) => OpenAiAutomationTerminalDecision;
  /** Closed compilers may reject provider prose when a structured function outcome is present. */
  rejectOutputTextWithFunctionCalls?: boolean;
  /**
   * External runners can require a single function call per provider response.
   * This is deliberately opt-in so generic multi-call automation behavior stays
   * unchanged for existing callers.
   */
  requireSingleFunctionCallPerResponse?: boolean;
  /** Explicit profile-only guard for a terminal call following prior validation-only executions. */
  mayAcceptTerminalFunctionCallAfterExecutions?: (context: OpenAiAutomationTerminalFunctionCallContext) => boolean;
  /** Explicit profile-only guard for repairing a terminal DTO after read-only work. */
  mayRetryTerminalFunctionCallAfterExecutions?: (context: OpenAiAutomationTerminalFunctionCallContext) => boolean;
  /** Closed profiles may count a failed validation-only execution against their shared repair cap. */
  isRetryableToolExecution?: (context: OpenAiAutomationStopAfterToolExecutionContext) => boolean;
  status?: unknown;
  /** Restricts provider-visible tools per round; defaults to the generic catalog selector. */
  toolDefinitionSelector?: (context: OpenAiAutomationToolDefinitionSelectorContext) => readonly OpenAiAutomationFunctionTool[];
}

interface OpenAiFunctionCallOutputItem {
  call_id: string;
  output: string;
  type: 'function_call_output';
}

interface OpenAiInputTextContentItem {
  text: string;
  type: 'input_text';
}

interface OpenAiInputImageContentItem {
  detail?: OpenAiAutomationImageDetail;
  image_url: string;
  type: 'input_image';
}

type OpenAiUserInputContentItem = OpenAiInputTextContentItem | OpenAiInputImageContentItem;

interface OpenAiUserInputItem {
  content: OpenAiUserInputContentItem[];
  role: 'user';
}

type OpenAiResponseInputItem = OpenAiUserInputItem | OpenAiFunctionCallOutputItem | unknown;

export interface OpenAiResponsesRequest {
  input: OpenAiResponseInputItem[];
  instructions: string;
  max_output_tokens: number;
  model: string;
  parallel_tool_calls: false;
  store: false;
  tool_choice: 'auto' | 'required';
  tools: OpenAiAutomationFunctionTool[];
}

export interface OpenAiAutomationCanvasSnapshotOptions {
  detail?: OpenAiAutomationImageDetail;
  documentRef?: Document;
  maxEdge?: number;
  selector?: string;
}

export function openAiAutomationMaxOutputTokens(value?: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return OPENAI_AUTOMATION_DEFAULT_MAX_OUTPUT_TOKENS;
  }

  return Math.max(
    OPENAI_AUTOMATION_MIN_MAX_OUTPUT_TOKENS,
    Math.min(OPENAI_AUTOMATION_MAX_MAX_OUTPUT_TOKENS, Math.round(value)),
  );
}

function asString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function stableJson(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return JSON.stringify({ error: 'Tool output could not be serialized.' });
  }
}

function commandName(command: Record<string, unknown>): string {
  return typeof command.command === 'string' && command.command.trim().length > 0
    ? command.command
    : 'unknown-command';
}

function recipeFromUnknown(value: unknown) {
  if (typeof value !== 'string' && !isRecord(value)) {
    return null;
  }

  const text = typeof value === 'string' ? value : stableJson(value);
  const parsed = parseAutomationRecipeJson(text);

  return parsed.recipe;
}

function recipeFromAgentCommand(command: Record<string, unknown>) {
  const commandId = commandName(command);
  const payload = command.payload;

  if (commandId === 'run-recipe-json') {
    if (isRecord(payload) && Object.prototype.hasOwnProperty.call(payload, 'json')) {
      return recipeFromUnknown(payload.json);
    }

    return recipeFromUnknown(payload);
  }

  if (commandId === 'create-and-run-recipe-json' && isRecord(payload)) {
    return recipeFromUnknown(payload.json);
  }

  return null;
}

function executionStepLabels(execution: OpenAiAutomationCommandExecution): string[] {
  const recipe = recipeFromAgentCommand(execution.agentCommand);

  return recipe ? recipe.steps.map((step) => automationRecipeStepLabel(step)) : [];
}

function booleanFromRecord(value: unknown, key: string): boolean | null {
  return isRecord(value) && typeof value[key] === 'boolean' ? value[key] : null;
}

function nestedResult(value: unknown): unknown {
  return isRecord(value) && isRecord(value.result) ? value.result : value;
}

interface AutomationRunResultLike {
  appliedOutcomeCount: number;
  documentRevisionAfter: number | null;
  documentRevisionBefore: number | null;
  documentName: string | null;
  exportFiles: string[];
  mutationVerified: boolean | null;
  outcomeCount: number;
  ranStepCount: number;
  stepCount: number;
  stepLabels: string[];
}

function statusDocumentRevision(value: unknown): number | null {
  const status = isRecord(value) ? value : null;
  const documentValue = status && isRecord(status.document) ? status.document : null;

  return documentValue && typeof documentValue.revision === 'number' ? documentValue.revision : null;
}

function editorCommandRunResultLike(candidate: Record<string, unknown>): AutomationRunResultLike | null {
  const command = isRecord(candidate.command) ? candidate.command : null;
  const receipt = isRecord(candidate.receipt) ? candidate.receipt : null;
  const outcome = candidate.outcome;

  if (!command || (outcome !== 'completed' && outcome !== 'invoked' && outcome !== 'opened-ui' && outcome !== 'unverified')) {
    return null;
  }

  const title = typeof command.title === 'string' ? command.title : 'Run editor command';
  const sideEffect = typeof command.sideEffect === 'string' ? command.sideEffect : null;
  const receiptBefore = receipt && typeof receipt.documentRevisionBefore === 'number'
    ? receipt.documentRevisionBefore
    : null;
  const receiptAfter = receipt && typeof receipt.documentRevisionAfter === 'number'
    ? receipt.documentRevisionAfter
    : null;
  const documentRevisionBefore = receiptBefore ?? statusDocumentRevision(candidate.statusBefore);
  const documentRevisionAfter = receiptAfter ?? statusDocumentRevision(candidate.status);
  const explicitNoOp = receipt?.status === 'no-op';
  const hasRevisionPair = documentRevisionBefore !== null && documentRevisionAfter !== null;
  const mutationExpected = receipt?.sideEffect === 'document'
    || sideEffect === 'reversible-edit'
    || sideEffect === 'destructive';
  const mutationVerified = !mutationExpected
    ? null
    : explicitNoOp || outcome === 'opened-ui' || outcome === 'unverified'
      ? false
      : receipt?.sideEffect === 'document' && hasRevisionPair
        ? documentRevisionBefore !== documentRevisionAfter
        : hasRevisionPair && documentRevisionBefore !== documentRevisionAfter;
  const ranStepCount = !mutationExpected || explicitNoOp || outcome === 'opened-ui' || outcome === 'unverified' ? 0 : 1;
  const status = isRecord(candidate.status) ? candidate.status : null;
  const documentValue = status && isRecord(status.document) ? status.document : null;

  return {
    appliedOutcomeCount: mutationExpected && mutationVerified && receipt?.status === 'applied' ? 1 : 0,
    documentRevisionAfter: mutationExpected ? documentRevisionAfter : null,
    documentRevisionBefore: mutationExpected ? documentRevisionBefore : null,
    documentName: documentValue && typeof documentValue.name === 'string' ? documentValue.name : null,
    exportFiles: [],
    mutationVerified,
    outcomeCount: mutationExpected ? 1 : 0,
    ranStepCount,
    stepCount: mutationExpected ? 1 : 0,
    stepLabels: [title],
  };
}

function automationRunResultLike(value: unknown): AutomationRunResultLike | null {
  const candidate = nestedResult(value);

  if (!isRecord(candidate)) {
    return null;
  }

  const editorCommandResult = editorCommandRunResultLike(candidate);

  if (editorCommandResult) {
    return editorCommandResult;
  }

  if (!Array.isArray(candidate.steps)) {
    return null;
  }

  const stepLabels = candidate.steps.flatMap((step) => (
    isRecord(step) && typeof step.label === 'string' ? [step.label] : []
  ));
  const outcomes = candidate.steps.flatMap((step) => (
    isRecord(step) && isRecord(step.outcome) ? [step.outcome] : []
  ));
  const appliedOutcomes = outcomes.filter((outcome) => outcome.status === 'applied');
  const documentOutcomes = outcomes.filter((outcome) => outcome.sideEffect === 'document');
  const mutationVerified = outcomes.length === 0
    ? null
    : appliedOutcomes.length === outcomes.length && documentOutcomes.every((outcome) => (
      typeof outcome.documentRevisionBefore === 'number'
      && typeof outcome.documentRevisionAfter === 'number'
      && outcome.documentRevisionAfter !== outcome.documentRevisionBefore
    ));
  const ranStepCount = candidate.steps.filter((step) => (
    isRecord(step)
    && step.status !== 'noted'
    && (!isRecord(step.outcome) || step.outcome.status === 'applied')
  )).length;
  const exportFiles = Array.isArray(candidate.exportFiles)
    ? candidate.exportFiles.filter((file): file is string => typeof file === 'string')
    : [];

  return {
    appliedOutcomeCount: appliedOutcomes.length,
    documentRevisionAfter: typeof appliedOutcomes[appliedOutcomes.length - 1]?.documentRevisionAfter === 'number'
      ? appliedOutcomes[appliedOutcomes.length - 1].documentRevisionAfter as number
      : null,
    documentRevisionBefore: typeof appliedOutcomes[0]?.documentRevisionBefore === 'number'
      ? appliedOutcomes[0].documentRevisionBefore as number
      : null,
    documentName: typeof candidate.documentName === 'string' ? candidate.documentName : null,
    exportFiles,
    mutationVerified,
    outcomeCount: outcomes.length,
    ranStepCount,
    stepCount: candidate.steps.length,
    stepLabels,
  };
}

function statusDocumentName(value: unknown): string | null {
  const status = isRecord(value) && isRecord(value.status) ? value.status : null;
  const documentValue = status && isRecord(status.document) ? status.document : null;

  return documentValue && typeof documentValue.name === 'string' ? documentValue.name : null;
}

function statusHasDocument(value: unknown): boolean | null {
  const status = isRecord(value) ? value.status : null;

  return booleanFromRecord(status, 'hasDocument');
}

function validationOk(value: unknown): boolean | null {
  const validation = isRecord(value) ? value.validation : null;

  return booleanFromRecord(validation, 'ok');
}

function parseArguments(value: unknown): { arguments: Record<string, unknown>; errors: string[] } {
  if (typeof value === 'string') {
    if (value.length > OPENAI_AUTOMATION_MAX_RESPONSE_TEXT_LENGTH) {
      return { arguments: {}, errors: [PROVIDER_FUNCTION_CALL_MALFORMED_ERROR] };
    }
    try {
      const parsed = JSON.parse(value) as unknown;
      const normalized = cloneBoundedResponseData(parsed);
      const normalizedRecord = safeRecord(normalized);

      if (normalizedRecord) {
        return { arguments: normalizedRecord, errors: [] };
      }

      return { arguments: {}, errors: ['OpenAI function_call arguments must parse to an object.'] };
    } catch (error) {
      return {
        arguments: {},
        errors: [errorMessage(error, 'OpenAI function_call arguments could not be parsed.')],
      };
    }
  }

  const normalized = cloneBoundedResponseData(value);
  const normalizedRecord = safeRecord(normalized);
  if (normalizedRecord) {
    return { arguments: normalizedRecord, errors: [] };
  }

  return { arguments: {}, errors: ['OpenAI function_call arguments must be an object or JSON object string.'] };
}

function safeRecord(value: unknown): Record<string, unknown> | null {
  try {
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

function safeValue(record: Record<string, unknown>, key: string): { ok: boolean; value: unknown } {
  try {
    return { ok: true, value: record[key] };
  } catch {
    return { ok: false, value: undefined };
  }
}

function boundedArray(value: unknown, limit = OPENAI_AUTOMATION_MAX_RESPONSE_OUTPUT_ITEMS): {
  items: unknown[] | null;
  ok: boolean;
  overLimit: boolean;
} {
  try {
    if (!Array.isArray(value)) return { items: null, ok: true, overLimit: false };
    if (value.length > limit) return { items: [], ok: true, overLimit: true };
    return { items: Array.from({ length: value.length }, (_, index) => value[index]), ok: true, overLimit: false };
  } catch {
    return { items: null, ok: false, overLimit: false };
  }
}

function validProviderCallId(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= OPENAI_AUTOMATION_MAX_PROVIDER_ID_LENGTH
    && value === value.trim()
    && !/[\u0000-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069]/u.test(value);
}

function validProviderToolName(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= OPENAI_AUTOMATION_MAX_PROVIDER_TOOL_NAME_LENGTH
    && value === value.trim()
    && !/[\u0000-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069]/u.test(value);
}

function cloneBoundedResponseData(value: unknown): unknown | null {
  let nodes = 0;
  const clone = (candidate: unknown, depth: number): unknown | null => {
    if (depth > OPENAI_AUTOMATION_MAX_RESPONSE_DEPTH || ++nodes > OPENAI_AUTOMATION_MAX_RESPONSE_NODES) return null;
    if (candidate === null || typeof candidate === 'boolean') return candidate;
    if (typeof candidate === 'number') return Number.isFinite(candidate) ? candidate : null;
    if (typeof candidate === 'string') return candidate.length <= OPENAI_AUTOMATION_MAX_RESPONSE_TEXT_LENGTH ? candidate : null;
    if (typeof candidate !== 'object') return null;
    try {
      if (Array.isArray(candidate)) {
        if (Object.getPrototypeOf(candidate) !== Array.prototype || candidate.length > OPENAI_AUTOMATION_MAX_RESPONSE_OUTPUT_ITEMS || Object.getOwnPropertySymbols(candidate).length > 0) return null;
        const names = Object.getOwnPropertyNames(candidate);
        if (names.length !== candidate.length + 1 || !names.includes('length')) return null;
        const result: unknown[] = [];
        for (let index = 0; index < candidate.length; index += 1) {
          const descriptor = Object.getOwnPropertyDescriptor(candidate, index.toString());
          if (!descriptor || !('value' in descriptor)) return null;
          const child = clone(descriptor.value, depth + 1);
          if (child === null && descriptor.value !== null) return null;
          result.push(child);
        }
        return result;
      }
      const prototype = Object.getPrototypeOf(candidate);
      if (prototype !== Object.prototype && prototype !== null) return null;
      if (Object.getOwnPropertySymbols(candidate).length > 0) return null;
      const names = Object.getOwnPropertyNames(candidate);
      if (names.length > OPENAI_AUTOMATION_MAX_RESPONSE_OBJECT_KEYS
        || names.includes('toJSON')
        || names.some((key) => key === '__proto__' || key === 'constructor' || key === 'prototype' || !Object.prototype.propertyIsEnumerable.call(candidate, key))) return null;
      for (const key in candidate) {
        if (!Object.prototype.hasOwnProperty.call(candidate, key)) return null;
      }
      const result: Record<string, unknown> = {};
      for (const key of names) {
        const descriptor = Object.getOwnPropertyDescriptor(candidate, key);
        if (!descriptor || !('value' in descriptor)) return null;
        const child = clone(descriptor.value, depth + 1);
        if (child === null && descriptor.value !== null) return null;
        result[key] = child;
      }
      return result;
    } catch {
      return null;
    }
  };
  return clone(value, 0);
}

function boundedResponseText(value: unknown): string | null {
  return typeof value === 'string' && value.length <= OPENAI_AUTOMATION_MAX_RESPONSE_TEXT_LENGTH
    ? value
    : null;
}

function collectMessageText(item: unknown, depth = 0): string[] {
  const record = safeRecord(item);
  if (!record || depth > 8) {
    return [];
  }
  // A provider response may carry prose in more than one shape. Never let a
  // blank top-level `output_text` mask nested message content in a closed
  // profile that forbids prose alongside function calls.
  const text = boundedResponseText(safeValue(record, 'text').value);
  const outputText = boundedResponseText(safeValue(record, 'output_text').value);
  const content = boundedArray(safeValue(record, 'content').value).items;
  return [
    ...(text ? [text] : []),
    ...(outputText ? [outputText] : []),
    ...(content ? content.slice(0, OPENAI_AUTOMATION_MAX_RESPONSE_OUTPUT_ITEMS)
      .flatMap((child) => collectMessageText(child, depth + 1)) : []),
  ];
}

export function openAiAutomationToolDefinitions(): OpenAiAutomationFunctionTool[] {
  return automationFullToolDefinitions();
}

const MAX_PROVIDER_REDACTION_DEPTH = 12;

function isStatusLayerSummaryList(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0 && value.every((entry) => (
    isRecord(entry)
    && typeof entry.number === 'number'
    && typeof entry.chosen === 'boolean'
    && typeof entry.name === 'string'
  ));
}

function isStatusLikeRecord(value: Record<string, unknown>): boolean {
  return 'hasDocument' in value
    || 'activeLayer' in value
    || ('document' in value && ('structure' in value || 'history' in value || 'viewport' in value || 'layers' in value));
}

/**
 * Removes local-only status fields (`layers`, `activeLayer.adjustments`) at any
 * depth before status JSON leaves the device to an online provider. Local
 * callers through `window.gimpshopAutomation.getStatus()` keep the full object.
 */
function stripLocalOnlyStatusForProvider(
  value: unknown,
  depth = 0,
  ancestors = new Set<object>(),
): unknown {
  if (depth > MAX_PROVIDER_REDACTION_DEPTH || value === null || typeof value !== 'object') return value;
  if (ancestors.has(value)) return value;
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((entry) => stripLocalOnlyStatusForProvider(entry, depth + 1, ancestors));
    }
    if (!isRecord(value)) return value;
    const statusLike = isStatusLikeRecord(value);
    const next: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (key === 'layers' && (statusLike || isStatusLayerSummaryList(entry))) continue;
      if (key === 'activeLayer' && isRecord(entry) && 'adjustments' in entry) {
        const { adjustments: _adjustments, ...restLayer } = entry;
        next[key] = stripLocalOnlyStatusForProvider(restLayer, depth + 1, ancestors);
        continue;
      }
      next[key] = stripLocalOnlyStatusForProvider(entry, depth + 1, ancestors);
    }
    return next;
  } finally {
    ancestors.delete(value);
  }
}

export function openAiAutomationInstructions(status?: unknown): string {
  const statusLine = status === undefined
    ? ''
    : '\nCurrent editor status JSON:\n' + JSON.stringify(stripLocalOnlyStatusForProvider(status), null, 2);

  return [
    'You are the AI Edit harness inside GIMPshop Web.',
    'Use a real GIMPshop function call for every image or canvas mutation; never claim pixel edits that a tool did not perform. Prefer editable, non-destructive recipes and commands.',
    'Images and any A1–F6 grid are visual evidence only: they never provide live-canvas coordinates, clicks, selections, masks, or transferable coordinates. For multiple images, before is source, desired-after is intended result, target receives the edit, and reference is inspiration.',
    'The compact catalog is complete, not reduced capability: use describe_tool to read an omitted canonical tool’s exact typed contract, then invoke_tool with that tool and object arguments. For semantic commands: list, preview, then run. For arbitrary edits: validate, apply, or create-and-apply a recipe.',
    'Never supply confirmation or visible-dialog authority in a tool call. A fresh local preview/review UI injects that authority immediately before dispatch; this harness only prepares proposals and does not itself dispatch that UI authority. Use an operator-note rather than pretending an unsupported judgement-heavy edit occurred.',
    'Use get_status to inspect the editor. When no document is open, bootstrap with create_blank_document or create_and_apply_recipe.',
    statusLine,
  ].filter((line) => line.length > 0).join('\n');
}

export function openAiAutomationUserInput(
  instruction: string,
  imageContext?: OpenAiAutomationImageContext | null,
  imageContexts?: OpenAiAutomationImageContext[],
): OpenAiUserInputItem {
  const imageInputs = imageContexts ?? (imageContext ? [imageContext] : []);
  let text = 'Edit instruction:\n' + instruction.trim();
  const content: OpenAiUserInputContentItem[] = [
    {
      text,
      type: 'input_text',
    },
  ];

  imageInputs.forEach((context, index) => {
    if (!context.imageUrl) {
      return;
    }

    // ADR 0033: an inline label is its own ordered text part directly before
    // the image it names, and replaces the legacy metadata descriptor.
    if (context.inlineLabel) {
      content.push({ text: context.inlineLabel, type: 'input_text' });
    }
    content.push({
      detail: context.detail ?? 'low',
      image_url: context.imageUrl,
      type: 'input_image',
    });
    if (context.inlineLabel) {
      return;
    }
    if (imageInputs.length > 1 || context.role || context.visionGrid) {
      const role = context.role ?? 'reference';
      const ordinal = imageInputs
        .slice(0, index + 1)
        .filter((candidate) => (candidate.role ?? 'reference') === role)
        .length;
      const descriptor = {
        index: index + 1,
        label: openAiAutomationProviderImageLabel(role, ordinal),
        role,
        visionGrid: context.visionGrid ? openAiAutomationVisionGridProviderMetadata(context.visionGrid) : null,
      };
      text += '\nVisual image ' + (index + 1).toString() + ' metadata:\n' + JSON.stringify(descriptor);
    }
  });
  content[0] = { text, type: 'input_text' };

  return {
    role: 'user',
    content,
  };
}

export function openAiAutomationCanvasSnapshotEligible(canvas: {
  dataset: { effectComparisonActive?: string };
  height: number;
  width: number;
}): boolean {
  return canvas.width > 0
    && canvas.height > 0
    && canvas.dataset.effectComparisonActive !== 'true';
}

export function captureOpenAiAutomationCanvasSnapshot(
  options: OpenAiAutomationCanvasSnapshotOptions = {},
): OpenAiAutomationImageContext | null {
  const documentRef = options.documentRef ?? (typeof document === 'undefined' ? undefined : document);

  if (!documentRef) {
    return null;
  }

  const canvas = documentRef.querySelector(options.selector ?? OPENAI_AUTOMATION_SNAPSHOT_SELECTOR);

  if (
    !(canvas instanceof HTMLCanvasElement)
    || !openAiAutomationCanvasSnapshotEligible(canvas)
    // The primary compositor snapshot path always captures canonical After.
    // If that path fails during a split comparison, do not silently send an
    // unlabeled half-Before/half-After DOM canvas to the model.
  ) {
    return null;
  }

  const maxEdge = Math.max(64, Math.floor(options.maxEdge ?? OPENAI_AUTOMATION_SNAPSHOT_MAX_EDGE));
  const largestEdge = Math.max(canvas.width, canvas.height);
  const scale = Math.min(1, maxEdge / largestEdge);
  const targetWidth = Math.max(1, Math.round(canvas.width * scale));
  const targetHeight = Math.max(1, Math.round(canvas.height * scale));
  const snapshotCanvas = scale < 1 ? documentRef.createElement('canvas') : canvas;

  if (scale < 1) {
    snapshotCanvas.width = targetWidth;
    snapshotCanvas.height = targetHeight;
    const context = snapshotCanvas.getContext('2d');

    if (!context) {
      return null;
    }

    context.drawImage(canvas, 0, 0, targetWidth, targetHeight);
  }

  try {
    return {
      detail: options.detail ?? 'low',
      imageUrl: snapshotCanvas.toDataURL('image/png'),
      label: dimensionText(targetWidth, targetHeight, '') + ' canvas snapshot',
    };
  } catch {
    return null;
  }
}

export function buildOpenAiAutomationRequest(
  input: OpenAiResponseInputItem[],
  options: Pick<RunOpenAiAutomationInstructionOptions, 'maxOutputTokens' | 'model' | 'status' | 'systemInstructions' | 'toolChoice'>,
  toolDefinitions: readonly OpenAiAutomationFunctionTool[] = openAiAutomationToolDefinitions(),
): OpenAiResponsesRequest {
  return {
    input,
    instructions: options.systemInstructions ?? openAiAutomationInstructions(options.status),
    max_output_tokens: openAiAutomationMaxOutputTokens(options.maxOutputTokens),
    model: options.model?.trim() || OPENAI_AUTOMATION_DEFAULT_MODEL,
    parallel_tool_calls: false,
    store: false,
    tool_choice: options.toolChoice ?? 'auto',
    tools: [...toolDefinitions],
  };
}

export function parseOpenAiAutomationResponse(response: unknown): OpenAiAutomationParsedResponse {
  const root = safeRecord(response);
  const empty = (errors: string[]): OpenAiAutomationParsedResponse => ({
    errors,
    functionCalls: [],
    outputItems: [],
    outputText: '',
    responseId: null,
  });
  if (!root) {
    return empty([PROVIDER_RESPONSE_MALFORMED_ERROR]);
  }

  const status = safeValue(root, 'status');
  const providerError = safeValue(root, 'error');
  const incompleteDetails = safeValue(root, 'incomplete_details');
  if (!status.ok || !providerError.ok || !incompleteDetails.ok) return empty([PROVIDER_RESPONSE_MALFORMED_ERROR]);
  if ((status.value !== undefined && status.value !== 'completed')
    || (providerError.value !== undefined && providerError.value !== null)
    || (incompleteDetails.value !== undefined && incompleteDetails.value !== null)) {
    return empty([PROVIDER_RESPONSE_ENVELOPE_ERROR]);
  }

  const rawOutput = safeValue(root, 'output');
  if (!rawOutput.ok) return empty([PROVIDER_RESPONSE_MALFORMED_ERROR]);
  const output = boundedArray(rawOutput.value);
  if (!output.ok || (rawOutput.value !== undefined && output.items === null) || output.overLimit) {
    return empty([PROVIDER_RESPONSE_MALFORMED_ERROR]);
  }
  const outputItems: unknown[] = [];
  for (const item of output.items ?? []) {
    const normalized = cloneBoundedResponseData(item);
    if (normalized === null && item !== null) return empty([PROVIDER_RESPONSE_MALFORMED_ERROR]);
    const normalizedRecord = safeRecord(normalized);
    if (!normalizedRecord || !validProviderToolName(safeValue(normalizedRecord, 'type').value)) {
      return empty([PROVIDER_RESPONSE_MALFORMED_ERROR]);
    }
    outputItems.push(normalized);
  }
  const errors: string[] = [];
  const functionCalls: OpenAiAutomationFunctionCall[] = [];
  const callIds = new Set<string>();

  outputItems.forEach((item) => {
    const record = safeRecord(item);
    if (!record) return;
    const type = safeValue(record, 'type');
    if (!type.ok) {
      errors.push(PROVIDER_RESPONSE_MALFORMED_ERROR);
      return;
    }
    if (type.value !== 'function_call') return;

    if (!Object.prototype.hasOwnProperty.call(record, 'arguments')) {
      errors.push(PROVIDER_FUNCTION_CALL_MALFORMED_ERROR);
      return;
    }
    const nameValue = safeValue(record, 'name');
    const argumentsValue = safeValue(record, 'arguments');
    const callIdValue = safeValue(record, 'call_id');
    const legacyIdValue = safeValue(record, 'id');

    if (!nameValue.ok || !argumentsValue.ok || !callIdValue.ok || !legacyIdValue.ok) {
      errors.push(PROVIDER_FUNCTION_CALL_MALFORMED_ERROR);
      return;
    }
    const name = nameValue.value;
    const callId = callIdValue.value === undefined ? legacyIdValue.value : callIdValue.value;
    if (!validProviderToolName(name)) {
      errors.push(PROVIDER_FUNCTION_CALL_MALFORMED_ERROR);
      return;
    }
    if (!validProviderCallId(callId)) {
      errors.push(PROVIDER_FUNCTION_CALL_ID_ERROR);
      return;
    }
    if (callIds.has(callId)) {
      errors.push(PROVIDER_FUNCTION_CALL_DUPLICATE_ID_ERROR);
      return;
    }
    callIds.add(callId);

    let parsedArguments: { arguments: Record<string, unknown>; errors: string[] };
    try {
      parsedArguments = parseArguments(argumentsValue.value);
    } catch {
      errors.push(PROVIDER_FUNCTION_CALL_MALFORMED_ERROR);
      return;
    }

    if (parsedArguments.errors.length > 0) {
      errors.push(PROVIDER_FUNCTION_CALL_MALFORMED_ERROR);
      return;
    }

    functionCalls.push({
      arguments: parsedArguments.arguments,
      callId,
      name,
    });
  });

  const topLevelText = safeValue(root, 'output_text');
  const responseId = safeValue(root, 'id');
  if (!topLevelText.ok || !responseId.ok || (typeof topLevelText.value === 'string' && topLevelText.value.length > OPENAI_AUTOMATION_MAX_RESPONSE_TEXT_LENGTH)) {
    return empty([PROVIDER_RESPONSE_MALFORMED_ERROR]);
  }
  if (typeof responseId.value === 'string' && responseId.value.length > OPENAI_AUTOMATION_MAX_PROVIDER_ID_LENGTH) {
    return empty([PROVIDER_RESPONSE_MALFORMED_ERROR]);
  }
  if (errors.length > 0) return empty([...new Set(errors)]);

  const textParts = [
    ...(boundedResponseText(topLevelText.value) ? [boundedResponseText(topLevelText.value) as string] : []),
    ...outputItems.flatMap((item) => collectMessageText(item)),
  ];
  const outputText = [...new Set(textParts)].join('\n').slice(0, OPENAI_AUTOMATION_MAX_RESPONSE_TEXT_LENGTH).trim();

  return {
    errors,
    functionCalls,
    outputItems,
    outputText,
    responseId: asString(responseId.value),
  };
}

function functionOutputItem(call: OpenAiAutomationFunctionCall, result: unknown): OpenAiFunctionCallOutputItem {
  return {
    call_id: call.callId,
    output: stableJson(stripLocalOnlyStatusForProvider(result)),
    type: 'function_call_output',
  };
}

function pluralize(count: number, singular: string, plural: string): string {
  return countNoun(count, singular, plural);
}

function planningToolResult(toolCall: AutomationToolCallAdapterResult): Record<string, unknown> {
  const validationErrors = toolCall.validation.ok
    ? []
    : toolCall.validation.errors.slice(0, 8);

  return {
    agentCommand: toolCall.agentCommand,
    // Planning-only callers still need the real validation outcome. Reporting
    // success here made an invalid command look accepted to the next provider
    // round, preventing a useful correction loop.
    ok: toolCall.validation.ok,
    planned: true,
    validation: toolCall.validation,
    validationErrors,
  };
}

/** Keep lazy schema discovery in-process; never route it through get-manifest. */
function describeToolResult(call: OpenAiAutomationFunctionCall): Record<string, unknown> | null {
  if (call.name !== 'gimpshop_describe_tool') return null;
  const requested = typeof call.arguments.tool === 'string' ? automationCanonicalToolName(call.arguments.tool) : '';
  const definition = automationFullToolDefinitions().find((tool) => automationCanonicalToolName(tool.name) === requested);
  return definition ? { contract: { description: definition.description, name: requested, parameters: definition.parameters }, ok: true, readOnly: true } : { ok: false, readOnly: true };
}

export async function runOpenAiAutomationInstruction(
  options: RunOpenAiAutomationInstructionOptions,
): Promise<OpenAiAutomationRunResult> {
  const maxRounds = Math.max(1, Math.min(options.maxRounds ?? 4, 8));
  const activity = (stage: OpenAiAutomationActivityStage, round = 0) => options.onActivity?.({ maxRounds, round, stage });
  activity('preparing');
  const imageContexts = options.imageContexts ?? (options.imageContext ? [options.imageContext] : []);
  const imageContextIncluded = imageContexts.length > 0;
  const maxRepairAttempts = typeof options.maxRepairAttempts === 'number' && Number.isFinite(options.maxRepairAttempts)
    ? Math.max(0, Math.floor(options.maxRepairAttempts))
    : null;
  let repairAttempts = 0;
  let statelessRepair = false;
  const canRepair = () => maxRepairAttempts === null || repairAttempts < maxRepairAttempts;
  let input: OpenAiResponseInputItem[] = [openAiAutomationUserInput(options.instruction, null, imageContexts)];
  const replaceInitialUserInstructionForFollowUp = (suffix = '') => {
    const instruction = (options.followUpInstruction?.trim() || options.instruction)
      + (suffix.length > 0 ? '\n\n' + suffix : '');
    input[0] = openAiAutomationUserInput(instruction, null, imageContexts);
  };
  const executions: OpenAiAutomationCommandExecution[] = [];
  const responseIds: string[] = [];
  let outputText = '';

  for (let round = 0; round < maxRounds; round += 1) {
    const roundNumber = round + 1;
    const selectorContext: OpenAiAutomationToolDefinitionSelectorContext = {
      previouslyCalledToolNames: executions.map((execution) => execution.toolCall.name),
      round,
      statelessRepair,
    };
    const toolDefinitions: readonly AutomationFunctionToolDefinition[] = options.toolDefinitionSelector
      ? options.toolDefinitionSelector(selectorContext)
      : automationToolDefinitionsForRound(selectorContext.round, selectorContext.previouslyCalledToolNames);
    activity('request-sent', roundNumber);
    let rawResponse: unknown;
    try {
      rawResponse = await options.respond(buildOpenAiAutomationRequest(input, options, toolDefinitions));
    } catch (error) {
      activity('failed', roundNumber);
      throw error;
    }
    activity('provider-response', roundNumber);
    const parsed = parseOpenAiAutomationResponse(rawResponse);

    if (parsed.errors.length > 0) {
      activity('failed', roundNumber);
      throw new OpenAiAutomationInvalidPlanError(parsed.errors.join('\n'));
    }

    if (options.requireSingleFunctionCallPerResponse && parsed.functionCalls.length > 1) {
      activity('failed', roundNumber);
      throw new OpenAiAutomationInvalidPlanError('Automation response returned more than one function call in a single response.');
    }

    if (parsed.responseId) {
      responseIds.push(parsed.responseId);
    }

    if (options.rejectOutputTextWithFunctionCalls && parsed.functionCalls.length > 0 && parsed.outputText.trim().length > 0) {
      activity('failed', roundNumber);
      throw new OpenAiAutomationInvalidPlanError('Closed profile received provider prose with a function call.');
    }

    const missingFunctionCallRetryInstruction = options.missingFunctionCallRetryInstruction?.trim() ?? '';
    if (
      parsed.functionCalls.length === 0
      && executions.length === 0
      && missingFunctionCallRetryInstruction.length > 0
      && round + 1 < maxRounds
      && canRepair()
    ) {
      input = [openAiAutomationUserInput(options.instruction, null, imageContexts)];
      replaceInitialUserInstructionForFollowUp('Fixed final-round correction:\n' + missingFunctionCallRetryInstruction);
      repairAttempts += 1;
      statelessRepair = false;
      activity('correction', roundNumber);
      continue;
    }

    const decisions = options.terminalFunctionCallDecision
      ? parsed.functionCalls.map((call) => ({ call, decision: options.terminalFunctionCallDecision?.(call) }))
      : [];
    if (decisions.some((entry) => entry.decision === 'rejected')) {
      activity('failed', roundNumber);
      throw new OpenAiAutomationInvalidPlanError('OpenAI returned an invalid terminal planning outcome.');
    }
    const retryable = decisions.find((entry) => typeof entry.decision === 'object');
    if (retryable) {
      const retryDecision = retryable.decision as { retryableInvalidResult: unknown; stateless?: boolean; correctionInstruction?: string };
      const acceptsRetryAfterExecutions = executions.length > 0
        && options.mayRetryTerminalFunctionCallAfterExecutions?.({ executions, terminalFunctionCall: retryable.call }) === true;
      if (parsed.functionCalls.length !== 1 || (executions.length !== 0 && !acceptsRetryAfterExecutions) || round + 1 >= maxRounds || !canRepair()) {
        activity('failed', roundNumber);
        throw new OpenAiAutomationInvalidPlanError('OpenAI returned an invalid terminal planning outcome.');
      }
      if (retryDecision.stateless === true) {
        // A rejected call is untrusted: never echo its output, arguments, IDs,
        // or prose into the next provider request.
        const correction = retryDecision.correctionInstruction?.trim();
        input = [openAiAutomationUserInput(options.instruction + (correction ? '\n\nFixed final-round correction:\n' + correction : ''), null, imageContexts)];
        statelessRepair = true;
      } else {
        outputText = parsed.outputText || outputText;
        input.push(...parsed.outputItems);
        input.push(functionOutputItem(retryable.call, retryDecision.retryableInvalidResult));
        replaceInitialUserInstructionForFollowUp();
        statelessRepair = false;
      }
      repairAttempts += 1;
      activity('correction', roundNumber);
      continue;
    }
    outputText = parsed.outputText || outputText;
    input.push(...parsed.outputItems);
    const terminalCalls = options.isTerminalFunctionCall || options.terminalFunctionCallDecision
      ? parsed.functionCalls.filter((call, index) => decisions[index]?.decision === 'accepted' || options.isTerminalFunctionCall?.(call))
      : [];
    if (terminalCalls.length > 0) {
      const terminalFunctionCall = terminalCalls[0];
      const acceptsAfterExecutions = executions.length > 0
        && terminalFunctionCall !== undefined
        && options.mayAcceptTerminalFunctionCallAfterExecutions?.({ executions, terminalFunctionCall }) === true;
      if (terminalCalls.length !== 1 || parsed.functionCalls.length !== 1 || (executions.length > 0 && !acceptsAfterExecutions)) {
        throw new OpenAiAutomationInvalidPlanError('OpenAI returned an ambiguous terminal planning outcome.');
      }
      activity('plan-validated', roundNumber);
      return {
        executions,
        imageContextIncluded,
        model: options.model?.trim() || OPENAI_AUTOMATION_DEFAULT_MODEL,
        outputText,
        responseIds,
        rounds: round + 1,
        terminalFunctionCall,
        toolCallCount: executions.length,
      };
    }

    if (parsed.functionCalls.length === 0) {
      if (executions.length === 0) {
        activity('failed', roundNumber);
        throw new OpenAiAutomationInvalidPlanError('OpenAI did not return an automation tool call.');
      }

      return {
        executions,
        imageContextIncluded,
        model: options.model?.trim() || OPENAI_AUTOMATION_DEFAULT_MODEL,
        outputText,
        responseIds,
        rounds: round + 1,
        toolCallCount: executions.length,
      };
    }

    for (const call of parsed.functionCalls) {
      activity('validating', roundNumber);
      if (!toolDefinitions.some((definition) => definition.name === call.name)) {
        throw new OpenAiAutomationInvalidPlanError(PROVIDER_FUNCTION_CALL_UNAVAILABLE_ERROR);
      }

      const callConversion = options.convertToolCall ? options.convertToolCall(call) : { errors: [], toolCall: call };
      if (!callConversion.toolCall) {
        throw new OpenAiAutomationInvalidPlanError(callConversion.errors.join('\n') || 'OpenAI returned an invalid closed tool call.');
      }
      const converted = automationToolCallToAgentCommand(callConversion.toolCall);

      if (!converted.result) {
        throw new OpenAiAutomationInvalidPlanError(converted.errors.join('\n') || `OpenAI returned an unsupported ${APP_SHORT_NAME} tool call.`);
      }
      if (callConversion.errors.length > 0) {
        const validationErrors = [...new Set([...callConversion.errors.slice(0, 8), ...converted.result.validation.errors])];
        converted.result.validation = {
          ...converted.result.validation,
          errors: validationErrors,
          ok: false,
          summary: 'Closed provider DTO is invalid.',
        };
      }

      const described = options.describeToolCall ? options.describeToolCall(call) : describeToolResult(call);
      const executionResult = described ?? (options.executeToolCall
        ? await options.executeToolCall(converted.result, call)
        : planningToolResult(converted.result));

      const execution: OpenAiAutomationCommandExecution = {
        agentCommand: converted.result.agentCommand,
        agentCommandJson: converted.result.agentCommandJson,
        capability: converted.result.capability,
        result: executionResult,
        toolCall: call,
      };
      executions.push(execution);
      input.push(functionOutputItem(call, executionResult));

      if (options.shouldStopAfterToolExecution?.({
        execution,
        executions,
        round: round + 1,
      })) {
        activity('plan-validated', roundNumber);
        return {
          executions,
          imageContextIncluded,
          model: options.model?.trim() || OPENAI_AUTOMATION_DEFAULT_MODEL,
          outputText,
          responseIds,
          rounds: round + 1,
          toolCallCount: executions.length,
        };
      }
    }

    const lastExecution = executions[executions.length - 1];
    if (round + 1 < maxRounds && lastExecution && options.isRetryableToolExecution?.({
      execution: lastExecution,
      executions,
      round: round + 1,
    })) {
      if (!canRepair()) {
        activity('failed', roundNumber);
        throw new OpenAiAutomationInvalidPlanError('OpenAI exhausted the closed planning repair budget.');
      }
      repairAttempts += 1;
      activity('correction', roundNumber);
    }

    if (round + 1 < maxRounds && options.followUpInstruction?.trim()) {
      replaceInitialUserInstructionForFollowUp();
    }

    // Responses calls are stateless because this harness deliberately does
    // not create a provider-side session/cache. Every follow-up request must
    // therefore retain the original image-bearing user turn, including its
    // ordered role and vision-grid metadata.
  }

  if (executions.length === 0) {
    throw new OpenAiAutomationInvalidPlanError('OpenAI did not return an automation tool call within ' + pluralize(maxRounds, 'round', 'rounds') + '.');
  }

  throw new OpenAiAutomationIncompleteRunError(
    'OpenAI edit reached the max round limit after executing '
    + pluralize(executions.length, 'tool call', 'tool calls')
    + '. Increase maxRounds or inspect the current document before treating the run as complete.',
    {
      executions,
      imageContextIncluded,
      model: options.model?.trim() || OPENAI_AUTOMATION_DEFAULT_MODEL,
      outputText,
      responseIds,
      rounds: maxRounds,
      toolCallCount: executions.length,
    },
  );
}

function automationResultDetail(value: unknown): { error?: string; id: string; ok: boolean; result?: unknown } | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.ok !== 'boolean') {
    return null;
  }

  return {
    error: typeof value.error === 'string' ? value.error : undefined,
    id: value.id,
    ok: value.ok,
    result: value.result,
  };
}

function commandEventId(command: Record<string, unknown>): string {
  const commandName = typeof command.command === 'string' ? command.command : 'command';

  return 'openai-harness-' + commandName + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
}

export function executeAutomationAgentCommandInBrowser(
  adapterResult: AutomationToolCallAdapterResult,
  options: { timeoutMs?: number; windowRef?: Window } = {},
): Promise<unknown> {
  const windowRef = options.windowRef ?? (typeof window === 'undefined' ? undefined : window);

  if (!windowRef) {
    return Promise.reject(new Error('Automation browser command execution requires a window.'));
  }

  const targetWindow = windowRef;
  const id = commandEventId(adapterResult.agentCommand);
  const detail = {
    id,
    ...adapterResult.agentCommand,
  };

  return new Promise((resolve, reject) => {
    const timeout = targetWindow.setTimeout(() => {
      targetWindow.removeEventListener(AUTOMATION_RESULT_EVENT, handleResult);
      reject(new Error('Automation command timed out.'));
    }, options.timeoutMs ?? 60000);

    function handleResult(event: Event): void {
      if (!(event instanceof CustomEvent)) {
        return;
      }

      const result = automationResultDetail(event.detail);

      if (!result || result.id !== id) {
        return;
      }

      targetWindow.clearTimeout(timeout);
      targetWindow.removeEventListener(AUTOMATION_RESULT_EVENT, handleResult);

      if (!result.ok) {
        reject(new Error(result.error ?? 'Automation command failed.'));
        return;
      }

      resolve(result.result);
    }

    targetWindow.addEventListener(AUTOMATION_RESULT_EVENT, handleResult);
    targetWindow.dispatchEvent(new CustomEvent(AUTOMATION_COMMAND_EVENT, { detail }));
  });
}

export function openAiAutomationRunResultText(result: OpenAiAutomationRunResult): string {
  return JSON.stringify({
    imageContextIncluded: result.imageContextIncluded,
    model: result.model,
    mutationProofs: openAiAutomationMutationProofs(result),
    outputText: result.outputText,
    responseIds: result.responseIds,
    rounds: result.rounds,
    toolCallCount: result.toolCallCount,
    tools: result.executions.map((execution) => ({
      command: execution.capability?.command ?? execution.agentCommand.command,
      result: execution.result,
      tool: execution.toolCall.name,
    })),
  }, null, 2);
}

export function openAiAutomationExecutionSummaries(result: OpenAiAutomationRunResult): OpenAiAutomationExecutionSummary[] {
  return result.executions.map((execution) => ({
    command: execution.capability?.command ?? commandName(execution.agentCommand),
    stepLabels: executionStepLabels(execution),
    tool: execution.toolCall.name,
  }));
}

export function openAiAutomationMutationProofs(result: OpenAiAutomationRunResult): OpenAiAutomationMutationProof[] {
  return result.executions.map((execution) => {
    const runResult = automationRunResultLike(execution.result);
    const fallbackStepLabels = executionStepLabels(execution);
    const stepLabels = runResult?.stepLabels.length ? runResult.stepLabels : fallbackStepLabels;
    const ok = booleanFromRecord(execution.result, 'ok');
    const plannedOnly = booleanFromRecord(execution.result, 'planned') === true;
    const proofValidationOk = validationOk(execution.result);
    const ranStepCount = runResult?.ranStepCount ?? (ok === false || plannedOnly ? 0 : stepLabels.length);
    const stepCount = runResult?.stepCount ?? stepLabels.length;

    return {
      applied: ok !== false
        && proofValidationOk !== false
        && runResult?.mutationVerified !== false
        && ranStepCount > 0,
      appliedOutcomeCount: runResult?.appliedOutcomeCount ?? 0,
      command: execution.capability?.command ?? commandName(execution.agentCommand),
      documentRevisionAfter: runResult?.documentRevisionAfter ?? null,
      documentRevisionBefore: runResult?.documentRevisionBefore ?? null,
      documentName: runResult?.documentName ?? statusDocumentName(execution.result),
      exportFiles: runResult?.exportFiles ?? [],
      mutationVerified: runResult?.mutationVerified ?? null,
      ok,
      outcomeCount: runResult?.outcomeCount ?? 0,
      ranStepCount,
      statusHasDocument: statusHasDocument(execution.result),
      stepCount,
      stepLabels,
      tool: execution.toolCall.name,
      validationOk: proofValidationOk,
    };
  });
}

export function openAiAutomationRunVerificationState(
  result: OpenAiAutomationRunResult,
): 'failed' | 'unverified' | 'verified' {
  const proofs = openAiAutomationMutationProofs(result).filter((proof) => (
    proof.stepCount > 0 || proof.outcomeCount > 0 || proof.mutationVerified !== null
  ));

  if (proofs.length === 0) {
    return 'unverified';
  }

  return proofs.every((proof) => proof.applied) ? 'verified' : 'failed';
}

export function openAiAutomationRunSummaryText(result: OpenAiAutomationRunResult): string {
  const responseIds = result.responseIds.length > 0 ? result.responseIds.join(', ') : 'none';
  const mutationProofs = openAiAutomationMutationProofs(result);
  const appliedProofCount = mutationProofs.filter((proof) => proof.applied).length;
  const lines = [
    'OpenAI AI Edit',
    '- Model: ' + result.model,
    '- Responses: ' + responseIds,
    '- Rounds: ' + result.rounds.toString(),
    '- Tool calls: ' + result.toolCallCount.toString(),
    '- Image context: ' + (result.imageContextIncluded ? 'included' : 'not included'),
    '- Mutation proofs: ' + appliedProofCount.toString() + '/' + mutationProofs.length.toString() + ' applied',
  ];

  openAiAutomationExecutionSummaries(result).forEach((summary, index) => {
    const proof = mutationProofs[index];

    lines.push('');
    lines.push((index + 1).toString() + '. ' + arrowText(summary.tool, summary.command));

    summary.stepLabels.forEach((label, stepIndex) => {
      lines.push('   ' + (stepIndex + 1).toString() + '. ' + label);
    });

    if (proof) {
      const proofParts = [
        proof.applied ? 'applied' : 'not proven',
        'steps ran ' + proof.ranStepCount.toString() + '/' + proof.stepCount.toString(),
      ];

      if (proof.documentName) {
        proofParts.push('document ' + proof.documentName);
      }

      if (proof.validationOk !== null) {
        proofParts.push('validation ' + (proof.validationOk ? 'ok' : 'failed'));
      }

      if (proof.mutationVerified !== null) {
        proofParts.push('mutation ' + (proof.mutationVerified ? 'verified' : 'not verified'));
      }

      if (proof.documentRevisionBefore !== null && proof.documentRevisionAfter !== null) {
        proofParts.push('revision ' + arrowText(proof.documentRevisionBefore.toString(), proof.documentRevisionAfter.toString()));
      }

      if (proof.exportFiles.length > 0) {
        proofParts.push('exports ' + proof.exportFiles.join(', '));
      }

      lines.push('   Proof: ' + proofParts.join('; '));
    }
  });

  if (result.outputText.trim().length > 0) {
    lines.push('');
    lines.push('Assistant: ' + result.outputText.trim());
  }

  return lines.join('\n');
}
