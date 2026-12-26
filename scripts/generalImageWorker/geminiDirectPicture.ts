/**
 * The call behind a direct picture: the person's words and their photo, as JPEG, to one fixed recipient, and the reply
 * laid into the photo (`laidInReply.ts`). No planner, no mask picture and no wording of ours beyond the place of a mark.
 */
import { Buffer } from 'node:buffer';
import { setImmediate } from 'node:timers/promises';
import { DIRECT_PICTURE_SERVICE, directPictureWords } from '@/lib/automation/generalImage/directPicture';
import { directPictureFrame } from '@/lib/automation/generalImage/directPictureFrame';
import type { DirectPictureRequest } from '@/lib/automation/generalImage/directPictureProtocol';
import { prepareLayIn, type LaidInRect } from '@/lib/automation/generalImage/laidInReply';
import { asksForNewSurroundings, movesAThing } from '@/lib/automation/generalImage/newPictureRequest';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { withoutFrame } from '@/lib/automation/generalImage/replyFrame';
import { coveredByReply, placeReply } from '@/lib/automation/generalImage/replyPlacement';
import { isCutOut } from '@/lib/automation/generalImage/seeThroughPhoto';
import type { GeneralImageImageReceipt, GeneralImageServiceResult } from '@/lib/automation/generalImage/types';
import { isRecord } from '@/lib/guards';
import { isAnsweredAsModel, type AnsweredModelGuard } from './answeredModel';
import { runWorkerRaster } from './computePool';
import { laidInMark, readDirectPictureMark } from './directPictureMark';
import { geminiRegionalSourceJpeg } from './geminiEditInput';
import { mapGeminiFullFrame, mapGeminiMovedFrame, prepareGeminiFullFrame } from './geminiFrameMapping';
import {
  boundedErrorBodyAllowNonOk, boundedJson, GEMINI_GENERATION_BLOCK_CODES, geminiPayloadContainsImage, imageBytes, MAX_CATALOG_BYTES, MAX_RESPONSE_BYTES,
  responseFailure, summarizeGeminiResponseEnvelope, type GeminiInteractions,
} from './geminiImageService';
import { decodeGeminiJpeg, GeminiJpegDecodeFailure } from './geminiJpegDecode';
import { reportImageDispatchSize, reportImageUploadStarting } from './imageDispatchSize';
import { IMAGE_ESCALATION_RECIPIENTS, recordImageEscalation } from './imageEscalationReceipt';
import { geminiDirectPictureCostBound, geminiImageActualCost, geminiImagePublishedPrice, geminiNoImageActualCost, geminiTotalsOnlyCost } from './imagePrices';
import { ImageServiceFailure, imageFailureForStatus, markImageQuotaRefusal } from './imageServiceFailure';
import { isBlankReply } from './paidCarrierFrameCheck';
import { attachAdapterSettlementEvidence, type AdapterSettlementEvidence } from './paidImageCall';
import { archivePaidProviderInputs, archivePaidProviderResponse } from './paidResponseArchive';
import { admitImageRequest } from './postedImageRequests';

const INTERACTIONS = IMAGE_ESCALATION_RECIPIENTS.gemini;
const MODEL = DIRECT_PICTURE_SERVICE.model;
/** Measured replies take 11 to 16 seconds. */
const REPLY_TIMEOUT_MS = 90_000;
const UPLOADED_AFTER_MS = 1_500;

export interface GeminiDirectPictureOptions {
  /** The image service's own door to Google, opened with the same key. */
  readonly google: GeminiInteractions;
  /** Shared with that service, so one reply from another model stops both. */
  readonly answered: AnsweredModelGuard;
  readonly replyTimeoutMs?: number;
}
export type DirectPictureCall = (request: DirectPictureRequest, signal: AbortSignal) => Promise<GeneralImageServiceResult>;

/** JPEG has no transparency: what is see-through is sent, and compared, as white. Fresh bytes; alpha is 255. */
function onWhite(rgba: Uint8Array): Uint8Array {
  const flat = new Uint8Array(rgba);
  for (let at = 0; at < flat.length; at += 4) {
    const alpha = flat[at + 3]!;
    if (alpha === 255) continue;
    for (let channel = 0; channel < 3; channel += 1) flat[at + channel] = Math.round((flat[at + channel]! * alpha + 255 * (255 - alpha)) / 255);
    flat[at + 3] = 255;
  }
  return flat;
}

/** Readies the photo for its reply, once: what was sent, with the photo's own transparency. */
function layInto(photo: Uint8Array, original: Uint8Array, width: number, height: number): () => ReturnType<typeof prepareLayIn> {
  let ready: ReturnType<typeof prepareLayIn> | null = null;
  return () => {
    if (ready) return ready;
    const own = new Uint8Array(photo);
    for (let at = 3; at < own.length; at += 4) own[at] = original[at]!;
    ready = prepareLayIn(own, width, height);
    return ready;
  };
}

const both = (one: LaidInRect | null, other: LaidInRect | null): LaidInRect | null => (one && other ? {
  left: Math.max(one.left, other.left), top: Math.max(one.top, other.top), right: Math.min(one.right, other.right), bottom: Math.min(one.bottom, other.bottom),
} : one ?? other);

/** What a reply cost, and what the ledger is told about it. */
interface Settled { readonly receipt: GeneralImageImageReceipt; readonly evidence: AdapterSettlementEvidence }
interface Quote { readonly boundMicros: number; readonly reservedMicros: number; readonly disclosure: GeneralImageImageReceipt['disclosure'] }

const pictureMicros = geminiImagePublishedPrice(MODEL, '2K')!;
const withoutPicture = ({ boundMicros, reservedMicros, disclosure }: Quote): Settled => ({
  receipt: Object.freeze({ chargedMicros: pictureMicros, costStatus: 'upper-bound', reservedMicros, disclosure, usageStatus: 'estimated-failed-no-image' }),
  evidence: { quoteMicros: boundMicros, failedWithoutImage: true, failedNoImageEstimateMicros: pictureMicros, invalidUsageFlag: false },
});
const atMost = ({ boundMicros, reservedMicros, disclosure }: Quote, invalidUsageFlag: boolean): Settled => ({
  receipt: Object.freeze({ chargedMicros: boundMicros, costStatus: 'upper-bound', reservedMicros, disclosure }),
  evidence: { quoteMicros: boundMicros, invalidUsageFlag },
});
const reported = (actual: NonNullable<ReturnType<typeof geminiImageActualCost>>, { boundMicros, reservedMicros, disclosure }: Quote): Settled => ({
  receipt: { ...actual, costStatus: 'actual', reservedMicros, disclosure },
  evidence: { quoteMicros: boundMicros, reportedUsage: { ...actual, costStatus: 'actual' } },
});

/** A reply that is an error: free where Google documents it (400 and 5xx without usage), else its usage, else one picture. */
function settleError(status: number, payload: unknown, rawText: string | null, google: GeminiInteractions, quote: Quote): Settled {
  const usage = isRecord(payload) ? payload.usage ?? (isRecord(payload.error) ? payload.error.usage : undefined) : undefined;
  const ours = !isRecord(payload) || payload.model === undefined || isAnsweredAsModel(MODEL, payload.model);
  const actual = ours ? geminiImageActualCost(MODEL, usage, '2K') : null;
  if (actual) return reported(actual, quote);
  if (usage !== undefined) return atMost(quote, true);
  // https://ai.google.dev/gemini-api/docs/billing: "If your request fails with a 400 or 500 error, you won't be charged".
  if (status !== 400 && status < 500) return withoutPicture(quote);
  const upstreamFailure = google.failureOf(status, payload, rawText);
  const { reservedMicros, disclosure } = quote;
  return {
    receipt: Object.freeze({ chargedMicros: 0, costStatus: 'reported', reservedMicros, disclosure, usageStatus: 'not-billed-provider-docs', upstreamFailure }),
    evidence: { ...withoutPicture(quote).evidence, notBilledPerProviderDocs: true, upstreamFailure },
  };
}

/** A completed reply: its reported usage, or the whole bound when that cannot be read. */
function settleReply(payload: unknown, quote: Quote): Settled {
  const usage = isRecord(payload) ? payload.usage : undefined;
  const ours = isRecord(payload) && isAnsweredAsModel(MODEL, payload.model);
  if (!ours) return atMost(quote, usage !== undefined);
  const hasPicture = geminiPayloadContainsImage(payload);
  const actual = geminiImageActualCost(MODEL, usage, '2K') ?? (hasPicture ? null : geminiNoImageActualCost(MODEL, usage));
  if (actual) return reported(actual, quote);
  const totals = geminiTotalsOnlyCost(MODEL, usage);
  if (totals) return reported({ ...totals, chargedMicros: Math.max(totals.chargedMicros, quote.boundMicros) }, quote);
  return usage === undefined && !hasPicture ? withoutPicture(quote) : atMost(quote, usage !== undefined);
}

export function createGeminiDirectPicture(options: GeminiDirectPictureOptions): DirectPictureCall {
  const { google, answered } = options;
  const replaced = (dispatch: 'sent' | 'notSent', payload?: unknown, receipt?: GeneralImageImageReceipt) => new ImageServiceFailure('model-unavailable', dispatch, 'The reply named another model.',
    dispatch === 'sent' ? responseFailure('response-envelope', undefined, summarizeGeminiResponseEnvelope(payload, MODEL)).diagnostic : undefined, 'model-replaced', receipt);

  return async (request, signal) => {
    if (signal.aborted) throw new ImageServiceFailure('unknown', 'notSent');
    const { imageService, source, maxCostMicros: reservedMicros } = request;
    if (imageService.provider !== DIRECT_PICTURE_SERVICE.provider || imageService.model !== MODEL || answered.replaced(MODEL)) throw replaced('notSent');
    const { width, height } = source;
    const plan = directPictureFrame(width, height);
    if (!plan) throw new ImageServiceFailure('input', 'notSent', 'No picture size of the service fits this photo.');
    const { canvas, mapping } = plan;

    const prepared = await runWorkerRaster(signal, () => {
      const pixels = decodeGeneralImagePixels(source), marked = request.mark ? decodeGeneralImagePixels(request.mark) : null;
      if (!pixels || request.mark && !marked) throw new ImageServiceFailure('input', 'notSent', 'The photo could not be read.');
      const photo = onWhite(pixels);
      const read = marked ? readDirectPictureMark(marked, width, height) : null;
      if (marked && !read) throw new ImageServiceFailure('input', 'notSent', 'The mark is empty.');
      const mark = read && { ...laidInMark(read, request), moves: movesAThing(request.words) };
      const words = directPictureWords(request.words, read && read.place, request.share);
      const picture = geminiRegionalSourceJpeg(prepareGeminiFullFrame(photo, mapping), canvas.width, canvas.height);
      if (!picture) throw new ImageServiceFailure('input', 'notSent', 'The photo could not be prepared.');
      return { pixels, photo, mark, words, picture };
    });
    const { words } = prepared, behind = asksForNewSurroundings(request.words, isCutOut({ width, height, data: prepared.pixels }));
    const boundMicros = geminiDirectPictureCostBound(MODEL, canvas.width, canvas.height, Buffer.byteLength(words, 'utf8'));
    if (boundMicros === null || boundMicros > reservedMicros) throw new ImageServiceFailure('billing', 'notSent', 'The picture could cost more than was set aside for it.');
    const body = JSON.stringify({
      model: MODEL,
      input: [{ type: 'text', text: words }, { type: 'image', mime_type: 'image/jpeg', data: prepared.picture }],
      store: false, tools: [], generation_config: { thinking_level: 'minimal', tool_choice: 'none' },
      response_format: { type: 'image', mime_type: 'image/jpeg', aspect_ratio: canvas.ratio, image_size: '2K' },
    });
    // Stop gets a turn before anything is recorded or sent.
    await setImmediate();
    if (signal.aborted) throw new ImageServiceFailure('unknown', 'notSent');
    const markPosted = await admitImageRequest(INTERACTIONS, body);
    reportImageDispatchSize(canvas.width, canvas.height);
    const requestBytes = Buffer.byteLength(body, 'utf8');
    await recordImageEscalation({ recipient: INTERACTIONS, model: MODEL, executionRevision: imageService.executionRevision, requestBytes, quotedMicros: boundMicros, crop: { x: 0, y: 0, width, height } }, signal);
    const quote: Quote = { boundMicros, reservedMicros, disclosure: { scope: 'full-frame', referenceCount: 0, outboundBytes: requestBytes } };
    try { await archivePaidProviderInputs(body); }
    catch { throw new ImageServiceFailure('input', 'notSent', 'The evaluator could not archive the image input.'); }
    if (signal.aborted) throw new ImageServiceFailure('unknown', 'notSent');
    if (answered.replaced(MODEL)) throw replaced('notSent');
    markPosted();
    reportImageUploadStarting();

    // A sent call cannot be taken back, so Stop does not cut it: its bill is still wanted.
    const upstream = new AbortController();
    const timer = setTimeout(() => { upstream.abort(); }, options.replyTimeoutMs ?? REPLY_TIMEOUT_MS);
    timer.unref?.();
    // The wait is long; the photo's half of the lay-in is done in it, once the upload is through.
    const layIn = layInto(prepared.photo, prepared.pixels, width, height);
    const early = setTimeout(() => { try { layIn(); } catch { /* It is tried again, and its fault told, when the reply is in. */ } }, UPLOADED_AFTER_MS);
    early.unref?.();
    let payload: unknown;
    try {
      let response: Response;
      try { response = await google.post(body, upstream.signal); }
      catch { throw new ImageServiceFailure('unknown', 'unknown', 'Image service did not reply.'); }
      if (!response.ok) {
        const { payload: errorPayload, rawText } = await boundedErrorBodyAllowNonOk(response, MAX_CATALOG_BYTES, upstream.signal);
        if (isRecord(errorPayload)) answered.record(MODEL, errorPayload.model);
        const settled = settleError(response.status, errorPayload, rawText, google, quote);
        const error = isRecord(errorPayload) && isRecord(errorPayload.error) ? errorPayload.error : null, code = error?.code;
        const base = imageFailureForStatus(response.status);
        const failure = new ImageServiceFailure(typeof code === 'string' && GEMINI_GENERATION_BLOCK_CODES.has(code) ? 'content' : base.kind, 'sent', base.message, undefined, undefined, settled.receipt);
        if (response.status === 429 && (code === 'quota_exceeded' || typeof code !== 'string' && error?.status === 'RESOURCE_EXHAUSTED')) markImageQuotaRefusal(failure);
        await archivePaidProviderResponse(errorPayload).catch(() => undefined);
        throw attachAdapterSettlementEvidence(failure, settled.evidence);
      }
      try { payload = await boundedJson(response, MAX_RESPONSE_BYTES, true, upstream.signal); }
      catch (error) {
        if (upstream.signal.aborted) throw new ImageServiceFailure('unknown', 'unknown', 'Image service did not reply.');
        const settled = atMost(quote, false);
        const failure = error instanceof ImageServiceFailure
          ? new ImageServiceFailure(error.kind, 'sent', error.message, error.diagnostic, error.reason, settled.receipt)
          : new ImageServiceFailure('invalid', 'sent', 'The reply could not be read.', undefined, undefined, settled.receipt);
        throw attachAdapterSettlementEvidence(failure, settled.evidence);
      }
    } finally { clearTimeout(timer); clearTimeout(early); }

    const { receipt, evidence } = settleReply(payload, quote);
    const stopped = () => new ImageServiceFailure('unknown', 'sent', 'Image edit stopped after dispatch; usage settled.', undefined, undefined, receipt);
    try {
      await archivePaidProviderResponse(payload);
      if (signal.aborted) throw stopped();
      if (isRecord(payload) && answered.record(MODEL, payload.model)) throw replaced('sent', payload, receipt);
      return await runWorkerRaster(signal, async () => {
        const returned = imageBytes(payload, MODEL, canvas, receipt, null, MODEL);
        const reply = await decodeGeminiJpeg(returned.bytes, returned.width, returned.height, signal, '2K');
        const mapped = mapGeminiFullFrame(reply, mapping);
        if (isBlankReply(mapped, prepared.photo, null, width * height)) throw new ImageServiceFailure('invalid', 'sent', 'The picture came back empty.', undefined, undefined, receipt);
        const moved = placeReply(prepared.photo, mapped, width, height), placed = moved ? mapGeminiMovedFrame(reply, mapping, moved) : mapped;
        const bare = withoutFrame(placed, prepared.photo, width, height, request.words);
        const { rect, ...laid } = layIn()(bare?.reply ?? placed, prepared.mark, both(bare && bare.inside, moved && coveredByReply(moved, width, height)), behind);
        const pixels = encodeGeneralImagePixels(rect.right - rect.left, rect.bottom - rect.top, laid.pixels);
        if (!pixels) throw new ImageServiceFailure('invalid', 'sent', 'The picture could not be laid into the photo.', undefined, undefined, receipt);
        return attachAdapterSettlementEvidence({
          pixels, summary: 'The picture was laid into the photo.', ...receipt,
          measurements: {
            sourceWidth: width, sourceHeight: height, carrierWidth: canvas.width, carrierHeight: canvas.height, providerPayloadBytes: requestBytes,
            laidInLeft: rect.left, laidInTop: rect.top, laidInWhole: Number(laid.extent === 'whole'), laidInCut: Number(laid.cut), laidInBehind: Number(behind), laidInShare: laid.changedShare, laidInRest: laid.restDelta,
            laidInShiftX: moved?.dx ?? 0, laidInShiftY: moved?.dy ?? 0, laidInScaleX: moved?.scaleX ?? 1, laidInScaleY: moved?.scaleY ?? 1,
          },
        } satisfies GeneralImageServiceResult, evidence);
      });
    } catch (error) {
      const failure = signal.aborted ? stopped()
        : error instanceof GeminiJpegDecodeFailure ? responseFailure('image-decode', receipt)
        : error instanceof ImageServiceFailure ? new ImageServiceFailure(error.kind, 'sent', error.message, error.diagnostic, error.reason, receipt)
        : new ImageServiceFailure('unknown', 'sent', error instanceof Error ? error.message : 'The picture could not be laid into the photo.', undefined, undefined, receipt);
      throw attachAdapterSettlementEvidence(failure, evidence);
    }
  };
}
