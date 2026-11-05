import { createHash, randomBytes } from 'node:crypto';
import { GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA, GENERAL_IMAGE_ORIGINAL_REFERENCE_LIMITS, type GeneralImageOriginalReferenceCapability } from '@/lib/automation/generalImage/originalReferenceTypes';
import { resolveOriginalReferenceCall, consumeOriginalReferenceSend, type OriginalReferenceCall } from './originalReferenceBinding';
import { prepareGeminiSelectedReference, geminiSelectedReferenceParts, type GeminiSelectedReferenceContext, type PreparedGeminiSelectedReference } from './geminiSelectedReferenceContext';
import { createGeminiFrameMapping, prepareGeminiFullFrame, prepareGeminiFullFrameMask, mapGeminiFullFrame, pasteGeminiFullFrame, geminiFrameMappingMeasurements, planGeminiFocusWindow, cropGeminiFocusWindow, pasteGeminiFocusWindow, geminiFocusWindowMeasurements, type GeminiFocusWindow } from './geminiFrameMapping';
import { correctGenerativeDrift } from './generativeDriftCorrection';
import { restoreGenerativeDetail } from './generativeDetailRestoration';
import { enforceSelectiveSupport, GEMINI_PASTE_MODES, parsePromptTargetBoxes, pasteGeminiSelective, pasteGeminiSelectiveWindow, requestTargetRects, restoreProtectedInteriors, selectiveTargetBoxes, type GeminiPasteMode, type ProtectRestoreResult, type SelectivePasteResult, type SelectiveProtectMask } from './selectivePaste';
import { allowedFromBoxes, buildCollateralRegions, collateralGateFact, evaluateCollateralGate, type CollateralGateReport, type CollateralRegions } from './collateralGate';
import { guardGenerativeDetail } from './localDetailGuard';
import { prepareGeminiOriginalDetail, geminiOriginalDetailParts, type GeminiOriginalDetailContext, type PreparedGeminiOriginalDetail } from './geminiImageContext';
import { GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION, type GeneralImageImageResponseDiagnostic } from '@/lib/automation/generalImage/errors';
import { ImageServiceFailure, imageFailureForStatus } from './imageServiceFailure';
/** Node-only, fixed-recipient image editing; source and mask remain task-bound. */
import { Buffer } from 'node:buffer';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { isRecord } from '@/lib/guards';
import { decodeGeminiJpeg, readGeminiJpegGeometry, GeminiJpegDecodeFailure } from './geminiJpegDecode';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_LIMITS, type GeneralImageInspectionRect, type GeneralImageServiceRequest, type GeneralImageServiceResult } from '@/lib/automation/generalImage/types';

const CATALOG = 'https://generativelanguage.googleapis.com/v1beta/models';
const INTERACTIONS = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const REVIEWED_MODEL = 'gemini-nano-banana-2.1';
/** Opt-in Nano Banana 2 Lite: 1K only, its own revision suffix, hold and usage pricing. The default stays REVIEWED_MODEL. */
export const GEMINI_IMAGE_LITE_MODEL = 'gemini-3.1-flash-lite-image';
export type GeminiImageModel = typeof REVIEWED_MODEL | typeof GEMINI_IMAGE_LITE_MODEL;
export const GEMINI_IMAGE_LITE_REVISION_SUFFIX = '-lite-v1';
// Standard paid tier, https://ai.google.dev/gemini-api/docs/pricing (now aistudio.google.com/docs/pricing), verified 2026-11-04:
// $0.25 per 1M input tokens, $1.50 per 1M text-and-thinking output tokens, $30 per 1M image output tokens (1K image = 1,120 tokens).
// Micros per token.
export const GEMINI_IMAGE_LITE_RATES = Object.freeze({ input: 0.25, textOutput: 1.5, imageOutput: 30 });
// Admitted usage: 65,536 input tokens (model page and catalog), 4,096 output tokens (model page and the body's max_output_tokens),
// 65,536 thought tokens (catalog outputTokenLimit). Input counted twice (total + initial), output all at the image rate, thought
// at the text rate: 0.25 * 131,072 + 30 * 4,096 + 1.5 * 65,536 = 253,952, held as $0.30.
// https://ai.google.dev/gemini-api/docs/models/gemini-3.1-flash-lite-image
export const GEMINI_IMAGE_LITE_USAGE_BOUNDS = Object.freeze({ input: 65_536, output: 4_096, thought: 65_536 });
export const GEMINI_IMAGE_LITE_MIN_RESERVATION_MICROS = 300_000;
const LITE_RATIOS = new Set(['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9']);
export const GEMINI_IMAGE_EXECUTION_REVISION = 'gemini-image-jpeg-v4';
export const GEMINI_IMAGE_ORIGINAL_DETAIL_EXECUTION_REVISION = 'gemini-image-jpeg-original-detail-v3';
export const GEMINI_IMAGE_2K_EXECUTION_REVISION = 'gemini-image-jpeg-2k-v3';
export const GEMINI_IMAGE_FULL_FRAME_EXECUTION_REVISION = 'gemini-image-jpeg-full-frame-v3';
export const GEMINI_IMAGE_FULL_FRAME_2K_EXECUTION_REVISION = 'gemini-image-jpeg-full-frame-2k-v3';
// v4 adds the automatic focus window: a small edit mask is sent as a magnified crop. Large masks keep the v3 body bytes.
export const GEMINI_IMAGE_FULL_FRAME_FOCUS_EXECUTION_REVISION = 'gemini-image-jpeg-full-frame-v4';
export const GEMINI_IMAGE_FULL_FRAME_FOCUS_2K_EXECUTION_REVISION = 'gemini-image-jpeg-full-frame-2k-v4';
export const GEMINI_IMAGE_FULL_FRAME_REFERENCE_EXECUTION_REVISION = 'gemini-image-jpeg-full-frame-reference-v3';
export const GEMINI_IMAGE_FULL_FRAME_REFERENCE_2K_EXECUTION_REVISION = 'gemini-image-jpeg-full-frame-reference-2k-v3';
export const GEMINI_IMAGE_ORIGINAL_REFERENCE_EXECUTION_REVISION = 'gemini-image-jpeg-original-reference-v3';
export const GEMINI_IMAGE_ORIGINAL_REFERENCE_2K_EXECUTION_REVISION = 'gemini-image-jpeg-original-reference-2k-v3';
export const GEMINI_IMAGE_REFERENCE_MAX_REQUEST_BYTES = 48 * 1024 * 1024;
// Google documents 131,072 input and 32,768 output tokens; pricing those at $1.50 and $30 per million,
// plus 32,768 separately billed thought tokens at $7.50 per million and one 2K image at $0.0504,
// remains below $1.50. See the model and pricing pages:
// https://ai.google.dev/gemini-api/docs/models/gemini-nano-banana-2.1
// https://ai.google.dev/gemini-api/docs/pricing
export const GEMINI_IMAGE_MIN_RESERVATION_MICROS = 1_500_000;
/**
 * Lite cost of one Interactions usage block, rounded up: input (total + initial) at the input rate, image output tokens at the
 * image rate, other output and thought tokens at the text rate. A missing or inconsistent image breakdown prices all output as
 * image. Null when the block is outside GEMINI_IMAGE_LITE_USAGE_BOUNDS, so the full hold stays the bound.
 */
export function geminiLiteImageUsageMicros(usage: unknown): number | null {
  const bounds = GEMINI_IMAGE_LITE_USAGE_BOUNDS, within = (value: unknown, max: number): value is number => Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= max;
  if (!isRecord(usage) || !within(usage.total_input_tokens, bounds.input) || !within(usage.total_output_tokens, bounds.output) || !within(usage.total_thought_tokens ?? 0, bounds.thought)) return null;
  const initial = usage.initial_input_tokens === undefined ? usage.total_input_tokens : usage.initial_input_tokens;
  if (!within(initial, bounds.input)) return null;
  const output = usage.total_output_tokens, thought = (usage.total_thought_tokens ?? 0) as number;
  const listed = Array.isArray(usage.output_tokens_by_modality) ? usage.output_tokens_by_modality.filter(item => isRecord(item) && item.modality === 'image') : [];
  const image = listed.length === 1 && isRecord(listed[0]) && within(listed[0].tokens, output) ? listed[0].tokens : output;
  const rates = GEMINI_IMAGE_LITE_RATES;
  return Math.ceil((usage.total_input_tokens + initial) * rates.input + image * rates.imageOutput + (output - image + thought) * rates.textOutput);
}
const MAX_CATALOG_BYTES = 2 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 32 * 1024 * 1024;

interface Canvas { readonly width: number; readonly height: number; readonly ratio: string }
const CANVASES: readonly Canvas[] = [
  { ratio: '1:1', width: 1024, height: 1024 }, { ratio: '2:3', width: 848, height: 1264 },
  { ratio: '3:2', width: 1264, height: 848 }, { ratio: '3:4', width: 896, height: 1200 },
  { ratio: '4:3', width: 1200, height: 896 }, { ratio: '4:5', width: 928, height: 1152 },
  { ratio: '5:4', width: 1152, height: 928 }, { ratio: '9:16', width: 768, height: 1376 },
  { ratio: '16:9', width: 1376, height: 768 }, { ratio: '21:9', width: 1584, height: 672 },
  { ratio: '1:4', width: 512, height: 2048 }, { ratio: '4:1', width: 2048, height: 512 },
  { ratio: '1:8', width: 384, height: 3072 }, { ratio: '8:1', width: 3072, height: 384 },
];

export interface GeminiImageServiceOptions {
  readonly apiKey: string;
  readonly imageSize?: '1K' | '2K';
  readonly maxCostMicrosPerCall: number;
  /** Omitted = 'gemini-nano-banana-2.1' with unchanged bodies; the Lite model is an explicit opt-in. */
  readonly model?: GeminiImageModel;
  readonly fetcher?: typeof fetch;
  /** 'measure' (default) reports outside-mask drift without changing pixels; 'apply' also inverts it under the mask. */
  readonly driftCorrection?: 'measure' | 'apply';
  /**
   * Full-frame only. 'off' (default) keeps the v3 transport whose outbound bytes the lean runner pins; 'auto' selects the
   * v4 revision and sends a magnified window around a small edit mask (see planGeminiFocusWindow).
   */
  readonly focusWindow?: 'off' | 'auto';
  /**
   * Full-frame only. 'mask' (default) keeps today's feathered native-mask paste. 'selective' narrows accepted change to the
   * cited target boxes (request.targetRects, else a finding-scoped repair footprint) dilated and intersected with the mask,
   * blended multi-band; without a target it keeps the mask support with a multi-band feather. 'protect' runs the exact
   * 'mask' paste, then ramps the eroded interiors of the untargeted taskRegions objects back to the source (see
   * restoreProtectedInteriors); without taskRegions it is byte-identical to 'mask'. The outbound body and execution
   * revision are unchanged: only the paste-back differs.
   */
  readonly pasteMode?: GeminiPasteMode;
  /** Full-frame only. 'report' runs the deterministic collateral gate (change outside the cited boxes) on the result. */
  readonly collateralGate?: 'off' | 'report';
  /**
   * Research-only, full-frame only: the task's object masks on the native frame. In 'selective' mode the interiors are
   * hard-protected (products and props eroded 6 px, people 10 px; a recolor task protects only people and props); in
   * 'protect' mode the same interiors are ramped back to the source (a recolor task protects nothing), and the collateral
   * gate evaluates the full task regions. A size mismatch is ignored and measured (taskRegionsMismatch).
   */
  readonly taskRegions?: GeminiTaskRegions | null;
}
/** Per-task object masks, one byte (or RGBA alpha) per native pixel, nonzero = inside. */
export interface GeminiTaskRegions {
  readonly width: number;
  readonly height: number;
  readonly products: readonly Uint8Array[];
  readonly people: readonly Uint8Array[];
  readonly props: readonly Uint8Array[];
  readonly recolor: boolean;
  /** Recolor targets and background-person targets: allowed area for the gate only, never protected. */
  readonly targets?: readonly Uint8Array[];
  readonly backgroundTargets?: readonly Uint8Array[];
  /**
   * True for hand-prompted calibration masks a live task would not have (measurement taskRegionsOracle=1), so a wave run
   * with them is identifiable as an upper bound.
   */
  readonly oracle: boolean;
}
/** Protect erosion per object kind: the rim stays editable (edge cleanup, contact shadows), the interior is restored. */
export const GEMINI_TASK_PROTECT_ERODE = Object.freeze({ products: 6, props: 6, people: 10 });
export type GeminiTaskProtectErode = Readonly<Record<keyof typeof GEMINI_TASK_PROTECT_ERODE, number>>;
/**
 * The selective-paste protect list for a task; a recolor task edits its products, so only people and props are kept. An
 * object is released only when a cited (or prompt) box puts most of the accepted change on it, never because the native
 * mask happens to be drawn around it.
 */
export function geminiTaskProtect(regions: GeminiTaskRegions, erode: GeminiTaskProtectErode = GEMINI_TASK_PROTECT_ERODE): SelectiveProtectMask[] {
  return [
    ...(regions.recolor ? [] : regions.products.map(mask => ({ mask, erodePx: erode.products, release: 'target' as const }))),
    ...regions.props.map(mask => ({ mask, erodePx: erode.props, release: 'target' as const })),
    ...regions.people.map(mask => ({ mask, erodePx: erode.people, release: 'target' as const })),
  ];
}
function taskRegionsFit(regions: GeminiTaskRegions, width: number, height: number): boolean {
  const pixels = width * height, fits = (masks: unknown) => masks === undefined || Array.isArray(masks) && masks.every(mask => mask instanceof Uint8Array && (mask.length === pixels || mask.length === pixels * 4));
  return isRecord(regions) && regions.width === width && regions.height === height && [regions.products, regions.people, regions.props].every(masks => Array.isArray(masks) && fits(masks)) && fits(regions.targets) && fits(regions.backgroundTargets);
}
const MAX_MEASUREMENTS = 32;
/**
 * Measurements a capped record always keeps when present: the oracle-region provenance and the gate's verdict and strong
 * tier. Base, frame-mapping, drift, detail and selective keys alone reach about 30 on real calls, so an end slice dropped
 * every collateral_* metric. The 'protect' paste's restored-pixel count and the smear lens's collateral_s_smear and
 * collateral_g_edge_shift are reserved too, so a new key is never silently cut.
 */
const RESERVED_MEASUREMENTS: readonly string[] = Object.freeze(['taskRegionsOracle', 'taskRegionsMismatch', 'collateralFlagged', 'collateralGateSkipped', 'collateralAllowedRegionsOnly', 'collateral_d_meanshift_max', 'collateral_a_task_comparea', 'collateral_c_halo_dL_max', 'protectPixelsRestored', 'collateral_s_smear', 'collateral_g_edge_shift']);

/** At most `max` measurements in their original order: the reserved keys present, then the others first come first kept. */
export function capGeminiMeasurements(measurements: Readonly<Record<string, number>>, max = MAX_MEASUREMENTS): Record<string, number> {
  const entries = Object.entries(measurements);
  if (entries.length <= max) return Object.fromEntries(entries);
  const reserved = new Set(RESERVED_MEASUREMENTS.filter(key => key in measurements).slice(0, max));
  let room = max - reserved.size;
  return Object.fromEntries(entries.filter(([key]) => reserved.has(key) || room-- > 0));
}
export interface GeminiImageService {
  status(signal: AbortSignal): Promise<Readonly<{ provider: 'gemini'; model: string; maxCostMicrosPerCall: number; executionRevision: string }>>;
  imageEdit(request: GeneralImageServiceRequest, signal: AbortSignal): Promise<GeneralImageServiceResult>;
  originalReferenceCapability?(): GeneralImageOriginalReferenceCapability;
  imageEditWithOriginalReference?(request: GeneralImageServiceRequest, signal: AbortSignal, reference: OriginalReferenceCall): Promise<GeneralImageServiceResult>;
}

function abortIfNeeded(signal: AbortSignal): void {
  if (signal.aborted) throw new DOMException('Request cancelled.', 'AbortError');
}
async function waitFor<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  abortIfNeeded(signal);
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new DOMException('Request cancelled.', 'AbortError'));
    signal.addEventListener('abort', abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort)).catch(() => {});
  });
}
async function boundedJson(response: Response, limit: number, diagnoseJson = false, signal?: AbortSignal): Promise<unknown> {
  if (!response.ok || !response.body) throw new Error('Gemini service request failed.');
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const item = await reader.read();
      if (item.done) break;
      size += item.value.byteLength;
      if (size > limit) { await reader.cancel(); throw new Error('Gemini response exceeded its limit.'); }
      parts.push(item.value);
    }
  } finally { reader.releaseLock(); }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) { result.set(part, offset); offset += part.byteLength; }
  if (signal) abortIfNeeded(signal);
  try { return JSON.parse(new TextDecoder().decode(result)) as unknown; }
  catch (error) { if (diagnoseJson && error instanceof SyntaxError) throw responseFailure('response-json'); throw error; }
}
// Lite documents no 1:4, 4:1, 1:8 or 8:1 sizes; it keeps the ten ratios every Gemini 3 image model shares.
function canvasFor(width: number, height: number, imageSize: '1K' | '2K', lite = false): Canvas | null {
  const canvases = imageSize === '2K' ? [{ ratio: '3:2', width: 2528, height: 1696 }] : lite ? CANVASES.filter(canvas => LITE_RATIOS.has(canvas.ratio)) : CANVASES;
  const candidates = canvases.filter(canvas => canvas.width >= width && canvas.height >= height);
  candidates.sort((a, b) => Math.abs(Math.log(a.width / a.height / (width / height))) - Math.abs(Math.log(b.width / b.height / (width / height))) || a.width * a.height - b.width * b.height);
  return candidates[0] ?? null;
}
// Exact Nano Banana 2.1 sizes: https://aistudio.google.com/docs/image-generation#aspect-ratios-and-image-size
function fullFrameCanvasFor(width: number, height: number, imageSize: '1K' | '2K', lite = false): Canvas | null {
  const canvases = imageSize === '2K' ? [{ ratio: '3:2', width: 2528, height: 1696 }] : lite ? CANVASES.filter(canvas => LITE_RATIOS.has(canvas.ratio)) : CANVASES;
  const candidates = canvases.filter(canvas => createGeminiFrameMapping(width, height, canvas.width, canvas.height) !== null);
  candidates.sort((a, b) => Math.abs(Math.log(a.width / a.height / (width / height))) - Math.abs(Math.log(b.width / b.height / (width / height))) || a.width * a.height - b.width * b.height);
  return candidates[0] ?? null;
}
function pad(source: Uint8Array, width: number, height: number, canvas: Canvas, x: number, y: number): Uint8Array {
  const output = new Uint8Array(canvas.width * canvas.height * 4);
  for (let row = 0; row < height; row++) output.set(source.subarray(row * width * 4, (row + 1) * width * 4), ((row + y) * canvas.width + x) * 4);
  return output;
}
function maskGuide(mask: Uint8Array, width: number, height: number, canvas: Canvas, x: number, y: number): Uint8Array {
  const guide = new Uint8Array(canvas.width * canvas.height * 4);
  for (let index = 3; index < guide.length; index += 4) guide[index] = 255;
  for (let row = 0; row < height; row++) for (let column = 0; column < width; column++) {
    const source = (row * width + column) * 4;
    const destination = ((row + y) * canvas.width + column + x) * 4;
    guide[destination] = guide[destination + 1] = guide[destination + 2] = mask[source + 3] ?? 0;
  }
  return guide;
}
/** The source-sized window of the padded carrier, padding discarded; the caller zeroes it after use. */
function carrierWindow(candidate: Uint8Array, width: number, height: number, canvas: Canvas, x: number, y: number): Uint8Array {
  const output = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row++) output.set(candidate.subarray(((row + y) * canvas.width + x) * 4, ((row + y) * canvas.width + x + width) * 4), row * width * 4);
  return output;
}
function crop(frame: Uint8Array, source: Uint8Array, mask: Uint8Array | null): Uint8Array {
  const output = new Uint8Array(source);
  for (let offset = 0; offset < output.length; offset += 4) {
    if (mask && mask[offset + 3] === 0) continue;
    output[offset] = frame[offset]!; output[offset + 1] = frame[offset + 1]!; output[offset + 2] = frame[offset + 2]!;
  }
  return output;
}
/** The full-frame instruction; a focus window says it is a magnified crop so the model keeps, never invents, framing. */
export function geminiFullFrameInstruction(carrierWidth: number, carrierHeight: number, focused: boolean, prompt: string): string {
  return focused
    ? `Edit the first image as requested while preserving its exact framing, object positions, scale and perspective. The entire first image is the edit target, with no padding to remove. It is a magnified crop of a larger photo that continues past every edge: do not invent new framing, scene edges, borders or vignettes, and do not reframe, zoom, crop or resize the returned image. Return exactly ${carrierWidth} by ${carrierHeight} pixels. ${prompt}`
    : `Edit the first image as requested while preserving its exact framing, object positions, scale and perspective. The entire first image is the edit target, with no padding to remove. It is a fixed full-frame rendering of the source, not a crop or reference. Do not reframe, zoom, crop, add borders or resize the returned image. Return exactly ${carrierWidth} by ${carrierHeight} pixels. ${prompt}`;
}
function responseFailure(reason: Exclude<GeneralImageImageResponseDiagnostic['reason'], 'image-geometry'>): ImageServiceFailure {
  return new ImageServiceFailure('invalid', 'sent', 'Gemini did not return one admitted JPEG image.', { revision: GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION, reason });
}
function imageBytes(payload: unknown, model: string, canvas: Canvas): Uint8Array {
  if (!isRecord(payload) || payload.status !== 'completed' || payload.model !== model || !Array.isArray(payload.steps)) throw responseFailure('response-envelope');
  const images: unknown[] = [];
  for (const step of payload.steps) {
    if (!isRecord(step) || typeof step.type !== 'string') throw responseFailure('response-envelope');
    if (step.type === 'thought') continue;
    if (step.type !== 'model_output' || !Array.isArray(step.content)) throw responseFailure('response-envelope');
    for (const item of step.content) if (isRecord(item) && item.type === 'image') images.push(item);
  }
  if (images.length !== 1 || !isRecord(images[0])) throw responseFailure('image-count');
  const image = images[0];
  if (image.thought === true || image.uri !== undefined) throw responseFailure('response-envelope');
  if (image.mime_type !== 'image/jpeg') throw responseFailure('image-mime');
  if (typeof image.data !== 'string' || image.data.length > MAX_RESPONSE_BYTES || image.data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(image.data)) throw responseFailure('image-encoding');
  const bytes = Buffer.from(image.data, 'base64');
  if (bytes.toString('base64') !== image.data) throw responseFailure('image-encoding');
  const frame = readGeminiJpegGeometry(bytes);
  if (!frame) throw responseFailure('jpeg-profile');
  if (frame.width !== canvas.width || frame.height !== canvas.height) throw new ImageServiceFailure('invalid', 'sent', 'Gemini did not return one admitted JPEG image.', { revision: GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION, reason: 'image-geometry', expectedWidth: canvas.width, expectedHeight: canvas.height, observedWidth: frame.width, observedHeight: frame.height });
  return bytes;
}

export interface GeminiCarrierComposition {
  /** The decoded carrier already mapped back to target geometry (the focus window, or the native frame); zeroed here. */
  readonly frame: Uint8Array;
  readonly source: Uint8Array;
  readonly mask: Uint8Array | null;
  readonly width: number;
  readonly height: number;
  readonly target: { readonly source: Uint8Array; readonly mask: Uint8Array | null; readonly width: number; readonly height: number };
  readonly focus: GeminiFocusWindow | null;
  /** True for the full-frame mapping; false for the padded carrier, whose paste is the binary crop. */
  readonly fullFrame: boolean;
  readonly driftMode: 'measure' | 'apply';
  readonly pasteMode: GeminiPasteMode;
  readonly gateMode: 'off' | 'report';
  readonly targetRects: readonly GeneralImageInspectionRect[] | null;
  /** Selective and protect modes: protect masks restored unless targeted; when absent, built from taskRegions. */
  readonly protect?: readonly SelectiveProtectMask[] | null;
  /** Native-frame task masks (see GeminiImageServiceOptions.taskRegions); offline replay passes the region pack. */
  readonly taskRegions?: GeminiTaskRegions | null;
  /** Erosion override for the taskRegions protect list (offline sensitivity sweeps); defaults to GEMINI_TASK_PROTECT_ERODE. */
  readonly protectErode?: GeminiTaskProtectErode;
  /** 'protect' ramp override (offline sensitivity sweeps); defaults to PROTECT_RAMP_PX. */
  readonly protectRampPx?: number;
  /** The request prompt: without targetRects, boxes cited in it become the selective target and the gate's allowed area. */
  readonly prompt?: string;
  /** Called after the detail guard, before the native paste (abort and binding checks). */
  readonly checkpoint?: () => void;
}
/**
 * The post-decode pipeline shared by the service and offline replay: drift calibration, paste-back (mask or selective),
 * detail restoration, the detail guard, the focus-window paste, the selective support clamp, the 'protect' interior
 * restoration and the optional gate.
 */
export function composeGeminiCarrierResult(input: GeminiCarrierComposition): { pixels: Uint8Array; measurements: Record<string, number>; facts: string; selective: SelectivePasteResult | null; protectRestore: ProtectRestoreResult | null; gate: CollateralGateReport | null } {
  const { frame, source, mask, width, height, target, focus, fullFrame, driftMode, pasteMode, gateMode } = input;
  const regions = fullFrame && input.taskRegions && taskRegionsFit(input.taskRegions, width, height) ? input.taskRegions : null;
  const regionMeasurement: Record<string, number> = input.taskRegions ? (regions ? { taskRegionsOracle: regions.oracle ? 1 : 0 } : { taskRegionsMismatch: 1 }) : {};
  // Without cited rects, boxes the prompt names (accepted only as a bounded set) stand in as the target.
  let targetRects = input.targetRects;
  if (!targetRects?.length && fullFrame && (pasteMode === 'selective' || pasteMode === 'protect' || gateMode === 'report') && typeof input.prompt === 'string') {
    const parsed = parsePromptTargetBoxes(input.prompt, width, height);
    // 'protect' records the count only when it says something (boxes found, or regions to gate against): the key is not
    // reserved and would otherwise crowd collateral_* metrics out of the 32-key cap.
    if (pasteMode !== 'protect' || parsed.length || regions) regionMeasurement.promptTargetBoxes = parsed.length;
    if (parsed.length) targetRects = parsed;
  }
  // 'protect' on a recolor task protects nothing: the products are the edit, and people and props stay with the mask paste.
  const protect = input.protect ?? (regions && pasteMode === 'selective' ? geminiTaskProtect(regions, input.protectErode) : regions && pasteMode === 'protect' && !regions.recolor ? geminiTaskProtect(regions, input.protectErode) : null);
  let drift: ReturnType<typeof correctGenerativeDrift> | null = null, restored: ReturnType<typeof restoreGenerativeDetail>;
  let selective: SelectivePasteResult | null = null;
  try {
    drift = correctGenerativeDrift(target.source, frame, target.mask, target.width, target.height, { apply: driftMode === 'apply' });
    // A focus window copies its crop unfeathered here; the one feathered paste happens back on the native frame.
    if (fullFrame && pasteMode === 'selective' && !focus) selective = pasteGeminiSelective({ mapped: drift.pixels, source: target.source, width: target.width, height: target.height, mask: target.mask, targetRects, protect });
    restored = restoreGenerativeDetail(target.source, selective ? selective.pixels : fullFrame ? pasteGeminiFullFrame(drift.pixels, target.source, target.mask, target.width, target.height, focus ? 0 : undefined) : crop(drift.pixels, source, mask), target.mask, target.width, target.height);
  } finally { frame.fill(0); drift?.pixels.fill(0); }
  // Restoration keeps strongly de-textured areas as the edit; damped-but-correlated texture is softening and regains source detail.
  const guarded = guardGenerativeDetail(target.source, restored.pixels, target.width, target.height);
  input.checkpoint?.();
  let output = guarded.pixels;
  if (focus) {
    if (pasteMode === 'selective') selective = pasteGeminiSelectiveWindow(guarded.pixels, source, mask, focus, width, height, targetRects, protect);
    output = selective ? selective.pixels : pasteGeminiFocusWindow(guarded.pixels, source, mask!, focus);
    guarded.pixels.fill(0); restored.pixels.fill(0); target.source.fill(0); target.mask!.fill(0);
  }
  // Detail restoration and the guard run after the paste; the selective support is re-imposed so nothing they touch
  // outside it survives.
  if (selective) { const enforced = enforceSelectiveSupport(output, source, selective.support); output.fill(0); output = enforced; }
  // 'protect': the finished 'mask' output, with the untargeted eroded interiors ramped back to the source on the native frame.
  let protectedResult: ProtectRestoreResult | null = null;
  if (fullFrame && pasteMode === 'protect') { protectedResult = restoreProtectedInteriors({ pixels: output, source, width, height, mask, targetRects, protect, rampPx: input.protectRampPx }); output.fill(0); output = protectedResult.pixels; }
  // protectPixelsRestored (reserved) always marks the mode; the instance counts are recorded only when there were instances.
  const protectMeasurement: Record<string, number> = !protectedResult ? {} : protectedResult.measurements.protectInstances > 0 ? { ...protectedResult.measurements } : { protectPixelsRestored: protectedResult.measurements.protectPixelsRestored };
  // The gate never uses the paste mask as its allowed region: the paste already restored everything outside it, so change
  // outside it is zero by construction. Allowed = the cited (or prompt) boxes padded, joined with the task regions' edge
  // band when they are present; with neither there is nothing to compare against and the gate is skipped.
  let gate: CollateralGateReport | null = null;
  const gateMeasurement: Record<string, number> = {};
  if (gateMode === 'report') {
    const boxes = selectiveTargetBoxes(targetRects ?? null, width, height);
    let gateRegions: CollateralRegions | null = null;
    if (regions) {
      gateRegions = buildCollateralRegions({ width, height, people: regions.people, products: regions.products, props: regions.props, targets: regions.targets, backgroundTargets: regions.backgroundTargets, recolor: regions.recolor, extraAllowed: boxes.length ? allowedFromBoxes(boxes, width, height) : null, targetBoxes: boxes });
      if (!boxes.length) gateMeasurement.collateralAllowedRegionsOnly = 1;
    } else if (boxes.length) gateRegions = { width, height, allowed: allowedFromBoxes(boxes, width, height), protected: [], faces: [], subjects: null, band: 0 };
    else gateMeasurement.collateralGateSkipped = 1;
    if (gateRegions) {
      gate = evaluateCollateralGate(source, output, gateRegions);
      gateMeasurement.collateralFlagged = gate.flagged ? 1 : 0;
      // Every metric the report exposes, strong tier first so the 32-key cap trims evidence-tier metrics before them.
      const order = ['d_meanshift_max', 'a_task_comparea', 'c_halo_dL_max', ...Object.keys(gate.metrics)];
      for (const metric of new Set(order)) if (metric in gate.metrics) gateMeasurement[`collateral_${metric}`] = Math.round(gate.metrics[metric as keyof typeof gate.metrics] * 1e6) / 1e6;
    }
  }
  const facts = [guarded.fact, gate ? collateralGateFact(gate) : ''].filter(Boolean).join(' ');
  return { pixels: output, measurements: { ...drift.measurements, ...restored.measurements, ...guarded.measurements, ...(selective ? selective.measurements : {}), ...protectMeasurement, ...regionMeasurement, ...gateMeasurement }, facts, selective, protectRestore: protectedResult, gate };
}

export { GEMINI_PASTE_MODES };
export function createGeminiImageService(options: GeminiImageServiceOptions): GeminiImageService {
  return createGeminiImageServiceInternal(options);
}
/** Explicit configuration negotiates ORIGINAL evidence while retaining the ordinary padded carrier. */
export function createGeminiOriginalReferenceImageService(options: GeminiImageServiceOptions): GeminiImageService {
  return createGeminiImageServiceInternal(options, undefined, false, undefined, true);
}
/** Research-only full-frame mapping; no ordinary worker configuration selects this factory. */
export function createExperimentalGeminiFullFrameImageService(options: GeminiImageServiceOptions): GeminiImageService {
  return createGeminiImageServiceInternal(options, undefined, true);
}
export interface ExperimentalGeminiFullFrameSelectedReferenceImageServiceOptions extends GeminiImageServiceOptions { readonly selectedReference: GeminiSelectedReferenceContext }
/** The research host explicitly selects and discloses one task-bound reference; ordinary requests cannot add one. */
export function createExperimentalGeminiFullFrameSelectedReferenceImageService(options: ExperimentalGeminiFullFrameSelectedReferenceImageServiceOptions): GeminiImageService {
  let selectedReference: PreparedGeminiSelectedReference;
  try { selectedReference = prepareGeminiSelectedReference(options.selectedReference); }
  catch { throw new ImageServiceFailure('input', 'notSent', 'Gemini selected reference context is not admitted.'); }
  return createGeminiImageServiceInternal({ apiKey: options.apiKey, imageSize: options.imageSize, maxCostMicrosPerCall: options.maxCostMicrosPerCall, model: options.model, fetcher: options.fetcher, driftCorrection: options.driftCorrection, focusWindow: options.focusWindow, pasteMode: options.pasteMode, collateralGate: options.collateralGate, taskRegions: options.taskRegions }, undefined, true, selectedReference);
}
export interface ExperimentalGeminiOriginalDetailImageServiceOptions extends GeminiImageServiceOptions { readonly imageSize?: '1K'; readonly originalDetail: GeminiOriginalDetailContext }
/** Explicit experiment opt-in shares one reviewed ORIGINAL detail through the existing transport. */
export function createExperimentalGeminiOriginalDetailImageService(options: ExperimentalGeminiOriginalDetailImageServiceOptions): GeminiImageService {
  if (options.imageSize !== undefined && options.imageSize !== '1K') throw new Error('Gemini original detail experiment requires the 1K carrier.');
  let detail: PreparedGeminiOriginalDetail;
  try { detail = prepareGeminiOriginalDetail(options.originalDetail); }
  catch { throw new ImageServiceFailure('input', 'notSent', 'Gemini original detail context is not admitted.'); }
  return createGeminiImageServiceInternal({ apiKey: options.apiKey, imageSize: '1K', maxCostMicrosPerCall: options.maxCostMicrosPerCall, model: options.model, fetcher: options.fetcher, driftCorrection: options.driftCorrection, focusWindow: options.focusWindow }, detail);
}
function createGeminiImageServiceInternal(options: GeminiImageServiceOptions, originalDetail?: PreparedGeminiOriginalDetail, fullFrame = false, selectedReference?: PreparedGeminiSelectedReference, originalReferenceEnabled = false): GeminiImageService {
  const imageSize = options.imageSize ?? '1K';
  if (imageSize !== '1K' && imageSize !== '2K') throw new Error('Gemini image size is not admitted.');
  const driftMode = options.driftCorrection ?? 'measure';
  if (driftMode !== 'measure' && driftMode !== 'apply') throw new Error('Gemini drift correction mode is not admitted.');
  const focusMode = options.focusWindow ?? 'off';
  // The padded, original-detail and reference carriers bind the whole target; only the plain full-frame mapping may crop.
  if (focusMode !== 'off' && (focusMode !== 'auto' || !fullFrame || selectedReference || originalDetail || originalReferenceEnabled)) throw new Error('Gemini focus window is not admitted.');
  const pasteMode = options.pasteMode ?? 'mask', gateMode = options.collateralGate ?? 'off';
  // 'selective' and 'protect' need the full-frame mapping: the padded carrier's paste is the binary crop.
  if (!GEMINI_PASTE_MODES.includes(pasteMode) || pasteMode !== 'mask' && !fullFrame) throw new Error('Gemini selective paste is not admitted.');
  if (gateMode !== 'off' && (gateMode !== 'report' || !fullFrame)) throw new Error('Gemini collateral gate is not admitted.');
  const taskRegions = options.taskRegions ?? null;
  if (taskRegions !== null && (!fullFrame || originalDetail || originalReferenceEnabled)) throw new Error('Gemini task regions are not admitted.');
  if (selectedReference && (!fullFrame || originalDetail)) throw new Error('Gemini selected reference transport is not admitted.');
  if (originalReferenceEnabled && (fullFrame || originalDetail || selectedReference)) throw new Error('Original reference carrier is not admitted.');
  const imageModel = options.model ?? REVIEWED_MODEL;
  if (imageModel !== REVIEWED_MODEL && imageModel !== GEMINI_IMAGE_LITE_MODEL) throw new Error('Gemini image model is not admitted.');
  const lite = imageModel === GEMINI_IMAGE_LITE_MODEL;
  if (lite && imageSize !== '1K') throw new Error('Gemini Lite image model supports only the 1K carrier.');
  const baseRevision = originalReferenceEnabled
    ? (imageSize === '2K' ? GEMINI_IMAGE_ORIGINAL_REFERENCE_2K_EXECUTION_REVISION : GEMINI_IMAGE_ORIGINAL_REFERENCE_EXECUTION_REVISION)
    : selectedReference
    ? (imageSize === '2K' ? GEMINI_IMAGE_FULL_FRAME_REFERENCE_2K_EXECUTION_REVISION : GEMINI_IMAGE_FULL_FRAME_REFERENCE_EXECUTION_REVISION)
    : fullFrame && focusMode === 'auto' ? (imageSize === '2K' ? GEMINI_IMAGE_FULL_FRAME_FOCUS_2K_EXECUTION_REVISION : GEMINI_IMAGE_FULL_FRAME_FOCUS_EXECUTION_REVISION)
    : fullFrame ? (imageSize === '2K' ? GEMINI_IMAGE_FULL_FRAME_2K_EXECUTION_REVISION : GEMINI_IMAGE_FULL_FRAME_EXECUTION_REVISION) : originalDetail ? GEMINI_IMAGE_ORIGINAL_DETAIL_EXECUTION_REVISION : imageSize === '2K' ? GEMINI_IMAGE_2K_EXECUTION_REVISION : GEMINI_IMAGE_EXECUTION_REVISION;
  const executionRevision = lite ? baseRevision + GEMINI_IMAGE_LITE_REVISION_SUFFIX : baseRevision;
  const key = options.apiKey.trim();
  const cap = options.maxCostMicrosPerCall;
  if (!key || !Number.isSafeInteger(cap) || cap < (lite ? GEMINI_IMAGE_LITE_MIN_RESERVATION_MICROS : GEMINI_IMAGE_MIN_RESERVATION_MICROS) || cap > 100_000_000) throw new Error('Gemini image service configuration is unavailable.');
  const fetcher = options.fetcher ?? fetch;
  // The opaque recipient instance expires with its immutable credential/transport closure.
  const recipientDigest = originalReferenceEnabled ? createHash('sha256').update(INTERACTIONS + '\n' + imageModel + '\n').update(randomBytes(32)).digest('hex') : null;
  const referenceCapability: GeneralImageOriginalReferenceCapability | null = recipientDigest ? Object.freeze({ version: GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA, ready: true, executionRevision, recipientDigest, ...GENERAL_IMAGE_ORIGINAL_REFERENCE_LIMITS }) : null;
  let model: string | null = null;
  let pending: { controller: AbortController; waiters: number; promise: Promise<string> } | null = null;
  async function resolveModel(signal: AbortSignal): Promise<string> {
    const names: string[] = [];
    let next: string | null = null;
    const pages = new Set<string>();
    for (let page = 0; page < 10; page++) {
      const url = new URL(CATALOG);
      url.searchParams.set('pageSize', '1000');
      if (next !== null) url.searchParams.set('pageToken', next);
      const response = await fetcher(url.toString(), { headers: { 'x-goog-api-key': key }, redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]) });
      const payload = await boundedJson(response, MAX_CATALOG_BYTES);
      if (!isRecord(payload) || !Array.isArray(payload.models) || payload.models.length > 1000) throw new Error('Gemini model catalog is invalid.');
      for (const item of payload.models) {
        if (!isRecord(item) || typeof item.name !== 'string' || item.name.length > 128) throw new Error('Gemini model catalog is invalid.');
        names.push(item.name.replace(/^models\//, ''));
      }
      if (payload.nextPageToken === undefined || payload.nextPageToken === '') { next = null; break; }
      if (typeof payload.nextPageToken !== 'string' || payload.nextPageToken.length > 512 || pages.has(payload.nextPageToken)) throw new Error('Gemini model catalog is invalid.');
      next = payload.nextPageToken; pages.add(next);
    }
    if (next !== null) throw new Error('Gemini model catalog is incomplete.');
    if (lite) { if (!names.includes(GEMINI_IMAGE_LITE_MODEL)) throw new Error('Gemini Lite image model is unavailable.'); return GEMINI_IMAGE_LITE_MODEL; }
    const family = names.map(name => ({ name, version: /^gemini-nano-banana-(\d+)(?:\.(\d+))?(?:-.+)?$/.exec(name) }))
      .filter(item => item.version !== null)
      .sort((a, b) => Number(b.version![1]) - Number(a.version![1]) || Number(b.version![2] ?? 0) - Number(a.version![2] ?? 0) || Number(a.name !== REVIEWED_MODEL) - Number(b.name !== REVIEWED_MODEL));
    if (family[0]?.name !== REVIEWED_MODEL) throw new Error('Latest Gemini image model or price is unavailable.');
    return REVIEWED_MODEL;
  }
  async function status(signal: AbortSignal) {
    abortIfNeeded(signal);
    if (model === null) {
      if (pending === null) {
        const controller = new AbortController();
        const entry = { controller, waiters: 0, promise: Promise.resolve('') };
        entry.promise = resolveModel(controller.signal).then(value => {
          if (pending === entry && !controller.signal.aborted) model = value;
          return value;
        });
        pending = entry;
      }
      const entry = pending;
      entry.waiters++;
      try { await waitFor(entry.promise, signal); }
      finally {
        entry.waiters--;
        if (entry.waiters === 0) {
          if (model === null) entry.controller.abort();
          if (pending === entry) pending = null;
        }
      }
    }
    abortIfNeeded(signal);
    if (model === null) throw new Error('Gemini model catalog is unavailable.');
    return Object.freeze({ provider: 'gemini' as const, model, maxCostMicrosPerCall: cap, executionRevision });
  }
  async function imageEdit(request: GeneralImageServiceRequest, signal: AbortSignal, referenceCall?: OriginalReferenceCall): Promise<GeneralImageServiceResult> {
      abortIfNeeded(signal);
      const callReference = referenceCall && recipientDigest ? resolveOriginalReferenceCall(referenceCall, request, recipientDigest, signal) : null;
      if (referenceCall ? !originalReferenceEnabled || !callReference || request.reference?.source !== 'ORIGINAL' : request.reference !== undefined) throw new ImageServiceFailure('input', 'notSent', 'Original reference execution is not admitted.');
      if (!Number.isSafeInteger(request.maxCostMicros) || request.maxCostMicros < cap || typeof request.prompt !== 'string' || !request.prompt.trim() || request.prompt.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters) throw new ImageServiceFailure('input', 'notSent', 'Gemini image request is not admitted.');
      if ((originalDetail || fullFrame || originalReferenceEnabled) && (!request.imageService || request.imageService.provider !== 'gemini' || request.imageService.model !== imageModel || request.imageService.executionRevision !== executionRevision || request.imageService.maxCostMicrosPerCall !== cap)) throw new ImageServiceFailure('input', 'notSent', 'Gemini execution identity is not admitted.');
      const source = decodeGeneralImagePixels(request.source);
      const mask = request.mask === null ? null : decodeGeneralImagePixels(request.mask);
      const { width, height } = request.source;
      const canvas = fullFrame ? fullFrameCanvasFor(width, height, imageSize, lite) : canvasFor(width, height, imageSize, lite);
      if (!source || !canvas || request.mask !== null && (!mask || request.mask.width !== width || request.mask.height !== height)) throw new ImageServiceFailure('input', 'notSent', 'Gemini image dimensions are unsupported.');
      const frameMapping = fullFrame ? createGeminiFrameMapping(width, height, canvas.width, canvas.height) : null;
      if (fullFrame && !frameMapping) throw new ImageServiceFailure('input', 'notSent', 'Gemini full-frame mapping is not admitted.');
      // A small mask is sent as a magnified window on the same carrier; everything outside it stays the source's bytes.
      const focus = frameMapping && focusMode === 'auto' ? planGeminiFocusWindow(mask, width, height, canvas.width, canvas.height) : null;
      const mapping = focus ? focus.mapping : frameMapping;
      const target = focus ? { source: cropGeminiFocusWindow(source, focus), mask: cropGeminiFocusWindow(mask!, focus), width: focus.width, height: focus.height } : { source, mask, width, height };
      const binding = originalDetail || fullFrame || originalReferenceEnabled ? { taskId: request.taskId, intentEpoch: request.intentEpoch, prompt: request.prompt, maxCostMicros: request.maxCostMicros, referenceSource: request.reference?.source, width, height, rgbaBase64: request.source.rgbaBase64, maskWidth: request.mask?.width ?? null, maskHeight: request.mask?.height ?? null, maskRgbaBase64: request.mask?.rgbaBase64 ?? null } : null;
      const stillBound = () => !binding || request.imageService?.provider === 'gemini' && request.imageService.model === imageModel && request.imageService.executionRevision === executionRevision && request.imageService.maxCostMicrosPerCall === cap && request.taskId === binding.taskId && request.intentEpoch === binding.intentEpoch && request.prompt === binding.prompt && request.maxCostMicros === binding.maxCostMicros && request.reference?.source === binding.referenceSource && request.source.width === binding.width && request.source.height === binding.height && request.source.rgbaBase64 === binding.rgbaBase64 && (request.mask?.width ?? null) === binding.maskWidth && (request.mask?.height ?? null) === binding.maskHeight && (request.mask?.rgbaBase64 ?? null) === binding.maskRgbaBase64;
      const x = mapping ? 0 : Math.floor((canvas.width - width) / 2), y = mapping ? 0 : Math.floor((canvas.height - height) / 2);
      let detailParts: ReturnType<typeof geminiOriginalDetailParts> = [];
      if (originalDetail) {
        try { detailParts = geminiOriginalDetailParts(originalDetail, request.source, source, mask, request.taskId, request.intentEpoch, x, y); }
        catch { throw new ImageServiceFailure('input', 'notSent', 'Gemini original detail target binding is not admitted.'); }
      }
      let selectedReferenceParts: ReturnType<typeof geminiSelectedReferenceParts> = [];
      if (selectedReference || callReference) {
        try { selectedReferenceParts = geminiSelectedReferenceParts((callReference ?? selectedReference)!, request.source, source, mask, request.taskId, request.intentEpoch); }
        catch { throw new ImageServiceFailure('input', 'notSent', 'Gemini selected reference target binding is not admitted.'); }
      }
      let model: string;
      try { ({ model } = await status(signal)); }
      catch { throw new ImageServiceFailure('model-unavailable', 'notSent'); }
      if (!stillBound()) throw new ImageServiceFailure('input', 'notSent', fullFrame ? 'Gemini full-frame target binding changed.' : 'Gemini original detail target binding changed.');
      const sourceImage = Buffer.from(encodeRgba8Png({ width: canvas.width, height: canvas.height, data: mapping ? prepareGeminiFullFrame(target.source, mapping) : pad(source, width, height, canvas, x, y) })).toString('base64');
      const input: { type: string; text?: string; mime_type?: string; data?: string }[] = [
        { type: 'text', text: mapping
          ? geminiFullFrameInstruction(canvas.width, canvas.height, focus !== null, request.prompt)
          : `Edit the first image as requested while preserving its exact alignment. The image is centered on a transparent padded canvas. ${request.prompt}` },
        { type: 'image', mime_type: 'image/png', data: sourceImage },
      ];
      if (mask) input.push({ type: 'text', text: 'The following image is an edit mask: white marks editable areas and black marks protected areas. It is not an image to add to the result.' }, { type: 'image', mime_type: 'image/png', data: Buffer.from(encodeRgba8Png({ width: canvas.width, height: canvas.height, data: mapping ? prepareGeminiFullFrameMask(target.mask!, mapping) : maskGuide(mask, width, height, canvas, x, y) })).toString('base64') });
      input.push(...detailParts, ...selectedReferenceParts);
      abortIfNeeded(signal);
      const body = JSON.stringify({ model, input, store: false, tools: [], generation_config: { max_output_tokens: 4096, thinking_level: 'minimal', tool_choice: 'none' }, response_format: { type: 'image', mime_type: 'image/jpeg', aspect_ratio: canvas.ratio, image_size: imageSize } });
      if ((selectedReference || originalReferenceEnabled) && Buffer.byteLength(body, 'utf8') > GEMINI_IMAGE_REFERENCE_MAX_REQUEST_BYTES) throw new ImageServiceFailure('input', 'notSent', 'Gemini selected reference request exceeded its byte limit.');
      abortIfNeeded(signal);
      if (referenceCall && (!recipientDigest || !consumeOriginalReferenceSend(referenceCall, request, recipientDigest, body, GEMINI_IMAGE_REFERENCE_MAX_REQUEST_BYTES, signal))) throw new ImageServiceFailure('input', 'notSent', 'Original reference disclosure is no longer current.');
      let response: Response;
      try { response = await fetcher(INTERACTIONS, { method: 'POST', headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' }, redirect: 'error', signal,
        body }); }
      catch { throw new ImageServiceFailure('unknown', 'unknown'); }
      if (!response.ok) { await response.body?.cancel().catch(() => undefined); throw imageFailureForStatus(response.status); }
      const payload = await boundedJson(response, MAX_RESPONSE_BYTES, true, signal);
      if (!stillBound()) throw new ImageServiceFailure('invalid', 'sent', fullFrame ? 'Gemini full-frame target binding changed.' : 'Gemini original detail target binding changed.');
      abortIfNeeded(signal);
      const bytes = imageBytes(payload, model, canvas);
      let decoded: Uint8Array;
      try { decoded = await decodeGeminiJpeg(bytes, canvas.width, canvas.height, signal, imageSize); }
      catch (error) { if (!signal.aborted && error instanceof GeminiJpegDecodeFailure) throw responseFailure('image-decode'); throw error; }
      abortIfNeeded(signal);
      // Every carrier re-renders through the model and JPEG: colour drift is calibrated outside the mask (and removed under
      // it only in 'apply' mode), then structurally unedited areas regain source detail.
      // A focus window runs drift, restoration and the detail guard inside the window, then pastes under (mask ∩ window).
      const frame = mapping ? mapGeminiFullFrame(decoded, mapping) : carrierWindow(decoded, width, height, canvas, x, y);
      const targetRects = pasteMode !== 'mask' || gateMode === 'report' ? requestTargetRects(request) : null;
      const composed = composeGeminiCarrierResult({ frame, source, mask, width, height, target, focus, fullFrame: mapping !== null, driftMode, pasteMode, gateMode, targetRects, taskRegions, prompt: request.prompt,
        checkpoint: () => { abortIfNeeded(signal); if (!stillBound()) throw new ImageServiceFailure('invalid', 'sent', fullFrame ? 'Gemini full-frame target binding changed.' : 'Gemini original detail target binding changed.'); } });
      const output = composed.pixels;
      const pixels = encodeGeneralImagePixels(width, height, output);
      if (!pixels) throw new ImageServiceFailure('invalid', 'sent', 'Gemini returned invalid pixel data.');
      // Carrier coverage describes the input transport, never proof that the model preserves registration.
      // The result protocol admits 32 measurements (best-of then keeps its own only while they fit); the provenance and the
      // gate's verdict and strong tier are reserved, and the gate's other metrics come last, so its evidence-tier ones drop first.
      const measurements = capGeminiMeasurements({ sourceWidth: width, sourceHeight: height, carrierWidth: canvas.width, carrierHeight: canvas.height,
        carrierSourceX: x, carrierSourceY: y, carrierSourceAreaFraction: width * height / (canvas.width * canvas.height),
        providerOutputWidth: canvas.width, providerOutputHeight: canvas.height, transportResampled: 0,
        ...(focus ? geminiFocusWindowMeasurements(focus) : mapping ? geminiFrameMappingMeasurements(mapping) : {}), ...composed.measurements });
      return { pixels, summary: composed.facts ? `External image-edit candidate received. ${composed.facts}` : 'External image-edit candidate received.', measurements, chargedMicros: cap, costStatus: 'upper-bound' };
  }
  return Object.freeze({
    status,
    imageEdit: (request: GeneralImageServiceRequest, signal: AbortSignal) => imageEdit(request, signal),
    ...(referenceCapability ? {
      originalReferenceCapability: () => referenceCapability,
      imageEditWithOriginalReference: (request: GeneralImageServiceRequest, signal: AbortSignal, reference: OriginalReferenceCall) => {
        if (!reference) return Promise.reject(new ImageServiceFailure('input', 'notSent', 'Original reference execution is not admitted.'));
        return imageEdit(request, signal, reference);
      },
    } : {}),
  });
}
