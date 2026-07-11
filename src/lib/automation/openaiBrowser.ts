import {
  OPENAI_AUTOMATION_BROWSER_RUN_EVENT,
} from './bridge';
import {
  OPENAI_AUTOMATION_DEFAULT_MODEL,
  OPENAI_AUTOMATION_SNAPSHOT_MAX_EDGE,
  captureOpenAiAutomationCanvasSnapshot,
  executeAutomationAgentCommandInBrowser,
  runOpenAiAutomationInstruction,
  type OpenAiAutomationImageContext,
  type OpenAiAutomationImageDetail,
  type OpenAiAutomationRunResult,
  type RunOpenAiAutomationInstructionOptions,
} from './openaiHarness';
import {
  mockOpenAiAutomationEditFetcher,
  mockOpenAiAutomationSmokeFetcher,
  openAiAutomationSmokeInstruction,
} from './openaiSmoke';
import type { AutomationPhotoActionId } from './recipes';

export { OPENAI_AUTOMATION_BROWSER_RUN_EVENT } from './bridge';

export type OpenAiAutomationBrowserRunSource = 'live' | 'live-smoke' | 'mock';

export interface OpenAiAutomationCompositeSnapshot {
  dataUrl: string;
  height: number;
  width: number;
}

export interface OpenAiAutomationCompositeSnapshotRequest {
  background?: 'transparent' | 'white' | 'black';
  maxEdge?: number;
}

export type OpenAiAutomationSnapshotComposite = (
  request?: OpenAiAutomationCompositeSnapshotRequest,
) => Promise<OpenAiAutomationCompositeSnapshot | null>;

export type OpenAiAutomationCanvasSnapshotCapture = (options?: {
  detail?: OpenAiAutomationImageDetail;
  maxEdge?: number;
}) => OpenAiAutomationImageContext | null;

export type OpenAiAutomationBrowserExecuteToolCall = NonNullable<RunOpenAiAutomationInstructionOptions['executeToolCall']>;
export type OpenAiAutomationDocumentState = boolean | (() => boolean);
export type OpenAiAutomationImageContextSource = 'canvas' | 'compositor' | 'disabled' | 'none';

export interface OpenAiAutomationImageContextResolution {
  context: OpenAiAutomationImageContext | null;
  error: string | null;
  source: OpenAiAutomationImageContextSource;
}

export interface ResolveOpenAiAutomationImageContextOptions {
  captureCanvasSnapshot?: OpenAiAutomationCanvasSnapshotCapture;
  detail?: OpenAiAutomationImageDetail;
  hasDocument?: boolean;
  includeImageContext?: boolean;
  maxEdge?: number;
  snapshotComposite?: OpenAiAutomationSnapshotComposite | null;
}

export interface OpenAiAutomationBrowserRunResult {
  imageContext: OpenAiAutomationImageContext | null;
  imageContextError: string | null;
  imageContextSource: OpenAiAutomationImageContextSource;
  result: OpenAiAutomationRunResult;
}

export interface OpenAiAutomationBrowserRunEventDetail extends OpenAiAutomationBrowserRunResult {
  instruction: string;
  model: string;
  source: OpenAiAutomationBrowserRunSource;
  sourceImageName?: string | null;
}

export interface RunOpenAiAutomationBrowserEditOptions
  extends Pick<RunOpenAiAutomationInstructionOptions, 'apiKey' | 'endpoint' | 'fetcher' | 'instruction' | 'maxRounds' | 'model' | 'signal'> {
  captureCanvasSnapshot?: OpenAiAutomationCanvasSnapshotCapture;
  commandTimeoutMs?: number;
  executeToolCall?: OpenAiAutomationBrowserExecuteToolCall;
  getStatus: () => unknown;
  hasDocument?: OpenAiAutomationDocumentState;
  includeImageContext?: boolean;
  snapshotComposite?: OpenAiAutomationSnapshotComposite | null;
  windowRef?: Window;
}

export interface RunOpenAiAutomationBrowserMockSmokeOptions
  extends Omit<RunOpenAiAutomationBrowserEditOptions, 'apiKey' | 'instruction' | 'maxRounds'> {
  action?: AutomationPhotoActionId;
  createDocument?: () => void;
  instruction?: string;
  maxRounds?: number;
}

export interface RunOpenAiAutomationBrowserMockEditOptions
  extends Omit<RunOpenAiAutomationBrowserEditOptions, 'apiKey' | 'fetcher'> {
  createDocument?: () => void;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Snapshot capture failed.';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function isOpenAiAutomationBrowserRunEventDetail(value: unknown): value is OpenAiAutomationBrowserRunEventDetail {
  if (!isRecord(value)) {
    return false;
  }

  const source = value.source;
  const result = value.result;

  return (source === 'live' || source === 'live-smoke' || source === 'mock')
    && typeof value.instruction === 'string'
    && typeof value.model === 'string'
    && (value.sourceImageName === undefined
      || value.sourceImageName === null
      || typeof value.sourceImageName === 'string')
    && (value.imageContext === null || isRecord(value.imageContext))
    && (value.imageContextError === null || typeof value.imageContextError === 'string')
    && (value.imageContextSource === 'canvas'
      || value.imageContextSource === 'compositor'
      || value.imageContextSource === 'disabled'
      || value.imageContextSource === 'none')
    && isRecord(result)
    && Array.isArray(result.executions)
    && Array.isArray(result.responseIds)
    && typeof result.model === 'string'
    && typeof result.outputText === 'string'
    && typeof result.rounds === 'number'
    && typeof result.toolCallCount === 'number';
}

export function dispatchOpenAiAutomationBrowserRunEvent(
  detail: OpenAiAutomationBrowserRunEventDetail,
  windowRef?: Window,
): void {
  const targetWindow = windowRef ?? (typeof window === 'undefined' ? null : window);

  targetWindow?.dispatchEvent(new CustomEvent(OPENAI_AUTOMATION_BROWSER_RUN_EVENT, { detail }));
}

function openDocumentState(value: OpenAiAutomationDocumentState | undefined): boolean | undefined {
  return typeof value === 'function' ? value() : value;
}

function snapshotImageContext(
  snapshot: OpenAiAutomationCompositeSnapshot,
  detail: OpenAiAutomationImageDetail,
): OpenAiAutomationImageContext {
  return {
    detail,
    imageUrl: snapshot.dataUrl,
    label: snapshot.width.toString() + 'x' + snapshot.height.toString() + ' compositor snapshot',
  };
}

export async function resolveOpenAiAutomationImageContext(
  options: ResolveOpenAiAutomationImageContextOptions = {},
): Promise<OpenAiAutomationImageContextResolution> {
  const includeImageContext = options.includeImageContext !== false;
  const detail = options.detail ?? 'low';
  const maxEdge = options.maxEdge ?? OPENAI_AUTOMATION_SNAPSHOT_MAX_EDGE;

  if (!includeImageContext) {
    return { context: null, error: null, source: 'disabled' };
  }

  if (options.hasDocument === false) {
    return { context: null, error: null, source: 'none' };
  }

  let snapshotError: string | null = null;

  if (options.snapshotComposite) {
    try {
      const snapshot = await options.snapshotComposite({ maxEdge });

      if (snapshot) {
        return {
          context: snapshotImageContext(snapshot, detail),
          error: null,
          source: 'compositor',
        };
      }
    } catch (error) {
      snapshotError = errorMessage(error);
    }
  }

  const captureCanvasSnapshot = options.captureCanvasSnapshot ?? captureOpenAiAutomationCanvasSnapshot;
  const canvasContext = captureCanvasSnapshot({ detail, maxEdge });

  if (canvasContext) {
    return {
      context: canvasContext,
      error: snapshotError,
      source: 'canvas',
    };
  }

  return { context: null, error: snapshotError, source: 'none' };
}

export async function runOpenAiAutomationBrowserEdit(
  options: RunOpenAiAutomationBrowserEditOptions,
): Promise<OpenAiAutomationBrowserRunResult> {
  const imageContext = await resolveOpenAiAutomationImageContext({
    captureCanvasSnapshot: options.captureCanvasSnapshot,
    hasDocument: openDocumentState(options.hasDocument),
    includeImageContext: options.includeImageContext,
    snapshotComposite: options.snapshotComposite,
  });
  const executeToolCall = options.executeToolCall
    ?? ((toolCall) => executeAutomationAgentCommandInBrowser(toolCall, {
      timeoutMs: options.commandTimeoutMs ?? 120000,
      windowRef: options.windowRef,
    }));
  const result = await runOpenAiAutomationInstruction({
    apiKey: options.apiKey,
    endpoint: options.endpoint,
    executeToolCall,
    fetcher: options.fetcher,
    imageContext: imageContext.context,
    instruction: options.instruction,
    maxRounds: options.maxRounds,
    model: options.model?.trim() || OPENAI_AUTOMATION_DEFAULT_MODEL,
    signal: options.signal,
    status: options.getStatus(),
  });

  return {
    imageContext: imageContext.context,
    imageContextError: imageContext.error,
    imageContextSource: imageContext.source,
    result,
  };
}

export async function runOpenAiAutomationBrowserMockSmoke(
  options: RunOpenAiAutomationBrowserMockSmokeOptions,
): Promise<OpenAiAutomationBrowserRunResult> {
  const action = options.action ?? 'denoise';
  const hadDocument = openDocumentState(options.hasDocument);

  if (hadDocument === false && options.createDocument) {
    options.createDocument();
  }

  return runOpenAiAutomationBrowserEdit({
    ...options,
    apiKey: 'sk-browser-mock-openai-smoke',
    fetcher: options.fetcher ?? mockOpenAiAutomationSmokeFetcher(action),
    hasDocument: hadDocument === false && options.createDocument ? true : openDocumentState(options.hasDocument),
    includeImageContext: true,
    instruction: options.instruction?.trim() || openAiAutomationSmokeInstruction(action),
    maxRounds: options.maxRounds ?? 4,
  });
}

export async function runOpenAiAutomationBrowserMockEdit(
  options: RunOpenAiAutomationBrowserMockEditOptions,
): Promise<OpenAiAutomationBrowserRunResult> {
  const instruction = options.instruction.trim();

  if (instruction.length === 0) {
    throw new Error('OpenAI mock edit requires a non-empty instruction.');
  }

  const hadDocument = openDocumentState(options.hasDocument);

  if (hadDocument === false && options.createDocument) {
    options.createDocument();
  }

  return runOpenAiAutomationBrowserEdit({
    ...options,
    apiKey: 'sk-browser-mock-openai-edit',
    fetcher: mockOpenAiAutomationEditFetcher(instruction),
    hasDocument: hadDocument === false && options.createDocument ? true : openDocumentState(options.hasDocument),
    includeImageContext: options.includeImageContext ?? true,
    instruction,
    maxRounds: options.maxRounds ?? 4,
  });
}
