/**
 * Image edits through the person's signed-in agy, at no API cost. The crop, the paste, the drift correction and the
 * collateral gate are the Gemini service's own steps: agy only takes the place of its network call, so the same part of
 * the photo leaves the device and every pixel outside the edit area is put back from the source.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import jpeg from 'jpeg-js';
import { isRecord } from '@/lib/guards';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { GEMINI_IMAGE_DEFAULT_MODEL } from '@/lib/automation/generalImage/paidImagePlan';
import type { GeneralImageImageReceipt, GeneralImageImageServiceDescriptor, GeneralImageServiceRequest, GeneralImageServiceResult } from '@/lib/automation/generalImage/types';
import { AGY_CLI_DEFAULT_EXECUTABLE, AGY_CLI_PROFILE, verifyAgyExecutable, type AgyCliExecutableProfile, type VerifiedClaudeExecutable } from './agyCliProcess';
import { AGY_IMAGE_SIGNED_OUT, AGY_IMAGE_WALL_MS, AgyImageFailure, agyImagePromptNamesFile, agySignedIn, runAgyImageCall, sweepAgyImageFolders, type AgyImageCall, type AgyImageInput } from './agyImageProcess';
import { PlannerExecutableProfileError, recheckClaudeExecutable } from './claudeCliProcess';
import { createGeminiFrameMapping, mapGeminiFullFrame } from './geminiFrameMapping';
import { readGeminiPngGeometry } from './geminiHardMask';
import { createGeminiFullFrameImageService, GEMINI_IMAGE_MIN_RESERVATION_MICROS } from './geminiImageService';
import { decodeGeminiJpeg, readGeminiJpegGeometry } from './geminiJpegDecode';
import { IMAGE_ESCALATION_RECIPIENTS, recordImageEscalation, withImageEscalationAudit } from './imageEscalationReceipt';
import { ImageServiceFailure, markImageQuotaRefusal } from './imageServiceFailure';
import type { GeneralImageImageService } from './mixedBackend';
import { attachAdapterSettlementEvidence } from './paidImageCall';
import { admitImageRequest, withPostedImageRequests } from './postedImageRequests';

/** `full-frame-v4-nb3-v1` names the Gemini window plan it shares, which `sentPhotoShare.ts` reads to measure the crop. */
export const AGY_IMAGE_EXECUTION_REVISION = 'agy-image-full-frame-v4-nb3-v1';
/**
 * The wire and the ledger need a hold above zero, so a call holds one millionth of a dollar and settles at zero. No
 * amount of money is behind it, as with the agy planner's nominal ceiling.
 */
export const AGY_IMAGE_NOMINAL_CEILING_MICROS = 1;
/** agy answers in about a megapixel; anything past this is not decoded. */
const MAX_REPLY_PIXELS = 2_000_000;
const MAX_REPLY_ASPECT_CHANGE = 1.08;
const REPLY_JPEG_QUALITY = 95;
/** The agy call itself is limited to 180 s; the borrowed pipeline waits a little longer so that it never ends first. */
const PIPELINE_WAIT_MS = AGY_IMAGE_WALL_MS + 30_000;
/** How long a status answer trusts the last sign-in check; an edit always asks again. */
const SIGN_IN_TRUST_MS = 30_000;
const NOT_BILLED = 'Made by Google through your Antigravity sign-in, not billed.';
const NAMES_A_PLACE = 'The edit has a slash or another sign that could name a file on this device, so it was not sent. Say it without that sign.';

export interface AgyImageServiceOptions {
  readonly executablePath?: string;
  /** The approved build; the same one the agy planner or critic of this run uses. */
  readonly executableProfile?: AgyCliExecutableProfile;
  /** Told once per reason why agy cannot make images now. */
  readonly onUnavailable?: (reason: string) => void;
  /** Tests only: how the child runs. */
  readonly process?: Pick<AgyImageCall, 'wallMs' | 'retryWaitMs' | 'killGraceMs' | 'resultRoot'>;
}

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

/** Every call that may have reached agy settles at $0, whatever came of it. */
function notBilled<T extends object>(target: T): T {
  return attachAdapterSettlementEvidence(target, { quoteMicros: AGY_IMAGE_NOMINAL_CEILING_MICROS, subscriptionNotBilled: true });
}
function receiptOf(disclosure: GeneralImageImageReceipt['disclosure']): GeneralImageImageReceipt {
  return Object.freeze({ chargedMicros: 0, costStatus: 'reported', reservedMicros: AGY_IMAGE_NOMINAL_CEILING_MICROS, usageStatus: 'no-charge-reported', ...(disclosure ? { disclosure } : {}) });
}

function processFailure(error: AgyImageFailure): ImageServiceFailure {
  const { reason, message } = error;
  if (!error.sent) return new ImageServiceFailure(reason === 'signed-out' ? 'auth' : reason === 'file-path' ? 'input' : 'unknown', 'notSent', message, undefined, reason === 'file-path' ? 'invalid-input' : undefined);
  // Capacity is still short after its one retry, or the plan's limit is used up: both move on to the next provider.
  const refused = reason === 'quota' || reason === 'capacity';
  const failure = new ImageServiceFailure(refused ? 'rate' : reason === 'no-image' || reason === 'unconfirmed' ? 'invalid' : reason === 'signed-out' ? 'auth' : 'unknown', 'sent', message, undefined, undefined, receiptOf(undefined));
  if (refused) markImageQuotaRefusal(failure);
  return notBilled(failure);
}

export function createAgyImageService(options: AgyImageServiceOptions = {}): GeneralImageImageService {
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

  /** The approved agy build, unchanged since it was measured, and signed in. Sends nothing. */
  async function ready(signal: AbortSignal, askAgain: boolean): Promise<VerifiedClaudeExecutable> {
    const deadline = performance.now() + 15_000;
    let executable = verified;
    try {
      if (executable) await recheckClaudeExecutable(executable, signal, deadline);
      else executable = await verifyAgyExecutable(path, signal, deadline, options.executableProfile ?? AGY_CLI_PROFILE);
    } catch (error) {
      verified = null;
      signal.throwIfAborted();
      return unavailable(isRecord(error) && error.code === 'ENOENT' ? 'agy is not installed.'
        : error instanceof PlannerExecutableProfileError ? 'The installed agy is not the build approved for this run.' : 'agy could not be checked.', 'model-unavailable');
    }
    verified = executable;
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

  async function imageEdit(request: GeneralImageServiceRequest, signal: AbortSignal): Promise<GeneralImageServiceResult> {
    if (JSON.stringify(request.imageService) !== JSON.stringify(descriptor)) throw new ImageServiceFailure('input', 'notSent', 'The agy image request names another service.');
    // Only the instruction is read: the words around it are the app's own.
    if (agyImagePromptNamesFile(request.prompt)) throw processFailure(new AgyImageFailure('file-path', false, NAMES_A_PLACE));
    let executable: VerifiedClaudeExecutable;
    try { executable = await ready(signal, true); }
    catch (error) { throw error instanceof ImageServiceFailure ? error : new ImageServiceFailure('unknown', 'notSent'); }
    // The worker's own audit and repeat check must see agy, not the Gemini address the borrowed steps would report.
    const outside = AsyncLocalStorage.snapshot();
    let ended = null as unknown, sent = false;
    const fetcher = (async (_url: unknown, init?: RequestInit) => {
      if (init?.method !== 'POST') return Response.json({ models: [{ name: `models/${GEMINI_IMAGE_DEFAULT_MODEL}` }] });
      try {
        const raw = String(init.body), body = readBody(raw);
        const markPosted = await outside(admitImageRequest, IMAGE_ESCALATION_RECIPIENTS.agy, raw);
        markPosted();
        sent = true;
        const reply = await runAgyImageCall({ ...options.process, executable, images: body.images, prompt: body.prompt, ...(body.aspectRatio ? { aspectRatio: body.aspectRatio } : {}), signal });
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
    try {
      const borrowed = await pipeline.status(signal);
      const { chargedMicros: _charged, costStatus: _status, usage: _usage, disclosure, ...result } = await withPostedImageRequests(new Map(), false, () => withImageEscalationAudit(borrowed, async (body, auditSignal) => {
        await outside(recordImageEscalation, { ...body, recipient: IMAGE_ESCALATION_RECIPIENTS.agy, executionRevision: descriptor.executionRevision, quotedMicros: 0 }, auditSignal);
        return true;
      }, () => pipeline.imageEdit({ ...request, imageService: borrowed, maxCostMicros: borrowed.maxCostMicrosPerCall }, signal)));
      return notBilled({ ...result, summary: `${result.summary} ${NOT_BILLED}`, chargedMicros: 0, costStatus: 'reported' as const, ...(disclosure ? { disclosure } : {}) });
    } catch (error) {
      if (ended instanceof AgyImageFailure) throw processFailure(ended);
      if (ended instanceof ImageServiceFailure) throw ended;
      if (!sent) throw error instanceof ImageServiceFailure ? new ImageServiceFailure(error.kind, 'notSent', error.message, error.diagnostic, error.reason) : new ImageServiceFailure('unknown', 'notSent');
      const failure = error instanceof ImageServiceFailure ? error : null;
      throw notBilled(new ImageServiceFailure(failure?.kind ?? 'unknown', 'sent', failure?.message, failure?.diagnostic, failure?.reason, receiptOf(failure?.receipt?.disclosure)));
    }
  }
  return Object.freeze({
    async status(signal: AbortSignal) { await ready(signal, false); return descriptor; },
    imageEdit: (request: GeneralImageServiceRequest, signal: AbortSignal) => imageEdit(request, signal),
  });
}
