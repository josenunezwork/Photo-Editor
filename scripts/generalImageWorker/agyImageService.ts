/**
 * Image edits through the person's signed-in agy. The crop, the paste, the drift correction and the
 * collateral gate are the Gemini service's own steps: agy only takes the place of its network call, so the same part of
 * the photo leaves the device and every pixel outside the edit area is put back from the source.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { existsSync, readFileSync } from 'node:fs';
import jpeg from 'jpeg-js';
import { isRecord } from '@/lib/guards';
import { DESKTOP_AGY_VERSION_WAIT_MS } from '@/lib/platform/host/desktopBridgeContract';
import { AGY_IMAGE_NOMINAL_CEILING_MICROS, AGY_PLAN_RESULT, agyImageVersionRefusal } from '@/lib/shell/agyPlan';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { GENERAL_IMAGE_SERVICE_FAILURE_COPY, type GeneralImageServiceFailureReason } from '@/lib/automation/generalImage/errors';
import { GEMINI_IMAGE_DEFAULT_MODEL, geminiMaskBox, planGeminiRequest } from '@/lib/automation/generalImage/paidImagePlan';
import { detectPaidPatchKind } from '@/lib/automation/generalImage/paidPatchPrompt';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageImageReceipt, GeneralImageImageServiceDescriptor, GeneralImageServiceRequest, GeneralImageServiceResult } from '@/lib/automation/generalImage/types';
import { AGY_CLI_DEFAULT_EXECUTABLE, AGY_CLI_PROFILE, verifyAgyExecutable, type AgyCliExecutableProfile, type VerifiedClaudeExecutable } from './agyCliProcess';
import { AGY_IMAGE_SIGNED_OUT, AGY_IMAGE_WALL_MS, AgyImageFailure, type AgyImageFailureReason, agyImagePromptNamesFile, agySignedIn, runAgyImageCall, sweepAgyImageFolders, type AgyImageCall, type AgyImageInput } from './agyImageProcess';
import { PlannerExecutableProfileError, recheckClaudeExecutable } from './claudeCliProcess';
import { HOMEBREW_TREE, resolveOwnPath } from './codexCliProcess';
import { createGeminiFrameMapping, mapGeminiFullFrame } from './geminiFrameMapping';
import { readGeminiPngGeometry } from './geminiHardMask';
import { createGeminiFullFrameImageService, GEMINI_IMAGE_MIN_RESERVATION_MICROS } from './geminiImageService';
import { decodeGeminiJpeg, readGeminiJpegGeometry } from './geminiJpegDecode';
import { classifyDetailRestorationIntent, generativePreservationMode, isContourColourSeamIntent, isNoSourceRestoreIntent } from './generativeDetailRestoration';
import { reportImageDispatchSize, reportImageUploadStarting, withImageDispatchSize } from './imageDispatchSize';
import { IMAGE_ESCALATION_RECIPIENTS, recordImageEscalation, withImageEscalationAudit } from './imageEscalationReceipt';
import { ImageServiceFailure, type ImageFailureKind, markImageNoRoomRefusal, markImageQuotaRefusal } from './imageServiceFailure';
import type { GeneralImageImageService } from './mixedBackend';
import { isNativeProgram } from './nativeProgram';
import { attachAdapterSettlementEvidence } from './paidImageCall';
import { admitImageRequest, withPostedImageRequests } from './postedImageRequests';

/** `full-frame-v4-nb3-v1` names the Gemini window plan it shares, which `sentPhotoShare.ts` reads to measure the crop. */
export const AGY_IMAGE_EXECUTION_REVISION = 'agy-image-full-frame-v4-nb3-v1';
export { AGY_IMAGE_NOMINAL_CEILING_MICROS };
/** agy answers in about a megapixel; anything past this is not decoded. */
const MAX_REPLY_PIXELS = 2_000_000;
const MAX_REPLY_ASPECT_CHANGE = 1.08;
const REPLY_JPEG_QUALITY = 95;
/** The agy call itself is limited to 180 s; the borrowed pipeline waits a little longer so that it never ends first. */
const PIPELINE_WAIT_MS = AGY_IMAGE_WALL_MS + 30_000;
/** How long a status answer trusts the last sign-in check; an edit always asks again. */
const SIGN_IN_TRUST_MS = 30_000;

export interface AgyImageServiceOptions {
  readonly executablePath?: string;
  /** The approved build; the same one the agy planner or critic of this run uses. */
  readonly executableProfile?: AgyCliExecutableProfile;
  /**
   * The desktop app's saved choices (`engine-preferences.json`). Read again before every start of agy: unless it still says
   * that agy makes pictures, no new call is made, whatever this engine was started with.
   */
  readonly choiceFile?: string;
  /** Told once per reason why agy cannot make images now. */
  readonly onUnavailable?: (reason: string) => void;
  /** Tests only: how the child runs. */
  readonly process?: Pick<AgyImageCall, 'wallMs' | 'retryWaitMs' | 'killGraceMs' | 'resultRoot'>;
}

const TURNED_OFF = 'Antigravity is no longer chosen for pictures on the Power screen, so no new picture goes to it. Restart the image engine to use the new choice.';
/** Whether the person's saved choice still is agy. A file that cannot be read says no. Synchronous, so nothing comes between the answer and the start. */
function stillChosen(file: string | undefined): boolean {
  if (file === undefined) return true;
  try {
    const saved: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return isRecord(saved) && saved.pictures === 'agy';
  } catch { return false; }
}

/**
 * Why agy may not run from `path`: the rule the Mac app found it by, asked again here because a folder can be opened to
 * others while the engine runs. A path that leads nowhere is not this rule's to explain.
 */
const openToOthers = (path: string): string | null => existsSync(path) && resolveOwnPath(path, HOMEBREW_TREE) === null
  ? `Other accounts can change the agy at ${path} or a folder on the way to it, so it was not used.` : null;

interface RequestBody { readonly model: string; readonly prompt: string; readonly images: readonly AgyImageInput[]; readonly canvas: Size; readonly aspectRatio?: string }
interface Size { readonly width: number; readonly height: number }

/** Reads the borrowed request body: its words in order, and its pictures in order. */
function readBody(raw: string): RequestBody {
  const body: unknown = JSON.parse(raw);
  if (!isRecord(body) || typeof body.model !== 'string' || !Array.isArray(body.input)) throw new Error('Unexpected image request.');
  const words: string[] = [], images: AgyImageInput[] = [];
  for (const part of body.input) {
    if (!isRecord(part)) throw new Error('Unexpected image request.');
    if (part.type === 'text' && typeof part.text === 'string') words.push(part.text);
    else if (part.type === 'image' && typeof part.data === 'string') images.push({ bytes: Buffer.from(part.data, 'base64'), extension: part.mime_type === 'image/png' ? 'png' : 'jpg' });
    else throw new Error('Unexpected image request.');
  }
  const first = images[0], canvas = first && (first.extension === 'png' ? readGeminiPngGeometry(first.bytes) : readGeminiJpegGeometry(first.bytes));
  if (!canvas) throw new Error('Unexpected image request.');
  const ratio = isRecord(body.response_format) ? body.response_format.aspect_ratio : undefined;
  return { model: body.model, prompt: words.join('\n'), images, canvas, ...(typeof ratio === 'string' ? { aspectRatio: ratio } : {}) };
}

/** agy picks its own size, so its picture is brought to the canvas that was sent before anything is pasted. */
async function onCanvas(bytes: Uint8Array, canvas: Size, signal: AbortSignal): Promise<Buffer> {
  const undecodable = (why: string) => new AgyImageFailure('no-image', true, `agy’s image ${why}.`);
  const png = readGeminiPngGeometry(bytes), size = png ?? readGeminiJpegGeometry(bytes);
  if (!size) throw undecodable('could not be read');
  if (size.width * size.height > MAX_REPLY_PIXELS) throw undecodable('is larger than expected');
  const change = size.width / size.height / (canvas.width / canvas.height);
  if (Math.max(change, 1 / change) > MAX_REPLY_ASPECT_CHANGE) throw undecodable('has another shape than the one sent');
  if (!png && size.width === canvas.width && size.height === canvas.height) return Buffer.from(bytes);
  const mapping = createGeminiFrameMapping(canvas.width, canvas.height, size.width, size.height);
  if (!mapping) throw undecodable('has another shape than the one sent');
  let pixels: Uint8Array;
  try { pixels = png ? (await decodePngPixels(bytes)).data : await decodeGeminiJpeg(bytes, size.width, size.height, signal); }
  catch { throw undecodable('could not be read'); }
  return Buffer.from(jpeg.encode({ data: mapGeminiFullFrame(pixels, mapping), width: canvas.width, height: canvas.height }, REPLY_JPEG_QUALITY).data);
}

/** The app's own ledger: every call that may have reached agy settles at $0, whatever came of it. What Google counts is not known here. */
function notBilled<T extends object>(target: T): T {
  return attachAdapterSettlementEvidence(target, { quoteMicros: AGY_IMAGE_NOMINAL_CEILING_MICROS, subscriptionNotBilled: true });
}
function receiptOf(disclosure: GeneralImageImageReceipt['disclosure']): GeneralImageImageReceipt {
  return Object.freeze({ chargedMicros: 0, costStatus: 'reported', reservedMicros: AGY_IMAGE_NOMINAL_CEILING_MICROS, usageStatus: 'no-charge-reported', ...(disclosure ? { disclosure } : {}) });
}

/** The kind, and the reason the person is told, of each way agy can fail. */
const FAILURES: Partial<Record<AgyImageFailureReason, readonly [ImageFailureKind, GeneralImageServiceFailureReason?]>> = {
  quota: ['rate', 'agy-used-up'], capacity: ['rate', 'agy-no-room'], 'signed-out': ['auth'], refused: ['model-unavailable'],
  'no-image': ['invalid'], 'no-picture': ['invalid', 'agy-no-picture'], unconfirmed: ['invalid', 'unchecked-send'],
};
function processFailure(error: AgyImageFailure): ImageServiceFailure {
  const { reason, message, sent } = error;
  const [kind, told] = reason === 'no-image' && !sent ? ['unknown' as const] : FAILURES[reason] ?? ['unknown' as const];
  const failure = new ImageServiceFailure(kind, sent ? 'sent' : 'notSent', message, undefined, told, sent ? receiptOf(undefined) : undefined);
  // Both let the next service be offered, for a long or a short while. An unchecked send, or no picture, never does.
  if (reason === 'quota') markImageQuotaRefusal(failure);
  else if (reason === 'capacity') markImageNoRoomRefusal(failure);
  return sent ? notBilled(failure) : failure;
}

const tooSoft = () => new ImageServiceFailure('input', 'notSent', GENERAL_IMAGE_SERVICE_FAILURE_COPY['agy-too-soft'], undefined, 'agy-too-soft');
/**
 * Whether the app takes only the light from the reply and keeps the photo's own detail (`restoreGenerativeDetail`), so that
 * the size of the reply does not matter. Everything else pastes what agy drew.
 */
function keepsOwnDetail({ prompt, patchKind, mask }: GeneralImageServiceRequest): boolean {
  if ((patchKind ?? detectPaidPatchKind(prompt)) !== undefined || generativePreservationMode(prompt) !== 'tone') return false;
  const intent = classifyDetailRestorationIntent(prompt);
  return mask === null || !isNoSourceRestoreIntent(intent) && !isContourColourSeamIntent(prompt, intent);
}
/** Whether size is why a marked area has no crop: the shared plan has one for the middle of the same area. */
function areaTooLarge({ source: photo, mask, prompt, patchKind }: GeneralImageServiceRequest): boolean {
  const { width, height } = photo, source = decodeGeneralImagePixels(photo), marked = mask && decodeGeneralImagePixels(mask), box = marked && geminiMaskBox(marked, width, height);
  if (!source || !box) return false;
  const middle = new Uint8Array(marked.length), across = Math.min(box.width, 256), down = Math.min(box.height, 256);
  const left = box.x + ((box.width - across) >> 1), top = box.y + ((box.height - down) >> 1);
  for (let y = top; y < top + down; y++) middle.fill(255, (y * width + left) * 4, (y * width + left + across) * 4);
  return !!planGeminiRequest({
    width, height, source, mask: middle, prompt, imageSize: '1K', focusMode: 'auto', canvasModel: GEMINI_IMAGE_DEFAULT_MODEL, cropOnly: true,
    patchKind: patchKind ?? detectPaidPatchKind(prompt), graphicPrint: false, hardMask: false,
  }).envelope?.focus;
}

export type AgyImageService = GeneralImageImageService & {
  /** Whether a picture asked for now would be sent to agy, its sign-in aside. Every edit asks the same question again. */
  usable(): Promise<boolean>;
};

export function createAgyImageService(options: AgyImageServiceOptions = {}): AgyImageService {
  const path = options.executablePath ?? AGY_CLI_DEFAULT_EXECUTABLE;
  void sweepAgyImageFolders();
  const descriptor: GeneralImageImageServiceDescriptor = Object.freeze({
    provider: 'agy', model: GEMINI_IMAGE_DEFAULT_MODEL, maxCostMicrosPerCall: AGY_IMAGE_NOMINAL_CEILING_MICROS, executionRevision: AGY_IMAGE_EXECUTION_REVISION,
  });
  let verified: VerifiedClaudeExecutable | null = null, told = '', signedInAt = -Infinity;
  const unavailable = (reason: string, kind: 'auth' | 'model-unavailable'): never => {
    if (told !== reason) { told = reason; options.onUnavailable?.(reason); }
    throw new ImageServiceFailure(kind, 'notSent', reason);
  };

  /**
   * An agy the person still wants for pictures: a compiled program of a version this app was tried with, unchanged since it
   * was measured. Sends nothing. Whichever setting named the build, its own `--version` line decides.
   */
  async function allowed(signal: AbortSignal): Promise<VerifiedClaudeExecutable> {
    const deadline = performance.now() + DESKTOP_AGY_VERSION_WAIT_MS;
    if (!stillChosen(options.choiceFile)) return unavailable(TURNED_OFF, 'model-unavailable');
    const open = openToOthers(path);
    if (open !== null) return unavailable(open, 'model-unavailable');
    let executable = verified, native = true;
    const profile = options.executableProfile ?? AGY_CLI_PROFILE;
    try {
      if (executable) await recheckClaudeExecutable(executable, signal, deadline);
      else {
        // Of the file the path leads to through links, and before that file is asked for its version.
        native = await isNativeProgram(path);
        if (native) executable = await verifyAgyExecutable(path, signal, deadline, profile);
      }
    } catch (error) {
      verified = null;
      signal.throwIfAborted();
      return unavailable(isRecord(error) && error.code === 'ENOENT' ? 'agy is not installed.'
        : error instanceof PlannerExecutableProfileError ? 'The installed agy is not the build approved for this run.' : 'agy could not be checked.', 'model-unavailable');
    }
    if (!native || executable === null) return unavailable(`The agy at ${path} is a launcher script, so this app cannot check which version it runs. Install agy’s own program to use it for pictures.`, 'model-unavailable');
    // The check above has just proved that this build prints exactly the profile's version line.
    const refusal = agyImageVersionRefusal(profile.versionLine);
    if (refusal !== null) return unavailable(refusal, 'model-unavailable');
    verified = executable;
    return executable;
  }

  /** That agy, signed in. */
  async function ready(signal: AbortSignal, askAgain: boolean): Promise<VerifiedClaudeExecutable> {
    const executable = await allowed(signal);
    if (askAgain || performance.now() - signedInAt > SIGN_IN_TRUST_MS) {
      signedInAt = -Infinity;
      if (!await agySignedIn(executable, signal)) {
        signal.throwIfAborted();
        return unavailable(AGY_IMAGE_SIGNED_OUT, 'auth');
      }
      signedInAt = performance.now();
    }
    told = '';
    return executable;
  }

  /** Before each start inside one edit: the file that was checked is still that file, nobody else can change it, and agy is still chosen. Its real path is what runs. */
  async function program(executable: VerifiedClaudeExecutable, signal: AbortSignal): Promise<string> {
    try { await recheckClaudeExecutable(executable, signal, performance.now() + 15_000); }
    catch { throw signal.aborted ? new AgyImageFailure('stopped', false, 'The image edit was stopped.') : new AgyImageFailure('refused', false, 'The installed agy changed, so it was not used.'); }
    const open = openToOthers(path);
    if (open !== null) throw new AgyImageFailure('refused', false, open);
    if (!stillChosen(options.choiceFile)) throw new AgyImageFailure('refused', false, TURNED_OFF);
    return executable.path;
  }

  async function imageEdit(request: GeneralImageServiceRequest, signal: AbortSignal): Promise<GeneralImageServiceResult> {
    if (JSON.stringify(request.imageService) !== JSON.stringify(descriptor)) throw new ImageServiceFailure('input', 'notSent', 'The agy image request names another service.');
    // Only the instruction is read: the words around it are the app's own.
    if (agyImagePromptNamesFile(request.prompt)) throw new ImageServiceFailure('input', 'notSent', GENERAL_IMAGE_SERVICE_FAILURE_COPY['names-local-file'], undefined, 'names-local-file');
    let executable: VerifiedClaudeExecutable;
    try { executable = await ready(signal, true); }
    catch (error) { throw error instanceof ImageServiceFailure ? error : new ImageServiceFailure('unknown', 'notSent'); }
    // The worker's own audit and repeat check must see agy, not the Gemini address the borrowed steps would report.
    const outside = AsyncLocalStorage.snapshot();
    let ended = null as unknown, sent = false, canvas = null as Size | null;
    const fetcher = (async (_url: unknown, init?: RequestInit) => {
      if (init?.method !== 'POST') return Response.json({ models: [{ name: `models/${GEMINI_IMAGE_DEFAULT_MODEL}` }] });
      try {
        const raw = String(init.body), body = readBody(raw);
        const markPosted = await outside(admitImageRequest, IMAGE_ESCALATION_RECIPIENTS.agy, raw);
        markPosted();
        sent = true;
        const reply = await runAgyImageCall({ ...options.process, program: () => program(executable, signal), images: body.images, prompt: body.prompt, ...(body.aspectRatio ? { aspectRatio: body.aspectRatio } : {}), signal });
        const image = await onCanvas(reply, body.canvas, signal);
        return Response.json({ status: 'completed', model: body.model, steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/jpeg', data: image.toString('base64') }] }] });
      } catch (error) { ended = error; throw error; }
    }) as typeof fetch;
    const pipeline = createGeminiFullFrameImageService({
      // No key exists on this route: the borrowed service only checks that one is set, and its fetcher never uses it.
      apiKey: 'unused-agy-subscription', fetcher, maxCostMicrosPerCall: GEMINI_IMAGE_MIN_RESERVATION_MICROS,
      imageSize: '1K', focusWindow: 'auto', regionalMask: 'envelope', allowApprovedReference: false,
      requestTimeoutMs: PIPELINE_WAIT_MS, regionalTimeoutMs: PIPELINE_WAIT_MS,
    });
    const sizes = {
      onSize: (size: Size) => { canvas = size; outside(reportImageDispatchSize, size.width, size.height); },
      onUploadStarting: () => { outside(reportImageUploadStarting); },
    };
    try {
      const borrowed = await pipeline.status(signal);
      const { chargedMicros: _charged, costStatus: _status, usage: _usage, disclosure, ...result } = await withPostedImageRequests(new Map(), false, () => withImageDispatchSize(sizes, () => withImageEscalationAudit(borrowed, async (body, auditSignal) => {
        // The window and the canvas the shared plan chose. This is before the disclosure is recorded and before agy starts.
        if (canvas && Math.min(canvas.width / body.crop.width, canvas.height / body.crop.height) < 1 && !keepsOwnDetail(request)) throw tooSoft();
        await outside(recordImageEscalation, { ...body, recipient: IMAGE_ESCALATION_RECIPIENTS.agy, executionRevision: descriptor.executionRevision, quotedMicros: 0 }, auditSignal);
        return true;
      }, () => pipeline.imageEdit({ ...request, imageService: borrowed, maxCostMicros: borrowed.maxCostMicrosPerCall }, signal))));
      return notBilled({ ...result, summary: `${result.summary} ${AGY_PLAN_RESULT}`, chargedMicros: 0, costStatus: 'reported' as const, ...(disclosure ? { disclosure } : {}) });
    } catch (error) {
      if (ended instanceof AgyImageFailure) throw processFailure(ended);
      if (ended instanceof ImageServiceFailure) throw ended;
      if (!sent && request.cropOnly && error instanceof ImageServiceFailure && error.reason === 'local-mask-required' && areaTooLarge(request)) throw tooSoft();
      if (!sent) throw error instanceof ImageServiceFailure ? new ImageServiceFailure(error.kind, 'notSent', error.message, error.diagnostic, error.reason) : new ImageServiceFailure('unknown', 'notSent');
      const failure = error instanceof ImageServiceFailure ? error : null;
      throw notBilled(new ImageServiceFailure(failure?.kind ?? 'unknown', 'sent', failure?.message, failure?.diagnostic, failure?.reason, receiptOf(failure?.receipt?.disclosure)));
    }
  }
  return Object.freeze({
    async status(signal: AbortSignal) { await ready(signal, false); return descriptor; },
    usable: () => allowed(new AbortController().signal).then(() => true, () => false),
    imageEdit: (request: GeneralImageServiceRequest, signal: AbortSignal) => imageEdit(request, signal),
  });
}
