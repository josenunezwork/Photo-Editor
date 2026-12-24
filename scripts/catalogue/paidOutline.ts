import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { paidOutlineEligible } from '@/lib/automation/generalImage/paidOutlineEligibility';
import { admitPaidOutline } from '@/lib/automation/generalImage/paidOutlineMatte';
import { isRecord } from '@/lib/guards';
import {
  buildGeminiOutlineBody, GEMINI_OUTLINE_MODEL, GEMINI_OUTLINE_REVISION, parseGeminiOutlineReply,
  planGeminiOutlineCanvas, renderGeminiOutlineCarrier,
} from '../generalImageWorker/geminiOutlineRequest';
import { decodeSourceSrgb } from '../marketplaceBatch/decode';
import type { PaidDoor, PaidRefusal } from '../quality/paidDoor';
import type { SentPhotos } from '../quality/sentPhotos';
import { hash } from './identity';
import type { MethodRunRow } from './methodRun';
import { openPaidOutlineLedger, type PaidOutlineLedger, type PaidOutlinePricing, type PaidOutlineSettlement } from './paidOutlineSpend';
import { atomic, directory } from './storage';

/**
 * The release command's opt-in paid outline (`--paid-outline --spend-cap USD`). For each photo Method held because no
 * on-device outline separated the product, one 1K copy of the photo is sent to the provider, and the alpha of its reply
 * is admitted (or not) by `admitPaidOutline`. Only that alpha is kept, as a matte Method then runs with; the reply's
 * colours never reach an output. Every photo leaves through a door (`paidDoor.ts`), which decides whether it may.
 */

export interface PaidOutlinePhoto {
  readonly source: string;
  /**
   * `outcome-unknown`: a call was made and no clear answer came back, so the photo may have been paid for. `kept-here`: it
   * could have been afforded, and stayed for another reason, such as a person who may be in it.
   */
  readonly status: 'admitted' | 'refused' | 'failed' | 'not-sent' | 'kept-here' | 'outcome-unknown';
  readonly reason?: string;
  readonly cached?: true;
  /** The unanswered call was made by an earlier run; this run sent nothing for the photo. */
  readonly earlier?: true;
  /** A copy of the photo left this computer in this run, whatever came back. */
  readonly left?: true;
  /** The answer came in this run and its cost could not be read, so the full hold counts. */
  readonly costUnread?: true;
}
export interface PaidOutlineSummary {
  readonly model: string;
  readonly revision: string;
  readonly eligible: number;
  /** Photos that left this computer in this run. */
  readonly sent: number;
  readonly admitted: number;
  readonly refused: number;
  /** Photos this run got no usable answer for, calls with an unknown outcome included. */
  readonly failed: number;
  /** Answers reused from an earlier run of this output folder; nothing was sent for them. */
  readonly cached: number;
  /** Eligible photos left unsent: the next call could have passed the cap, an earlier call stopped the run, or an earlier run's call for the photo has no known outcome. */
  readonly notSent: number;
  /** Photos that were not allowed to leave. Left out when there are none. */
  readonly keptHere?: number;
  /** Photos whose call has no known outcome, from this run or an earlier one. Left out when there are none. */
  readonly unknown?: number;
  readonly spend: { readonly capMicros: number; readonly reservePerPhotoMicros: number; readonly thisRunMicros: number; readonly ledgerMicros: number };
  readonly photos: readonly PaidOutlinePhoto[];
}
export interface PaidOutlineOutcome { readonly summary: PaidOutlineSummary; readonly mattes: string; readonly admittedSources: readonly string[] }

interface Receipt {
  readonly schema: 'catalogue-paid-outline-v1'; readonly source: string; readonly sourceSha256: string;
  readonly revision: string; readonly model: string; readonly status: 'admitted' | 'refused' | 'outcome-unknown'; readonly reason?: string;
  readonly measures?: unknown; readonly canvas?: unknown; readonly chargedMicros: number; readonly costStatus: PaidOutlineSettlement;
  readonly usage?: unknown;
}

const subjectRoute = (row: MethodRunRow): string | null => {
  const subject = isRecord(row.execution) ? row.execution.subject : undefined;
  return isRecord(subject) && typeof subject.route === 'string' ? subject.route : null;
};

/** The held photos a paid outline may answer, in a stable order. Lifestyle holds and unread files are never sent. */
export function paidOutlineCandidates(rows: readonly MethodRunRow[]): MethodRunRow[] {
  return rows.filter(row => row.status === 'needs-check' && row.holdReason === undefined && row.sourceSha256 !== null
    && row.outputs.length === 0 && paidOutlineEligible(row.failures, subjectRoute(row)))
    .sort((a, b) => a.source < b.source ? -1 : a.source > b.source ? 1 : 0);
}

const usd = (micros: number) => '$' + (micros / 1_000_000).toFixed(2);

function mattePng(alpha: Uint8Array, width: number, height: number): Buffer {
  // An opaque grey PNG: `--mattes` reads the first channel when the file has no transparency.
  const png = new PNG({ width, height });
  for (let i = 0, o = 0; i < alpha.length; i++, o += 4) {
    png.data[o] = png.data[o + 1] = png.data[o + 2] = alpha[i]!;
    png.data[o + 3] = 255;
  }
  return PNG.sync.write(png);
}

export interface PaidOutlineRun {
  /** The folder of originals and the release output folder. */
  readonly input: string; readonly out: string;
  readonly rows: readonly MethodRunRow[];
  /** Absent: nothing is sent, and only the answers earlier runs of this folder paid for are read. */
  readonly capMicros?: number;
  readonly pricing: PaidOutlinePricing;
  /** Decides for each photo whether it may leave, holds the money and sends it. Needed only with a cap. */
  readonly door?: PaidDoor;
  /** Photos that need no paid outline, because this computer made a picture of them already: nothing new is sent for them. */
  readonly finished?: ReadonlySet<string>;
  /** Photos another stage saw a person in, or could not clear: nothing new is sent for them, and the report says so. */
  readonly people?: ReadonlySet<string>;
  /** Which photos left this computer before, from any output folder, and where their answers are. */
  readonly photos?: SentPhotos;
  readonly model?: string;
  /** The most photos to send in this run, whatever the cap would still allow. */
  readonly maxPhotos?: number;
  /** The person's explicit word to send again the photos whose earlier call has no known outcome. They may be charged twice. */
  readonly retryUnknown?: boolean;
  readonly concurrency?: number;
  readonly log?: (line: string) => void;
  /** Told of each photo as it is finished with. */
  readonly done?: (photo: PaidOutlinePhoto) => void;
}

export async function runPaidOutline(input: PaidOutlineRun): Promise<PaidOutlineOutcome> {
  const model = input.model ?? GEMINI_OUTLINE_MODEL;
  const reserveMicros = input.pricing.reserve(model) ?? 0;
  if (input.capMicros !== undefined && (!Number.isSafeInteger(reserveMicros) || reserveMicros < 1)) {
    throw new Error('Paid outline has no price for ' + model + '; nothing was sent.');
  }
  const root = join(input.out, 'outline'), mattes = join(root, 'mattes'), receipts = join(root, 'receipts');
  for (const path of [root, mattes, receipts]) await directory(path);
  const ledger = await openPaidOutlineLedger(join(root, 'spend-ledger.jsonl'), input.capMicros ?? 1);
  // Everything after the opening is in here, so also a run that fails while it reads earlier answers closes its record.
  try { return await outlineWith(input, ledger, { model, reserveMicros, root, mattes, receipts }); } finally { await ledger.close(); }
}

async function outlineWith(input: PaidOutlineRun, ledger: PaidOutlineLedger, { model, reserveMicros, root, mattes, receipts }: {
  readonly model: string; readonly reserveMicros: number; readonly root: string; readonly mattes: string; readonly receipts: string;
}): Promise<PaidOutlineOutcome> {
  const candidates = paidOutlineCandidates(input.rows);
  const photos = new Map<string, PaidOutlinePhoto>();
  const pending: MethodRunRow[] = [];
  const capMicros = input.capMicros ?? ledger.lastCapMicros() ?? 0;
  for (const row of candidates) {
    if (input.capMicros !== undefined) await input.photos?.bring(row.sourceSha256!, root);
    const saved = await readFile(join(receipts, row.sourceSha256 + '.json'), 'utf8').then(text => JSON.parse(text) as Receipt, () => null);
    const answered = saved !== null && saved.status !== 'outcome-unknown', earlier = ledger.earlierCall(row.sourceSha256!);
    // A saved answer for this photo, request revision and model is final, admitted or not: asking again costs money.
    if (answered && saved.sourceSha256 === row.sourceSha256 && saved.revision === GEMINI_OUTLINE_REVISION && saved.model === model) {
      const matte = saved.status === 'admitted' && await readFile(join(mattes, row.sourceSha256 + '.png')).then(() => true, () => false);
      photos.set(row.source, saved.status === 'admitted' && !matte ? { source: row.source, status: 'refused', reason: 'saved-matte-missing', cached: true }
        : { source: row.source, status: saved.status, ...(saved.reason ? { reason: saved.reason } : {}), cached: true });
    // A call without a known outcome may have been paid for, so a rerun never repeats it by itself. The ledger speaks for
    // a run that was killed before it could write a receipt, and for folders from before such receipts existed. Where the
    // computer's own record knows the call too, the door decides: it can tell a new answer of the person from none.
    } else if (!input.retryUnknown && !(input.capMicros !== undefined && await input.photos?.read(row.sourceSha256!)) && (saved?.status === 'outcome-unknown' || earlier === 'open' || (!saved && earlier === 'charged'))) {
      photos.set(row.source, { source: row.source, status: 'outcome-unknown', reason: saved?.status === 'outcome-unknown' && saved.reason ? saved.reason : 'earlier-run-stopped', earlier: true });
    } else if (input.capMicros === undefined || input.finished?.has(row.source)) continue;
    else if (input.people?.has(row.source)) photos.set(row.source, { source: row.source, status: 'kept-here', reason: 'person-or-unsure' satisfies PaidRefusal });
    else pending.push(row);
  }
  const unanswered = [...photos.values()].filter(photo => photo.earlier).length;
  if (unanswered) input.log?.(`Paid outline: ${unanswered} photo(s) not sent again: an earlier call for them got no clear answer and may have been charged. A release into a new --out folder sends them again, and may pay for them a second time.`);
  const before = ledger.committedMicros();
  const affordable = Math.max(0, Math.floor((capMicros - before) / reserveMicros));
  if (input.capMicros !== undefined) input.log?.(`Paid outline: ${pending.length} held photo(s) would be sent to Google (${model}), each as one 1K copy, up to ${usd(reserveMicros)} a photo`
    + ` (${usd(pending.length * reserveMicros)} in all). Cap ${usd(capMicros)}, already used ${usd(before)}: at least ${Math.min(affordable, pending.length, input.maxPhotos ?? Infinity)} can be sent${input.maxPhotos === undefined ? '; calls that cost less than the reservation leave room for more, so use --paid-outline-max to limit the count' : `, never more than ${input.maxPhotos}`}.`);
  let sent = 0;
  let stopped: string | null = null;
  const one = async (row: MethodRunRow) => {
    const sha = row.sourceSha256!;
    const done = (photo: Omit<PaidOutlinePhoto, 'source'>) => { photos.set(row.source, { source: row.source, ...photo }); };
    if (stopped) return done({ status: 'not-sent', reason: stopped });
    const bytes = await readFile(join(input.input, row.source));
    if (hash(bytes) !== sha) return done({ status: 'failed', reason: 'source-changed' });
    const decoded = await decodeSourceSrgb(bytes).catch(() => null);
    if (!decoded?.ok || decoded.source.alphaInput) return done({ status: 'failed', reason: 'source-not-readable' });
    const source = { width: decoded.source.width, height: decoded.source.height, rgba: decoded.source.rgba };
    const plan = planGeminiOutlineCanvas(source.width, source.height);
    const carrier = renderGeminiOutlineCarrier(source, plan);
    const body = buildGeminiOutlineBody({ carrier, plan, model });
    // Re-checked after the awaits above: another photo's call may have stopped the run meanwhile.
    if (stopped) return done({ status: 'not-sent', reason: stopped });
    if (input.maxPhotos !== undefined && sent >= input.maxPhotos) return done({ status: 'not-sent', reason: 'photo-limit' });
    // Counted before the reservation's await, so photos in flight together cannot pass the limit.
    sent += 1;
    if (!input.door) throw new Error('Paid outline has no way to send.');
    await ledger.chargeEarlier(sha);
    const answer = await input.door({ bytes, sha256: sha, body, worstCaseMicros: reserveMicros, ledger });
    if (!answer.sent) {
      sent -= 1;
      if (answer.why === 'no-clear-answer-before') return done({ status: 'outcome-unknown', reason: 'earlier-run-stopped', earlier: true });
      return done(answer.why === 'source-changed' ? { status: 'failed', reason: answer.why } : { status: answer.why === 'spend-cap' ? 'not-sent' : 'kept-here', reason: answer.why });
    }
    const wire = answer.reply;
    if (!wire || !Number.isSafeInteger(wire.httpStatus) || wire.httpStatus >= 500) {
      // The provider may have billed a call whose reply was lost: charge the whole reservation and send nothing more.
      await ledger.settle(sha, reserveMicros, 'upper-bound');
      stopped = 'earlier-call-unknown';
      const reason = wire ? 'provider-http-' + wire.httpStatus : 'transport-unknown';
      const receipt: Receipt = { schema: 'catalogue-paid-outline-v1', source: row.source, sourceSha256: sha, revision: GEMINI_OUTLINE_REVISION, model,
        status: 'outcome-unknown', reason, chargedMicros: reserveMicros, costStatus: 'upper-bound' };
      await atomic(receipts, sha + '.json', receipt);
      return done({ status: 'outcome-unknown', reason, left: true });
    }
    if (wire.httpStatus !== 200) {
      await ledger.settle(sha, 0, 'no-charge');
      if (wire.httpStatus === 0 || [401, 402, 403, 429].includes(wire.httpStatus)) stopped = 'provider-refused-account';
      // No key, or no wrapper that has one: the photo never left, so it does not count as sent.
      if (wire.httpStatus === 0) { sent -= 1; return done({ status: 'failed', reason: 'missing-key' }); }
      await input.photos?.answered(sha, root);
      return done({ status: 'failed', reason: 'provider-http-' + wire.httpStatus, left: true });
    }
    const usage = isRecord(wire.body) ? wire.body.usage : undefined;
    const actual = input.pricing.actual(model, usage);
    const charged = actual ?? reserveMicros, costStatus: PaidOutlineSettlement = actual === null ? 'upper-bound' : 'actual';
    await ledger.settle(sha, charged, costStatus, usage);
    if (charged > reserveMicros) stopped = 'call-cost-more-than-reserved';
    // The hold stands in for a cost nobody could read, so it may be too low: the picture is kept and nothing more is sent.
    if (actual === null) stopped = 'charge-unconfirmed';
    const reply = parseGeminiOutlineReply(wire.body);
    const pixelDigest = await sha256Bytes(source.rgba);
    const result = reply.status !== 'image' ? { status: 'refused' as const, reason: 'reply-' + reply.status, measures: {} }
      : !reply.hasAlphaChannel ? { status: 'refused' as const, reason: 'reply-not-rgba', measures: {} }
        : admitPaidOutline({ source, carrier, reply: reply.raster, mapping: plan, sourcePixelDigest: pixelDigest });
    if (result.status === 'admitted') await writeFile(join(mattes, sha + '.png'), mattePng(result.alpha, result.width, result.height), { mode: 0o600 });
    const receipt: Receipt = { schema: 'catalogue-paid-outline-v1', source: row.source, sourceSha256: sha, revision: GEMINI_OUTLINE_REVISION, model,
      status: result.status, ...(result.status === 'refused' ? { reason: result.reason } : {}), measures: result.measures,
      canvas: { aspectRatio: plan.aspectRatio, mode: plan.mode, width: plan.canvasWidth, height: plan.canvasHeight },
      chargedMicros: charged, costStatus, ...(usage === undefined ? {} : { usage }) };
    await atomic(receipts, sha + '.json', receipt);
    await input.photos?.answered(sha, root);
    return done({ status: result.status, ...(result.status === 'refused' ? { reason: result.reason } : {}), left: true, ...(actual === null ? { costUnread: true as const } : {}) });
  };
  const queue = [...pending];
  await Promise.all(Array.from({ length: Math.max(1, Math.min(input.concurrency ?? 3, 4, queue.length)) }, async () => {
    for (let row = queue.shift(); row; row = queue.shift()) {
      await one(row);
      const photo = photos.get(row.source)!;
      input.log?.(`Paid outline ${photo.status} ${JSON.stringify(row.source)}${photo.reason ? ` (${photo.reason})` : ''}`);
      input.done?.(photo);
    }
  }));
  const list = candidates.flatMap(row => photos.get(row.source) ?? []);
  const count = (status: PaidOutlinePhoto['status']) => list.filter(photo => photo.status === status).length;
  const after = ledger.committedMicros();
  const unknown = count('outcome-unknown'), keptHere = count('kept-here'), notRepeated = list.filter(photo => photo.earlier).length;
  return {
    mattes,
    admittedSources: list.filter(photo => photo.status === 'admitted').map(photo => photo.source),
    summary: { model, revision: GEMINI_OUTLINE_REVISION, eligible: list.length, sent, admitted: count('admitted'), refused: count('refused'),
      failed: count('failed') + unknown - notRepeated, cached: list.filter(photo => photo.cached).length, notSent: count('not-sent') + notRepeated,
      ...(unknown ? { unknown } : {}), ...(keptHere ? { keptHere } : {}),
      spend: { capMicros, reservePerPhotoMicros: reserveMicros, thisRunMicros: after - before, ledgerMicros: after }, photos: list },
  };
}
