import {
  AI_TREATMENT_MAX_PROJECT_REF_CHARS,
  AI_TREATMENT_MAX_SELECTED_PROJECT_REF_CHARS,
  AI_TREATMENT_MAX_SELECTED_PROJECT_REFS,
  parseAiTreatmentPlanArtifact,
  type AiTreatmentPlanArtifact,
} from '../project/aiTreatmentPlan';
import {
  GEMINI_PLANNING_PROFILES,
  type GeminiPlanningProfile,
  type GeminiThinkingLevel,
} from './providerDefaults';
import {
  OPENAI_AUTOMATION_VISION_GRID_COLUMNS,
  OPENAI_AUTOMATION_VISION_GRID_ROWS,
  annotateOpenAiAutomationVisionGrid,
} from './visionGrid';
import type { OpenAiAutomationActivity, OpenAiAutomationActivityStage } from './responsesProtocol';
import {
  LOCAL_PLANNING_FAILURE_CODES,
  LocalPlanningFailureError,
  isLocalPlanningFailureCode,
  localPlanningFailureFromJsonWire,
  type LocalPlanningFailureCode,
} from './localPlanningFailure';
import { inspectPlanningGoalSafety, PLANNING_GOAL_MAX_LENGTH, snapshotPlainData } from '../core/planningGoalSafety';

/**
 * Browser-safe contract for the optional, development-only local planner.
 * It deliberately knows nothing about credentials, provider endpoints, or
 * provider response shapes. Those remain in the Vite process.
 */
export const LOCAL_AI_COMPANION_PATH = '/__gimpshop/local-ai';
export const LOCAL_AI_COMPANION_REQUEST_VERSION = 1 as const;
export const LOCAL_AI_COMPANION_NONCE_META_NAME = 'gimpshop-local-ai-nonce';
export const LOCAL_AI_COMPANION_NONCE_HEADER = 'x-gimpshop-local-ai-nonce';

const MAX_GOAL_LENGTH = PLANNING_GOAL_MAX_LENGTH;
const MAX_IMAGE_COUNT = 6;
const MAX_IMAGE_DATA_URL_LENGTH = 900_000;
const MAX_ALL_IMAGE_DATA_URL_LENGTH = 1_000_000;
const MINIMUM_GRID_CELL_PIXELS = 48;
const MINIMUM_GRID_SHORT_EDGE = MINIMUM_GRID_CELL_PIXELS * OPENAI_AUTOMATION_VISION_GRID_ROWS;
// Treat six images as a first-class example task. Leave a small JSON/header
// margin rather than letting six individually-valid images exceed the request.
const TARGET_IMAGE_DATA_URL_LENGTH = Math.floor((MAX_ALL_IMAGE_DATA_URL_LENGTH - 8_000) / MAX_IMAGE_COUNT);
const LOCAL_AI_COMPANION_STATUS_TIMEOUT_MS = 4_000;
const LOCAL_AI_COMPANION_PLAN_TIMEOUT_MS = 45_000;
const MAX_NDJSON_LINE_BYTES = 4096;
const MAX_NDJSON_PLAN_BYTES = 1024 * 1024;
const MAX_NDJSON_ENVELOPES = 32;
const MAX_NDJSON_BUFFER_BYTES = MAX_NDJSON_PLAN_BYTES
  + MAX_NDJSON_LINE_BYTES * (MAX_NDJSON_ENVELOPES - 1)
  + MAX_NDJSON_ENVELOPES;
const DATA_URL = /^data:image\/(?:png|jpe?g|webp);base64,[a-z0-9+/=\s]+$/i;
const IMAGE_ROLES = ['before', 'desired-after', 'reference', 'target'] as const;
const MODES = ['describe-goal', 'teach-by-example'] as const;

export type AiTreatmentCompanionMode = typeof MODES[number];
export type AiTreatmentCompanionImageRole = typeof IMAGE_ROLES[number];

export interface AiTreatmentCompanionImage {
  dataUrl: string;
  gridApplied: true;
  height: number;
  label?: string;
  role: AiTreatmentCompanionImageRole;
  width: number;
}

export interface AiTreatmentCompanionPlanRequest {
  allowRemoteContent: boolean;
  goal: string;
  images: AiTreatmentCompanionImage[];
  mode: AiTreatmentCompanionMode;
  /** Omitted callers remain on the existing fast lane for compatibility. */
  planningProfile?: GeminiPlanningProfile;
  project: { id: string; updatedAt: number };
  selectedProjectRefIds: string[];
  version: typeof LOCAL_AI_COMPANION_REQUEST_VERSION;
}

export interface AiTreatmentCompanionStatus {
  model?: string;
  planningProfiles?: Partial<Record<GeminiPlanningProfile, GeminiPlanningRouteStatus>>;
  provider?: string;
  ready: boolean;
  /** Present only when the development companion explicitly reports the optional route. */
  regionSuggestionsReady?: boolean;
}

interface GeminiPlanningRouteStatus {
  model: string;
  thinkingLevel: GeminiThinkingLevel;
}

export interface AiTreatmentCompanionParseResult {
  errors: string[];
  request: AiTreatmentCompanionPlanRequest | null;
}

/** A closed, replay-safety outcome rather than provider-generated prose. */
export class AiTreatmentCapabilityGapError extends Error {
  readonly code = 'capability-gap' as const;

  constructor() {
    super('This request needs editor tools outside safe project replay.');
    this.name = 'AiTreatmentCapabilityGapError';
  }
}

export function isAiTreatmentCapabilityGapError(value: unknown): value is AiTreatmentCapabilityGapError {
  return value instanceof AiTreatmentCapabilityGapError
    || (isRecord(value) && value.code === 'capability-gap');
}

/**
 * Closed, browser-safe terminal outcomes for the local-only companion. These
 * codes intentionally describe the route state, never provider prose or the
 * submitted goal/images.
 */
/** @deprecated Use the provider-neutral local planning failure symbols. */
export const AI_TREATMENT_COMPANION_FAILURE_CODES = LOCAL_PLANNING_FAILURE_CODES;
/** @deprecated Use LocalPlanningFailureCode. */
export type AiTreatmentCompanionFailureCode = LocalPlanningFailureCode;

/** Compatibility class for existing callers and instanceof checks. */
export class AiTreatmentCompanionFailureError extends LocalPlanningFailureError {
  constructor(code: AiTreatmentCompanionFailureCode, _ignoredTransfer?: 'provider-not-contacted' | 'sent-or-may-have-been-sent') {
    super(code, _ignoredTransfer);
    this.name = 'AiTreatmentCompanionFailureError';
  }
}

/** Only validated route evidence can upgrade a legacy error's transfer state. */
function aiTreatmentCompanionFailureFromJsonWire(value: unknown): AiTreatmentCompanionFailureError | null {
  const failure = localPlanningFailureFromJsonWire(value);
  if (!failure) return null;
  const error = new AiTreatmentCompanionFailureError(failure.code);
  Object.defineProperties(error, {
    phase: { configurable: false, enumerable: true, value: failure.phase, writable: false },
    recovery: { configurable: false, enumerable: true, value: failure.recovery, writable: false },
    reason: { configurable: false, enumerable: true, value: failure.reason, writable: false },
    transfer: { configurable: false, enumerable: true, value: failure.transfer, writable: false },
  });
  return error;
}

/** @deprecated Use isLocalPlanningFailureCode. */
export const isAiTreatmentCompanionFailureCode = isLocalPlanningFailureCode;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function normalizeSelectedProjectRefIds(value: unknown, errors: string[]): string[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > AI_TREATMENT_MAX_SELECTED_PROJECT_REFS) {
    errors.push('selectedProjectRefIds must contain 1 to ' + AI_TREATMENT_MAX_SELECTED_PROJECT_REFS.toString() + ' entries.');
    return null;
  }
  const normalized = value.map((ref) => typeof ref === 'string' ? ref.trim() : null);
  if (normalized.some((ref) => ref === null || ref.length === 0 || ref.length > AI_TREATMENT_MAX_PROJECT_REF_CHARS)) {
    errors.push('selectedProjectRefIds must contain non-empty strings of at most ' + AI_TREATMENT_MAX_PROJECT_REF_CHARS.toString() + ' characters.');
    return null;
  }
  const refs = normalized as string[];
  if (new Set(refs).size !== refs.length) {
    errors.push('selectedProjectRefIds must be unique after trimming.');
    return null;
  }
  if (refs.reduce((total, ref) => total + ref.length, 0) > AI_TREATMENT_MAX_SELECTED_PROJECT_REF_CHARS) {
    errors.push('selectedProjectRefIds exceed the ' + AI_TREATMENT_MAX_SELECTED_PROJECT_REF_CHARS.toString() + '-character metadata limit.');
    return null;
  }
  return refs;
}

function strictKeys(value: Record<string, unknown>, keys: readonly string[], path: string, errors: string[]): void {
  const extras = Object.keys(value).filter((key) => !keys.includes(key));
  if (extras.length > 0) errors.push(path + ' contains unsupported fields: ' + extras.join(', ') + '.');
}

function parseImage(value: unknown, index: number, errors: string[]): AiTreatmentCompanionImage | null {
  const path = 'images[' + index.toString() + ']';
  if (!isRecord(value)) {
    errors.push(path + ' must be an object.');
    return null;
  }
  strictKeys(value, ['dataUrl', 'gridApplied', 'height', 'label', 'role', 'width'], path, errors);
  if (!IMAGE_ROLES.includes(value.role as AiTreatmentCompanionImageRole)) errors.push(path + '.role is not supported.');
  if (typeof value.dataUrl !== 'string' || value.dataUrl.length > MAX_IMAGE_DATA_URL_LENGTH || !DATA_URL.test(value.dataUrl)) {
    errors.push(path + '.dataUrl must be a bounded image data URL.');
  }
  if (value.label !== undefined && (typeof value.label !== 'string' || value.label.length > 240)) errors.push(path + '.label must be at most 240 characters.');
  if (value.gridApplied !== true) errors.push(path + '.gridApplied must be true for an annotated planning image.');
  if (typeof value.width !== 'number' || !Number.isSafeInteger(value.width) || value.width < 1 || value.width > 1024) errors.push(path + '.width must be an actual bounded image dimension.');
  if (typeof value.height !== 'number' || !Number.isSafeInteger(value.height) || value.height < 1 || value.height > 1024) errors.push(path + '.height must be an actual bounded image dimension.');
  if (errors.some((error) => error.startsWith(path))) return null;
  return { dataUrl: value.dataUrl as string, gridApplied: true, height: value.height as number, label: value.label as string | undefined, role: value.role as AiTreatmentCompanionImageRole, width: value.width as number };
}

export async function prepareAiTreatmentCompanionImage(options: {
  /** Test seam; production uses the normal canvas grid annotator. */
  annotator?: typeof annotateOpenAiAutomationVisionGrid;
  dataUrl: string;
  documentRef?: Document;
  label?: string;
  maxEdge?: number;
  role: AiTreatmentCompanionImageRole;
}): Promise<AiTreatmentCompanionImage | null> {
  const documentRef = options.documentRef ?? (typeof document === 'undefined' ? undefined : document);
  if (!documentRef || !DATA_URL.test(options.dataUrl)) return null;
  const maxEdge = Math.max(64, Math.min(1024, Math.floor(options.maxEdge ?? 768)));
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const value = documentRef.createElement('img');
      value.onload = () => resolve(value);
      value.onerror = () => reject(new Error('Could not decode planning image.'));
      value.src = options.dataUrl;
    });
    if (image.naturalWidth < 1 || image.naturalHeight < 1) return null;
    const largestEdge = Math.max(image.naturalWidth, image.naturalHeight);
    const shortestEdge = Math.min(image.naturalWidth, image.naturalHeight);
    const annotator = options.annotator ?? annotateOpenAiAutomationVisionGrid;
    const minimumScale = MINIMUM_GRID_SHORT_EDGE / shortestEdge;
    const maximumScale = maxEdge / largestEdge;

    // A 6 by 6 overlay needs enough room for a useful label in every cell.
    // We work from the intact local image and never feed an annotated output
    // back through this loop, so retries cannot upscale or double-paint a grid.
    if (minimumScale > maximumScale) return null;
    const initialScale = Math.max(minimumScale, Math.min(1, maximumScale));
    const scales = [
      initialScale,
      initialScale * 0.78,
      initialScale * 0.61,
      initialScale * 0.48,
      minimumScale,
    ];
    const attemptedDimensions = new Set<string>();

    for (const scale of scales) {
      const width = Math.max(1, Math.round(image.naturalWidth * scale));
      const height = Math.max(1, Math.round(image.naturalHeight * scale));
      const dimensionsKey = width.toString() + 'x' + height.toString();
      if (attemptedDimensions.has(dimensionsKey)) continue;
      attemptedDimensions.add(dimensionsKey);
      if (Math.min(width, height) < MINIMUM_GRID_SHORT_EDGE || Math.max(width, height) > maxEdge) continue;
      const canvas = documentRef.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) return null;
      context.drawImage(image, 0, 0, width, height);
      const sourceDataUrl = canvas.toDataURL('image/png');
      // WebP is generally the smallest photographic option. JPEG is a widely
      // supported fallback; toDataURL may return PNG when a browser cannot
      // encode WebP, and the length check handles that honestly.
      for (const encoding of [
        { mimeType: 'image/webp' as const, quality: 0.76 },
        { mimeType: 'image/jpeg' as const, quality: 0.72 },
        { mimeType: 'image/jpeg' as const, quality: 0.58 },
      ]) {
        const annotated = await annotator({ ...encoding, dataUrl: sourceDataUrl, documentRef, height, width });
        if (!annotated || !DATA_URL.test(annotated.dataUrl)) continue;
        if (
          annotated.visionGrid.columns !== OPENAI_AUTOMATION_VISION_GRID_COLUMNS
          || annotated.visionGrid.rows !== OPENAI_AUTOMATION_VISION_GRID_ROWS
          || annotated.visionGrid.coordinateSystem !== 'normalized-planning-image-v1'
          || annotated.visionGrid.width !== width
          || annotated.visionGrid.height !== height
        ) continue;
        if (annotated.dataUrl.length > TARGET_IMAGE_DATA_URL_LENGTH || annotated.dataUrl.length > MAX_IMAGE_DATA_URL_LENGTH) continue;
        return { dataUrl: annotated.dataUrl, gridApplied: true, height, ...(options.label ? { label: options.label } : {}), role: options.role, width };
      }
    }
    return null;
  } catch {
    return null;
  }
}

/** Strictly narrows a browser request before any image can leave the device. */
export function parseAiTreatmentCompanionPlanRequest(value: unknown): AiTreatmentCompanionParseResult {
  const snapshot = snapshotPlainData(value);
  if (!snapshot.ok || !isRecord(snapshot.value)) return { errors: ['Local AI planner request must be a plain data object.'], request: null };
  const input = snapshot.value;
  const errors: string[] = [];
  strictKeys(input, ['allowRemoteContent', 'goal', 'images', 'mode', 'planningProfile', 'project', 'selectedProjectRefIds', 'version'], 'Local AI planner request', errors);
  if (input.version !== LOCAL_AI_COMPANION_REQUEST_VERSION) errors.push('Local AI planner request version is not supported.');
  if (typeof input.goal !== 'string' || input.goal.length > MAX_GOAL_LENGTH) errors.push('goal must be at most ' + MAX_GOAL_LENGTH.toString() + ' characters.');
  if (typeof input.goal === 'string' && input.goal.length <= MAX_GOAL_LENGTH) { const goalSafety = inspectPlanningGoalSafety(input.goal); if (!goalSafety.safe) errors.push(goalSafety.message); }
  if (!MODES.includes(input.mode as AiTreatmentCompanionMode)) errors.push('mode is not supported.');
  if (input.planningProfile !== undefined && !GEMINI_PLANNING_PROFILES.includes(input.planningProfile as GeminiPlanningProfile)) errors.push('planningProfile is not supported.');
  if (typeof input.allowRemoteContent !== 'boolean') errors.push('allowRemoteContent must be a boolean.');
  const project = isRecord(input.project) ? input.project : null;
  if (!project) {
    errors.push('project must be an object.');
  } else {
    strictKeys(project, ['id', 'updatedAt'], 'project', errors);
    if (!nonEmptyString(project.id) || project.id.length > AI_TREATMENT_MAX_PROJECT_REF_CHARS) errors.push('project.id must be a non-empty string of at most ' + AI_TREATMENT_MAX_PROJECT_REF_CHARS.toString() + ' characters.');
    if (typeof project.updatedAt !== 'number' || !Number.isSafeInteger(project.updatedAt) || project.updatedAt < 0) errors.push('project.updatedAt must be a non-negative integer.');
  }
  const refs = normalizeSelectedProjectRefIds(input.selectedProjectRefIds, errors);
  const imagesValue = Array.isArray(input.images) ? input.images : null;
  if (!imagesValue || imagesValue.length > MAX_IMAGE_COUNT) errors.push('images must contain at most ' + MAX_IMAGE_COUNT.toString() + ' entries.');
  const images = (imagesValue ?? []).map((image, index) => parseImage(image, index, errors)).filter((image): image is AiTreatmentCompanionImage => image !== null);
  if (images.reduce((total, image) => total + image.dataUrl.length, 0) > MAX_ALL_IMAGE_DATA_URL_LENGTH) errors.push('images exceed the local companion request limit.');
  if (input.allowRemoteContent !== true) errors.push('Local AI planning requires explicit allowRemoteContent consent.');
  const beforeCount = images.filter((image) => image.role === 'before').length;
  const desiredAfterCount = images.filter((image) => image.role === 'desired-after').length;
  if (input.mode === 'teach-by-example' && (beforeCount === 0 || beforeCount !== desiredAfterCount)) {
    errors.push('teach-by-example requires matching before and desired-after images.');
  }
  if (input.mode === 'describe-goal' && !nonEmptyString(input.goal)) errors.push('describe-goal requires a non-empty goal.');
  if (errors.length > 0 || !project || !refs || !imagesValue || images.length !== imagesValue.length) return { errors, request: null };
  return {
    errors: [],
    request: {
      allowRemoteContent: input.allowRemoteContent as boolean,
      goal: input.goal as string,
      images,
      mode: input.mode as AiTreatmentCompanionMode,
      planningProfile: input.planningProfile === undefined ? 'fast' : input.planningProfile as GeminiPlanningProfile,
      project: { id: project.id as string, updatedAt: project.updatedAt as number },
      selectedProjectRefIds: refs,
      version: LOCAL_AI_COMPANION_REQUEST_VERSION,
    },
  };
}

export function localAiCompanionNonce(documentRef: Pick<Document, 'querySelector'> = document): string | null {
  const element = documentRef.querySelector('meta[name="' + LOCAL_AI_COMPANION_NONCE_META_NAME + '"]');
  return element?.getAttribute('content')?.trim() || null;
}

function localCompanionUrl(path: string, locationRef: Pick<Location, 'origin'>): string {
  return new URL(LOCAL_AI_COMPANION_PATH + path, locationRef.origin).toString();
}

async function parseResponse(response: Response): Promise<unknown> {
  try { return await response.json() as unknown; } catch { return null; }
}

export type AiTreatmentPlanningActivity = OpenAiAutomationActivity;
type CompanionNdjsonEnvelope = { activity: AiTreatmentPlanningActivity; type: 'activity' }
  | { plan: unknown; type: 'plan' }
  | { code: 'capability-gap' | AiTreatmentCompanionFailureCode; type: 'error' };
const ACTIVITY_STAGES: readonly OpenAiAutomationActivityStage[] = ['correction', 'failed', 'plan-validated', 'preparing', 'provider-response', 'request-sent', 'validating'];

function safeActivity(value: unknown): AiTreatmentPlanningActivity | null {
  if (!isRecord(value) || Object.keys(value).some((key) => !['maxRounds', 'round', 'stage'].includes(key))) return null;
  if (!ACTIVITY_STAGES.includes(value.stage as OpenAiAutomationActivityStage)) return null;
  const round = value.round; const maxRounds = value.maxRounds;
  if (typeof round !== 'number' || typeof maxRounds !== 'number' || !Number.isSafeInteger(round) || !Number.isSafeInteger(maxRounds) || round < 0 || maxRounds < 1 || round > maxRounds) return null;
  return { maxRounds, round, stage: value.stage as OpenAiAutomationActivityStage };
}

export function parseAiTreatmentNdjsonEnvelope(value: unknown): CompanionNdjsonEnvelope | null {
  if (!isRecord(value) || typeof value.type !== 'string') return null;
  if (value.type === 'activity' && Object.keys(value).length === 2) {
    const activity = safeActivity(value.activity);
    return activity ? { activity, type: 'activity' } : null;
  }
  if (value.type === 'plan' && Object.keys(value).length === 2) return { plan: value.plan, type: 'plan' };
  if (value.type === 'error' && Object.keys(value).length === 2 && (value.code === 'capability-gap' || isAiTreatmentCompanionFailureCode(value.code))) {
    return { code: value.code, type: 'error' };
  }
  return null;
}

/** A streamed plan is authoritative only when its immediately preceding event proves validation. */
export async function parseAiTreatmentNdjsonPlan(response: Response, onActivity?: (activity: AiTreatmentPlanningActivity) => void, signal?: AbortSignal, timeoutMs = LOCAL_AI_COMPANION_PLAN_TIMEOUT_MS): Promise<unknown> {
  if (!response.body) return null;
  const reader = response.body.getReader(); const decoder = new TextDecoder(); const encoder = new TextEncoder(); let buffer = ''; let count = 0; let terminal: CompanionNdjsonEnvelope | null = null; let lastActivity: AiTreatmentPlanningActivity | null = null; let cancelled = false; let timedOut = false;
  const cancel = () => { cancelled = true; void reader.cancel(); };
  const timeout = () => { timedOut = true; cancel(); };
  const timer = setTimeout(timeout, timeoutMs);
  signal?.addEventListener('abort', cancel, { once: true });
  const consume = (line: string): boolean => {
    if (!line || ++count > MAX_NDJSON_ENVELOPES) return false;
    const lineBytes = encoder.encode(line).byteLength;
    if (lineBytes > MAX_NDJSON_PLAN_BYTES) return false;
    let parsed: unknown; try { parsed = JSON.parse(line); } catch { return false; }
    const envelope = parseAiTreatmentNdjsonEnvelope(parsed); if (!envelope) return false;
    const maxBytes = envelope.type === 'activity' ? MAX_NDJSON_LINE_BYTES : MAX_NDJSON_PLAN_BYTES;
    if (lineBytes > maxBytes || terminal) return false;
    if (envelope.type === 'activity') { lastActivity = envelope.activity; onActivity?.(envelope.activity); }
    else if (envelope.type === 'plan') {
      if (lastActivity?.stage !== 'plan-validated') return false;
      terminal = envelope;
    } else terminal = envelope;
    return true;
  };
  try {
    while (!cancelled) {
      const next = await reader.read();
      if (cancelled) return timedOut ? { code: 'timeout', type: 'error' } : null;
      buffer += decoder.decode(next.value ?? new Uint8Array(), { stream: !next.done });
      if (encoder.encode(buffer).byteLength > MAX_NDJSON_BUFFER_BYTES) return null;
      let index: number;
      while ((index = buffer.indexOf('\n')) >= 0) { const line = buffer.slice(0, index); buffer = buffer.slice(index + 1); if (!consume(line)) return null; }
      if (encoder.encode(buffer).byteLength > MAX_NDJSON_PLAN_BYTES) return null;
      if (next.done) break;
    }
    return cancelled ? timedOut ? { code: 'timeout', type: 'error' } : null : (buffer.length > 0 && !consume(buffer)) ? null : terminal;
  } catch { return timedOut ? { code: 'timeout', type: 'error' } : null; } finally { clearTimeout(timer); signal?.removeEventListener('abort', cancel); if (cancelled) void reader.cancel(); }
}

function safePlanningRoute(value: unknown): GeminiPlanningRouteStatus | null {
  if (!isRecord(value) || typeof value.model !== 'string' || value.model.trim().length === 0) return null;
  if (value.thinkingLevel !== 'minimal' && value.thinkingLevel !== 'medium') return null;
  return { model: value.model, thinkingLevel: value.thinkingLevel };
}

function safePlanningProfiles(value: unknown): AiTreatmentCompanionStatus['planningProfiles'] | undefined {
  if (!isRecord(value)) return undefined;
  const profiles: Partial<Record<GeminiPlanningProfile, GeminiPlanningRouteStatus>> = {};
  const fast = safePlanningRoute(value.fast);
  const reasoning = safePlanningRoute(value.reasoning);
  if (fast) profiles.fast = fast;
  if (reasoning) profiles.reasoning = reasoning;
  return Object.keys(profiles).length > 0 ? profiles : undefined;
}

/**
 * The companion is a local development convenience, not a transport the UI
 * may wait on indefinitely. Keep the abort controller here (rather than in a
 * component) so every consumer gets the same bounded behavior.
 */
async function fetchLocalCompanion(
  fetcher: typeof fetch,
  input: RequestInfo | URL,
  init: RequestInit,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<Response> {
  if (signal?.aborted) throw signal.reason ?? new DOMException('Local companion request was aborted.', 'AbortError');
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let removeAbortListener = () => undefined;
  try {
    return await new Promise<Response>((resolve, reject) => {
      let settled = false;
      const settle = (callback: () => void) => {
        if (settled) return;
        settled = true;
        callback();
      };
      const onAbort = () => {
        controller.abort(signal?.reason);
        settle(() => reject(signal?.reason ?? new DOMException('Local companion request was aborted.', 'AbortError')));
      };
      timer = setTimeout(() => {
        controller.abort();
        settle(() => reject(new Error('Local companion request timed out.')));
      }, timeoutMs);
      signal?.addEventListener('abort', onAbort, { once: true });
      removeAbortListener = () => { signal?.removeEventListener('abort', onAbort); };
      // Native fetch honors this signal. Racing it as well makes the browser
      // contract bounded even when a test/custom fetch implementation does not.
      void fetcher(input, { ...init, signal: controller.signal }).then(
        (response) => settle(() => resolve(response)),
        (error: unknown) => settle(() => reject(error)),
      );
    });
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    removeAbortListener();
  }
}

/** Fetches only readiness metadata. No key, endpoint, or provider response is surfaced. */
export async function getAiTreatmentCompanionStatus(options: {
  documentRef?: Pick<Document, 'querySelector'>;
  fetcher?: typeof fetch;
  locationRef?: Pick<Location, 'origin'>;
  /** Test seam; production keeps readiness checks short. */
  timeoutMs?: number;
} = {}): Promise<AiTreatmentCompanionStatus> {
  const nonce = localAiCompanionNonce(options.documentRef);
  const locationRef = options.locationRef ?? window.location;
  if (!nonce) return { ready: false };
  let response: Response;
  try {
    response = await fetchLocalCompanion(options.fetcher ?? fetch, localCompanionUrl('/status', locationRef), {
      credentials: 'same-origin', headers: { [LOCAL_AI_COMPANION_NONCE_HEADER]: nonce }, method: 'GET',
    }, options.timeoutMs ?? LOCAL_AI_COMPANION_STATUS_TIMEOUT_MS);
  } catch {
    return { ready: false };
  }
  const value = await parseResponse(response);
  if (!response.ok || !isRecord(value) || typeof value.ready !== 'boolean') return { ready: false };
  return {
    ready: value.ready,
    ...(typeof value.provider === 'string' ? { provider: value.provider } : {}),
    ...(typeof value.model === 'string' ? { model: value.model } : {}),
    ...(safePlanningProfiles(value.planningProfiles) ? { planningProfiles: safePlanningProfiles(value.planningProfiles) } : {}),
    ...(typeof value.regionSuggestionsReady === 'boolean' ? { regionSuggestionsReady: value.regionSuggestionsReady } : {}),
  };
}

export async function requestAiTreatmentCompanionPlan(request: AiTreatmentCompanionPlanRequest, options: {
  documentRef?: Pick<Document, 'querySelector'>;
  fetcher?: typeof fetch;
  locationRef?: Pick<Location, 'origin'>;
  /** Cancels browser waiting; it cannot retract content already sent upstream. */
  signal?: AbortSignal;
  onActivity?: (activity: AiTreatmentPlanningActivity) => void;
  /** Test seam; production permits one bounded planning attempt. */
  timeoutMs?: number;
} = {}): Promise<AiTreatmentPlanArtifact> {
  const parsed = parseAiTreatmentCompanionPlanRequest(request);
  if (!parsed.request) throw new Error(parsed.errors.join(' '));
  const nonce = localAiCompanionNonce(options.documentRef);
  const locationRef = options.locationRef ?? window.location;
  if (!nonce) throw new Error('Local AI companion is not enabled for this development server.');
  const timeoutMs = options.timeoutMs ?? LOCAL_AI_COMPANION_PLAN_TIMEOUT_MS;
  const deadline = Date.now() + timeoutMs;
  let response: Response;
  try {
    response = await fetchLocalCompanion(options.fetcher ?? fetch, localCompanionUrl('/plan', locationRef), {
      body: JSON.stringify(parsed.request), credentials: 'same-origin', headers: { Accept: 'application/x-ndjson', 'Content-Type': 'application/json', [LOCAL_AI_COMPANION_NONCE_HEADER]: nonce }, method: 'POST',
    }, timeoutMs, options.signal);
  } catch (error) {
    if (options.signal?.aborted) throw error;
    if (error instanceof Error && error.message === 'Local companion request timed out.') {
      throw new AiTreatmentCompanionFailureError('timeout');
    }
    throw new AiTreatmentCompanionFailureError('provider-unavailable');
  }
  const streamed = /^application\/x-ndjson(?:;|$)/i.test(response.headers.get('content-type') ?? '')
    ? await parseAiTreatmentNdjsonPlan(response, options.onActivity, options.signal, Math.max(1, deadline - Date.now())) : null;
  if (options.signal?.aborted) {
    throw options.signal.reason ?? new DOMException('Local companion request was aborted.', 'AbortError');
  }
  if (/^application\/x-ndjson(?:;|$)/i.test(response.headers.get('content-type') ?? '') && streamed === null) {
    throw new AiTreatmentCompanionFailureError('malformed-ndjson');
  }
  const value = streamed ?? await parseResponse(response);
  const plan = isRecord(value) && value.type === 'plan' ? value.plan : isRecord(value) ? value.plan : null;
  const parsedPlan = typeof plan === 'string'
    ? parseAiTreatmentPlanArtifact(plan)
    : parseAiTreatmentPlanArtifact(JSON.stringify(plan));
  if (!response.ok || !parsedPlan.artifact) {
    if (isRecord(value) && value.code === 'capability-gap') {
      throw new AiTreatmentCapabilityGapError();
    }
    const provenLocalFailure = aiTreatmentCompanionFailureFromJsonWire(value);
    if (provenLocalFailure) {
      throw provenLocalFailure;
    }
    if (isRecord(value) && isAiTreatmentCompanionFailureCode(value.code)) {
      throw new AiTreatmentCompanionFailureError(value.code);
    }
    throw new AiTreatmentCompanionFailureError('invalid-plan');
  }
  return parsedPlan.artifact;
}
