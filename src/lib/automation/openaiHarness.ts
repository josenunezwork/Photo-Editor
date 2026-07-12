import { AUTOMATION_COMMAND_EVENT, AUTOMATION_RESULT_EVENT } from './bridge';
import {
  automationApiToolDefinitions,
  automationLlmPrompt,
  automationRecipeStepLabel,
  parseAutomationRecipeJson,
} from './recipes';
import {
  automationToolCallToAgentCommand,
  type AutomationToolCall,
  type AutomationToolCallAdapterResult,
} from './toolCalls';

export const OPENAI_AUTOMATION_DEFAULT_ENDPOINT = 'https://api.openai.com/v1/responses';
export const OPENAI_AUTOMATION_DEFAULT_MODEL = 'gpt-5-mini';
export const OPENAI_AUTOMATION_API_KEY_SESSION_STORAGE_KEY = 'gimpshop:openaiAutomationApiKey';
export const OPENAI_AUTOMATION_MODEL_STORAGE_KEY = 'gimpshop:openaiAutomationModel';
export const OPENAI_AUTOMATION_SNAPSHOT_SELECTOR = '#canvas-workspace canvas';
export const OPENAI_AUTOMATION_SNAPSHOT_MAX_EDGE = 768;

export type OpenAiAutomationImageDetail = 'auto' | 'high' | 'low';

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
}

export class OpenAiAutomationIncompleteRunError extends Error {
  readonly result: OpenAiAutomationRunResult;

  constructor(message: string, result: OpenAiAutomationRunResult) {
    super(message);
    this.name = 'OpenAiAutomationIncompleteRunError';
    this.result = result;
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

export interface RunOpenAiAutomationInstructionOptions {
  apiKey: string;
  endpoint?: string;
  executeToolCall?: (toolCall: AutomationToolCallAdapterResult, source: OpenAiAutomationFunctionCall) => Promise<unknown>;
  fetcher?: typeof fetch;
  imageContext?: OpenAiAutomationImageContext | null;
  instruction: string;
  maxRounds?: number;
  model?: string;
  signal?: AbortSignal;
  status?: unknown;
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

interface OpenAiResponsesRequest {
  input: OpenAiResponseInputItem[];
  instructions: string;
  max_output_tokens: number;
  model: string;
  parallel_tool_calls: false;
  store: false;
  tool_choice: 'auto';
  tools: OpenAiAutomationFunctionTool[];
}

export interface OpenAiAutomationCanvasSnapshotOptions {
  detail?: OpenAiAutomationImageDetail;
  documentRef?: Document;
  maxEdge?: number;
  selector?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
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

function recordsDiffer(before: unknown, after: unknown): boolean {
  try {
    return JSON.stringify(before) !== JSON.stringify(after);
  } catch {
    return false;
  }
}

function editorCommandRunResultLike(candidate: Record<string, unknown>): AutomationRunResultLike | null {
  const command = isRecord(candidate.command) ? candidate.command : null;
  const receipt = isRecord(candidate.receipt) ? candidate.receipt : null;
  const outcome = candidate.outcome;

  if (!command || (outcome !== 'completed' && outcome !== 'invoked' && outcome !== 'opened-ui')) {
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
  const stateChanged = recordsDiffer(candidate.statusBefore, candidate.status);
  const mutationExpected = receipt?.sideEffect === 'document'
    || sideEffect === 'reversible-edit'
    || sideEffect === 'destructive';
  const mutationVerified = !mutationExpected
    ? null
    : explicitNoOp || outcome === 'opened-ui'
      ? false
      : receipt?.sideEffect === 'document' && hasRevisionPair
        ? documentRevisionBefore !== documentRevisionAfter
        : stateChanged;
  const ranStepCount = !mutationExpected || explicitNoOp || outcome === 'opened-ui' ? 0 : 1;
  const status = isRecord(candidate.status) ? candidate.status : null;
  const documentValue = status && isRecord(status.document) ? status.document : null;

  return {
    appliedOutcomeCount: mutationExpected && receipt?.status === 'applied' ? 1 : 0,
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

function responseErrorText(status: number, statusText: string, body: string): string {
  const cleanBody = body.trim();

  return 'OpenAI request failed: ' + status.toString() + ' ' + statusText + (cleanBody.length > 0 ? ' - ' + cleanBody : '');
}

function redactOpenAiTransportMessage(value: string): string {
  return value
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, 'sk-...redacted')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer ...redacted');
}

function transportErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const cleanMessage = redactOpenAiTransportMessage(message.trim());

  return 'OpenAI request could not reach the Responses API. Check browser/network access, CORS policy, endpoint availability, and the selected model before retrying.'
    + (cleanMessage.length > 0 ? ' Original transport error: ' + cleanMessage : '');
}

function isAbortError(error: unknown): boolean {
  return isRecord(error) && error.name === 'AbortError';
}

function parseArguments(value: unknown): { arguments: Record<string, unknown>; errors: string[] } {
  if (value === undefined) {
    return { arguments: {}, errors: [] };
  }

  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as unknown;

      if (isRecord(parsed)) {
        return { arguments: parsed, errors: [] };
      }

      return { arguments: {}, errors: ['OpenAI function_call arguments must parse to an object.'] };
    } catch (error) {
      return {
        arguments: {},
        errors: [error instanceof Error ? error.message : 'OpenAI function_call arguments could not be parsed.'],
      };
    }
  }

  if (isRecord(value)) {
    return { arguments: value, errors: [] };
  }

  return { arguments: {}, errors: ['OpenAI function_call arguments must be an object or JSON object string.'] };
}

function collectMessageText(item: unknown): string[] {
  if (!isRecord(item)) {
    return [];
  }

  if (typeof item.text === 'string') {
    return [item.text];
  }

  if (typeof item.output_text === 'string') {
    return [item.output_text];
  }

  if (Array.isArray(item.content)) {
    return item.content.flatMap((content) => collectMessageText(content));
  }

  return [];
}

export function openAiAutomationToolDefinitions(): OpenAiAutomationFunctionTool[] {
  return automationApiToolDefinitions().map((tool) => ({
    description: tool.description,
    name: tool.name,
    parameters: tool.parameters,
    strict: false,
    type: 'function',
  }));
}

export function openAiAutomationInstructions(status?: unknown): string {
  const statusLine = status === undefined
    ? ''
    : '\nCurrent editor status JSON:\n' + JSON.stringify(status, null, 2);

  return [
    'You are the AI Edit harness inside GIMPshop Web.',
    'Use the provided OpenAI function tools to inspect and edit the active browser photo-editing document.',
    'For any user request that asks to change the image or canvas, call at least one GIMPshop function tool.',
    'When an editor snapshot image is attached, use it as visual context for choosing a plausible editable recipe or command sequence.',
    'For capabilities outside the compact recipe tools, call list_editor_commands, preview the chosen semantic command id, and only then call run_editor_command.',
    'Never set confirmed or allowUi speculatively: confirmed is for a user-approved destructive or external action, and allowUi is only for a visible dialog a human can finish.',
    'Prefer editable, non-destructive automation: apply-photo-action steps for real image edits, look presets, text layers, layer style presets, text style presets, colors, canvas resize, and export steps.',
    'If the user asks for a judgement-heavy operation that is not represented by the tool schema, use an operator-note inside a recipe rather than pretending pixels were edited.',
    'When no document is open, bootstrap with create_blank_document or create_and_apply_recipe instead of asking the user for clarification.',
    automationLlmPrompt(),
    statusLine,
  ].filter((line) => line.length > 0).join('\n');
}

export function openAiAutomationUserInput(
  instruction: string,
  imageContext?: OpenAiAutomationImageContext | null,
): OpenAiUserInputItem {
  const content: OpenAiUserInputContentItem[] = [
    {
      text: 'Edit instruction:\n' + instruction.trim(),
      type: 'input_text',
    },
  ];

  if (imageContext?.imageUrl) {
    content.push({
      detail: imageContext.detail ?? 'low',
      image_url: imageContext.imageUrl,
      type: 'input_image',
    });
  }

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
      label: targetWidth.toString() + 'x' + targetHeight.toString() + ' canvas snapshot',
    };
  } catch {
    return null;
  }
}

export function buildOpenAiAutomationRequest(
  input: OpenAiResponseInputItem[],
  options: Pick<RunOpenAiAutomationInstructionOptions, 'model' | 'status'>,
): OpenAiResponsesRequest {
  return {
    input,
    instructions: openAiAutomationInstructions(options.status),
    max_output_tokens: 4096,
    model: options.model?.trim() || OPENAI_AUTOMATION_DEFAULT_MODEL,
    parallel_tool_calls: false,
    store: false,
    tool_choice: 'auto',
    tools: openAiAutomationToolDefinitions(),
  };
}

export function parseOpenAiAutomationResponse(response: unknown): OpenAiAutomationParsedResponse {
  if (!isRecord(response)) {
    return {
      errors: ['OpenAI response must be an object.'],
      functionCalls: [],
      outputItems: [],
      outputText: '',
      responseId: null,
    };
  }

  const outputItems = Array.isArray(response.output) ? response.output : [];
  const errors: string[] = [];
  const functionCalls: OpenAiAutomationFunctionCall[] = [];

  outputItems.forEach((item, index) => {
    if (!isRecord(item) || item.type !== 'function_call') {
      return;
    }

    const name = asString(item.name);

    if (!name || name.trim().length === 0) {
      errors.push('OpenAI function_call at output[' + index.toString() + '] is missing a name.');
      return;
    }

    const parsedArguments = parseArguments(item.arguments);

    errors.push(...parsedArguments.errors.map((error) => 'OpenAI function_call ' + name + ': ' + error));

    if (parsedArguments.errors.length > 0) {
      return;
    }

    const callId = asString(item.call_id) ?? asString(item.id) ?? name + '-' + index.toString();

    functionCalls.push({
      arguments: parsedArguments.arguments,
      callId,
      name,
    });
  });

  const outputText = typeof response.output_text === 'string'
    ? response.output_text
    : outputItems.flatMap((item) => collectMessageText(item)).join('\n').trim();

  return {
    errors,
    functionCalls,
    outputItems,
    outputText,
    responseId: asString(response.id),
  };
}

async function createOpenAiResponse(
  input: OpenAiResponseInputItem[],
  options: RunOpenAiAutomationInstructionOptions,
): Promise<unknown> {
  const fetcher = options.fetcher ?? globalThis.fetch;

  if (!fetcher) {
    throw new Error('This browser does not expose fetch.');
  }

  const apiKey = options.apiKey.trim();

  if (apiKey.length === 0) {
    throw new Error('OpenAI API key is required.');
  }

  const request = buildOpenAiAutomationRequest(input, options);
  let response: Response;

  try {
    response = await fetcher(options.endpoint ?? OPENAI_AUTOMATION_DEFAULT_ENDPOINT, {
      body: JSON.stringify(request),
      headers: {
        Authorization: 'Bearer ' + apiKey,
        'Content-Type': 'application/json',
      },
      method: 'POST',
      signal: options.signal,
    });
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }

    throw new Error(transportErrorMessage(error));
  }

  if (!response.ok) {
    throw new Error(responseErrorText(response.status, response.statusText, await response.text()));
  }

  return response.json() as Promise<unknown>;
}

function functionOutputItem(call: OpenAiAutomationFunctionCall, result: unknown): OpenAiFunctionCallOutputItem {
  return {
    call_id: call.callId,
    output: stableJson(result),
    type: 'function_call_output',
  };
}

function pluralize(count: number, singular: string, plural: string): string {
  return count.toString() + ' ' + (count === 1 ? singular : plural);
}

export async function runOpenAiAutomationInstruction(
  options: RunOpenAiAutomationInstructionOptions,
): Promise<OpenAiAutomationRunResult> {
  const maxRounds = Math.max(1, Math.min(options.maxRounds ?? 4, 8));
  const imageContext = options.imageContext ?? null;
  const input: OpenAiResponseInputItem[] = [openAiAutomationUserInput(options.instruction, imageContext)];
  const executions: OpenAiAutomationCommandExecution[] = [];
  const responseIds: string[] = [];
  let outputText = '';

  for (let round = 0; round < maxRounds; round += 1) {
    const rawResponse = await createOpenAiResponse(input, options);
    const parsed = parseOpenAiAutomationResponse(rawResponse);

    if (parsed.responseId) {
      responseIds.push(parsed.responseId);
    }

    if (parsed.errors.length > 0) {
      throw new Error(parsed.errors.join('\n'));
    }

    outputText = parsed.outputText || outputText;
    input.push(...parsed.outputItems);

    if (parsed.functionCalls.length === 0) {
      if (executions.length === 0) {
        throw new Error('OpenAI did not return an automation tool call.');
      }

      return {
        executions,
        imageContextIncluded: imageContext !== null,
        model: options.model?.trim() || OPENAI_AUTOMATION_DEFAULT_MODEL,
        outputText,
        responseIds,
        rounds: round + 1,
        toolCallCount: executions.length,
      };
    }

    for (const call of parsed.functionCalls) {
      const converted = automationToolCallToAgentCommand(call);

      if (!converted.result) {
        throw new Error(converted.errors.join('\n') || 'OpenAI returned an unsupported GIMPshop tool call.');
      }

      const executionResult = options.executeToolCall
        ? await options.executeToolCall(converted.result, call)
        : { agentCommand: converted.result.agentCommand, ok: true, validation: converted.result.validation };

      executions.push({
        agentCommand: converted.result.agentCommand,
        agentCommandJson: converted.result.agentCommandJson,
        capability: converted.result.capability,
        result: executionResult,
        toolCall: call,
      });
      input.push(functionOutputItem(call, executionResult));
    }
  }

  if (executions.length === 0) {
    throw new Error('OpenAI did not return an automation tool call within ' + pluralize(maxRounds, 'round', 'rounds') + '.');
  }

  throw new OpenAiAutomationIncompleteRunError(
    'OpenAI edit reached the max round limit after executing '
    + pluralize(executions.length, 'tool call', 'tool calls')
    + '. Increase maxRounds or inspect the current document before treating the run as complete.',
    {
      executions,
      imageContextIncluded: imageContext !== null,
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
    const proofValidationOk = validationOk(execution.result);
    const ranStepCount = runResult?.ranStepCount ?? (ok === false ? 0 : stepLabels.length);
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
    lines.push((index + 1).toString() + '. ' + summary.tool + ' -> ' + summary.command);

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
        proofParts.push('revision ' + proof.documentRevisionBefore.toString() + ' -> ' + proof.documentRevisionAfter.toString());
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
