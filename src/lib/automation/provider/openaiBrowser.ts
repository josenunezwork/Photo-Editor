import { errorMessage } from '@/lib/platform/errors';
import { isRecord } from '@/lib/guards';
import {
  OPENAI_AUTOMATION_BROWSER_RUN_EVENT,
} from '@/lib/automation/recipe/bridge';
import {
  OPENAI_AUTOMATION_DEFAULT_MODEL,
  OPENAI_AUTOMATION_SNAPSHOT_MAX_EDGE,
  captureOpenAiAutomationCanvasSnapshot,
  runOpenAiAutomationInstruction,
  type OpenAiAutomationImageContext,
  type OpenAiAutomationImageDetail,
  type OpenAiResponsesRequest,
  type OpenAiAutomationRunResult,
} from './responsesProtocol';
import {
  mockOpenAiAutomationResponder,
  mockOpenAiAutomationEditFetcher,
  mockOpenAiAutomationSmokeFetcher,
  openAiAutomationSmokeInstruction,
} from './openaiSmoke';
import { annotateOpenAiAutomationVisionGrid } from './visionGrid';
import type { AutomationPhotoActionId } from '@/lib/automation/recipe/recipeTypes';

export { OPENAI_AUTOMATION_BROWSER_RUN_EVENT } from '@/lib/automation/recipe/bridge';

export type OpenAiAutomationBrowserRunSource = 'mock';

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

export type OpenAiAutomationBrowserExecuteToolCall = (toolCall: import('@/lib/automation/recipe/toolCalls').AutomationToolCallAdapterResult, source: import('./responsesProtocol').OpenAiAutomationFunctionCall) => Promise<unknown>;
export type OpenAiAutomationDocumentState = boolean | (() => boolean);
export type OpenAiAutomationImageContextSource = 'canvas' | 'compositor' | 'disabled' | 'none';

export interface OpenAiAutomationImageContextResolution {
  context: OpenAiAutomationImageContext | null;
  error: string | null;
  source: OpenAiAutomationImageContextSource;
}

export interface ResolveOpenAiAutomationImageContextOptions {
  annotateImageContext?: (context: OpenAiAutomationImageContext, dimensions: { height: number; width: number }) => Promise<OpenAiAutomationImageContext>;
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
  extends Pick<import('./responsesProtocol').RunOpenAiAutomationInstructionOptions, 'instruction' | 'maxRounds' | 'model'> {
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
  extends Omit<RunOpenAiAutomationBrowserEditOptions, 'instruction' | 'maxRounds'> {
  action?: AutomationPhotoActionId;
  createDocument?: () => void;
  fetcher?: typeof fetch;
  instruction?: string;
  maxRounds?: number;
}

export interface RunOpenAiAutomationBrowserMockEditOptions
  extends RunOpenAiAutomationBrowserEditOptions {
  createDocument?: () => void;
}

export function isOpenAiAutomationBrowserRunEventDetail(value: unknown): value is OpenAiAutomationBrowserRunEventDetail {
  if (!isRecord(value)) {
    return false;
  }

  const source = value.source;
  const result = value.result;

  return source === 'mock'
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

async function annotateImageContext(
  context: OpenAiAutomationImageContext,
  dimensions: { height: number; width: number },
  annotator?: ResolveOpenAiAutomationImageContextOptions['annotateImageContext'],
): Promise<OpenAiAutomationImageContext> {
  if (annotator) {
    try {
      const annotatedContext = await annotator(context, dimensions);
      return annotatedContext.visionGrid
        ? { ...annotatedContext, role: annotatedContext.role ?? 'before' }
        : annotatedContext;
    } catch {
      return context;
    }
  }

  const annotated = await annotateOpenAiAutomationVisionGrid({
    dataUrl: context.imageUrl,
    height: dimensions.height,
    width: dimensions.width,
  });

  return annotated
    ? { ...context, imageUrl: annotated.dataUrl, role: context.role ?? 'before', visionGrid: annotated.visionGrid }
    : context;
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
        const context = await annotateImageContext(snapshotImageContext(snapshot, detail), snapshot, options.annotateImageContext);
        return {
          context,
          error: null,
          source: 'compositor',
        };
      }
    } catch (error) {
      snapshotError = errorMessage(error, 'Snapshot capture failed.');
    }
  }

  const captureCanvasSnapshot = options.captureCanvasSnapshot ?? captureOpenAiAutomationCanvasSnapshot;
  const canvasContext = captureCanvasSnapshot({ detail, maxEdge });

  if (canvasContext) {
    return {
      // The DOM fallback is a viewport capture affected by pan and zoom, so it
      // must not be labeled with normalized document coordinates.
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
  void options;
  throw new Error('Browser OpenAI provider is disabled. Use the external Node provider handoff.');
}

async function runOpenAiAutomationBrowserMock(
  options: RunOpenAiAutomationBrowserEditOptions & { responder: (request: OpenAiResponsesRequest) => Promise<unknown> },
): Promise<OpenAiAutomationBrowserRunResult> {
  // Mock execution is intentionally provider-free and session-owned. Failing
  // before any snapshot/status work keeps an accidentally unbound invocation
  // from observing or mutating editor state.
  if (!options.executeToolCall) {
    throw new Error('Mock browser automation requires a session-safe executeToolCall implementation.');
  }
  const imageContext = await resolveOpenAiAutomationImageContext({
    captureCanvasSnapshot: options.captureCanvasSnapshot,
    hasDocument: openDocumentState(options.hasDocument),
    includeImageContext: options.includeImageContext,
    snapshotComposite: options.snapshotComposite,
  });
  const executeToolCall = options.executeToolCall;
  const result = await runOpenAiAutomationInstruction({
    executeToolCall,
    imageContext: imageContext.context,
    instruction: options.instruction,
    maxRounds: options.maxRounds,
    model: options.model?.trim() || OPENAI_AUTOMATION_DEFAULT_MODEL,
    respond: options.responder,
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

  return runOpenAiAutomationBrowserMock({
    ...options,
    hasDocument: hadDocument === false && options.createDocument ? true : openDocumentState(options.hasDocument),
    includeImageContext: true,
    instruction: options.instruction?.trim() || openAiAutomationSmokeInstruction(action),
    maxRounds: options.maxRounds ?? 4,
    responder: mockOpenAiAutomationResponder(options.fetcher ?? mockOpenAiAutomationSmokeFetcher(action)),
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

  return runOpenAiAutomationBrowserMock({
    ...options,
    hasDocument: hadDocument === false && options.createDocument ? true : openDocumentState(options.hasDocument),
    includeImageContext: options.includeImageContext ?? true,
    instruction,
    maxRounds: options.maxRounds ?? 4,
    responder: mockOpenAiAutomationResponder(mockOpenAiAutomationEditFetcher(instruction)),
  });
}
