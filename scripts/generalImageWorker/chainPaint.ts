/**
 * The only way from a job in steps to an image model. Two promises: the same question is never paid twice, and what comes
 * back lies where it belongs and changes nothing outside of the hole and of what goes on from it (`chainReach.ts`).
 *
 * In the folder, per question: `<key>.json` (asked, then answered) and `<key>.reply` (one line that describes it, the
 * picture, the raw body). The reply file is one file so that it is there whole, with its cost, or not at all.
 */
import { createHash, randomUUID } from 'node:crypto';
import { link, lstat, open, readFile, rename, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { NoAnswer, type Painted, type PaintAsk, type Pixels } from '@/lib/automation/askChain/types';
import { downsampleAreaSourceRgba } from '@/lib/automation/generalImage/areaEdit';
import { encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';
import { isRecord } from '@/lib/guards';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { blendZoneEdgeMembrane } from './composePaidCarrierResult';
import { ensureDurableJournalDirectory } from './durableJournalDirectory';
import { changesOf, easedOf, fadeOf, reachOf } from './chainReach';
import { createGeminiFrameMapping, GEMINI_FRAME_LIMITS, GEMINI_REGISTRATION_LIMITS, geminiPasteWeights, mapGeminiFullFrame, prepareGeminiFullFrame, registerGeminiCarrierFrame, type GeminiCarrierRegistrationResult } from './geminiFrameMapping';
import { decodeGeminiJpeg } from './geminiJpegDecode';
import { readGeminiJpegGeometry } from './geminiJpegGeometry';
import { correctGenerativeDrift, DRIFT_SKIP_CODE, GENERATIVE_DRIFT_RING_LIMITS } from './generativeDriftCorrection';
import { isBlankReply } from './paidCarrierFrameCheck';

/** Sends one picture question and gives back the reply as it came. An error with `notSent: true` says for sure that nothing left. */
export type SendPicture = (ask: { readonly png: Uint8Array; readonly width: number; readonly height: number; readonly words: string; readonly shape: string; readonly key: string; /** Other photos it must see, as PNG. */ readonly others: readonly Uint8Array[]; /** All of a photo, and not a place in it. */ readonly whole: boolean }, signal: AbortSignal) => Promise<{ readonly raw: Uint8Array; readonly image: { readonly bytes: Uint8Array; readonly mimeType: string } | null; readonly usd: number; /** No answer said what it cost. */ readonly isGuess?: boolean }>;

const MOST_EDGE = 2048;
/** Width to height of the reply against the part: past this the model drew another picture. */
const MOST_OFF_SHAPE = 0.05;
/** The most pixels of a reply the shared frame mapping takes. */
const MOST_REPLY_PIXELS = 2400 * 1792;
const LOST = 'This picture question was asked before and no reply to it is on disk. It counts as paid and is not sent again; only a new attempt is.';

const LOST_PLAN = 'This picture question was sent through your Antigravity before and no picture of it is on disk. It is not sent again; only a new attempt is.';

type Reply = Awaited<ReturnType<SendPicture>>;
interface Going { readonly reply: Reply; /** Its cost was told to nobody yet. */ isUntold: boolean }
/** `waiting`: how many still want it. With none left before it is sent, it is not sent. */
interface Work { readonly got: Promise<Going>; waiting: number }
/** For all painters of this process, so two of them over one folder also send once. */
const going = new Map<string, Work>();
class NobodyWaits extends NoAnswer {}
/** Asked, and no reply is there. Only a new attempt is sent, and that is paid anew. */
const lost = (say: string, cause?: unknown): NoAnswer => Object.assign(new NoAnswer(say, { cause }), { isLost: true });

const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const bytesOf = ({ data }: Pixels): Uint8Array<ArrayBuffer> => new Uint8Array(data.buffer, data.byteOffset, data.length);
const isMissing = (error: unknown): boolean => isRecord(error) && error.code === 'ENOENT';

function checked({ attempt, hole, part, words }: PaintAsk): void {
  const { data, height, width } = part, pixels = width * height;
  if (!(pixels > 0) || data.length !== pixels * 4 || hole.length !== pixels) throw new Error('The part and its hole are not of one size.');
  if (Math.max(width, height) > MOST_EDGE) throw new Error(`A part of ${width.toString()}x${height.toString()} is too large for an image model: at most ${MOST_EDGE.toString()} on the long edge.`);
  if (!hole.some(Boolean)) throw new Error('The hole is empty: there is nothing to paint.');
  if (!words.trim() || !Number.isSafeInteger(attempt)) throw new Error('A picture question needs words and a whole number as its attempt.');
}
function keyOf({ attempt, hole, others = [], part, shape, whole, words }: PaintAsk): string {
  const hash = createHash('sha256').update(JSON.stringify(['chain-paint-1', part.width, part.height, words, shape, attempt, ...(whole ? ['whole', others.map(({ height, width }) => [width, height])] : [])]));
  hash.update(bytesOf(part)).update(hole.map((is) => (is ? 1 : 0)));
  for (const one of others) hash.update(bytesOf(one));
  return hash.digest('hex');
}

// ── The journal ──
/** Whole and on the disk, or not there. `isFirst`: only where nothing lies yet, also against another process; false when something does. */
async function saveWhole(folder: string, name: string, bytes: Uint8Array | string, isFirst = false): Promise<boolean> {
  const path = join(folder, name), scratch = `${path}.${randomUUID()}.tmp`;
  try {
    const file = await open(scratch, 'wx', 0o600);
    try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
    if (!isFirst) await rename(scratch, path);
    else try { await link(scratch, path); } catch (error) { if (isRecord(error) && error.code === 'EEXIST') return false; throw error; }
  } finally { await rm(scratch, { force: true }); }
  await syncFolder(folder);
  return true;
}
async function syncFolder(folder: string): Promise<void> { const handle = await open(folder, 'r'); try { await handle.sync(); } finally { await handle.close(); } }

function packed({ image, raw, usd }: Reply): Uint8Array {
  const body = Buffer.concat([image?.bytes ?? new Uint8Array(), raw]);
  return Buffer.concat([Buffer.from(`${JSON.stringify({ usd, mimeType: image?.mimeType ?? null, picture: image?.bytes.length ?? 0, sha256: sha(body) })}\n`), body]);
}
function unpacked(bytes: Buffer): Reply | null {
  try {
    const end = bytes.indexOf(10), head: unknown = JSON.parse(bytes.toString('utf8', 0, end)), body = bytes.subarray(end + 1);
    if (!isRecord(head) || head.sha256 !== sha(body) || typeof head.usd !== 'number' || typeof head.picture !== 'number') return null;
    return { usd: head.usd, raw: body.subarray(head.picture), image: typeof head.mimeType === 'string' ? { bytes: body.subarray(0, head.picture), mimeType: head.mimeType } : null };
  } catch { return null; }
}
/** Only what is surely not there is missing. What cannot be read was asked. */
async function keptReply(folder: string, key: string): Promise<Reply | 'asked' | null> {
  try { return unpacked(await readFile(join(folder, `${key}.reply`))) ?? 'asked'; } catch (error) { if (!isMissing(error)) throw error; }
  try { await lstat(join(folder, `${key}.json`)); return 'asked'; } catch (error) { if (!isMissing(error)) throw error; }
  return null;
}
/** `isTold`: somebody has counted its cost. A reply nobody waited for was paid, too, and the next who asks is told. */
async function saveAnswered(folder: string, key: string, facts: object, { image, usd }: Reply, isTold: boolean): Promise<void> {
  // The reply with its cost is on disk already: a record that stays at `asked` loses nothing.
  await saveWhole(folder, `${key}.json`, JSON.stringify({ state: 'answered', key, ...facts, usd, isTold, hasPicture: image !== null, answeredAt: new Date().toISOString() })).catch(() => false);
}
async function isTold(folder: string, key: string): Promise<boolean> {
  // Records from before this was kept were told.
  try { const record: unknown = JSON.parse(await readFile(join(folder, `${key}.json`), 'utf8')); return isRecord(record) && record.state === 'answered' && record.isTold !== false; } catch { return false; }
}

async function wasByPlan(folder: string, key: string): Promise<boolean> {
  try { const record: unknown = JSON.parse(await readFile(join(folder, `${key}.json`), 'utf8')); return isRecord(record) && record.by === 'agy'; } catch { return false; }
}

async function replyTo(ask: PaintAsk, key: string, folder: string, send: SendPicture, isWanted: () => boolean): Promise<Going> {
  const { attempt, by, part: { height, width }, words } = ask, facts = { width, height, words, attempt, ...(by ? { by } : {}) };
  const fromDisk = async (): Promise<Going | null> => {
    const kept = await keptReply(folder, key);
    if (kept === 'asked') throw lost(await wasByPlan(folder, key) ? LOST_PLAN : LOST);
    return kept && { reply: kept, isUntold: !await isTold(folder, key) };
  };
  const before = await fromDisk();
  if (before) return before;
  const png = encodeRgba8PngFastBytes({ width, height, data: bytesOf(ask.part) });
  const wanted = (): void => { if (!isWanted()) throw new NobodyWaits('Stopped before the picture question was sent.'); };
  wanted();
  await ensureDurableJournalDirectory(folder);
  if (!await saveWhole(folder, `${key}.json`, JSON.stringify({ state: 'asked', key, ...facts, askedAt: new Date().toISOString() }), true)) {
    // Another process was faster.
    const other = await fromDisk();
    if (other) return other;
    throw lost(LOST);
  }
  if (!isWanted()) { await rm(join(folder, `${key}.json`), { force: true }); await syncFolder(folder); }
  // Whoever asks from here on would find nothing sent, so this is the last look before it leaves.
  wanted();
  let reply: Reply;
  // Never the signal of who asks: what has left is paid, so its reply is waited for and kept.
  try { reply = await send({ png, width, height, words, shape: ask.shape, key, whole: ask.whole === true, others: (ask.others ?? []).map((one) => encodeRgba8PngFastBytes({ width: one.width, height: one.height, data: bytesOf(one) })) }, new AbortController().signal); } catch (error) {
    const say = error instanceof Error ? error.message : String(error);
    if (isRecord(error) && error.isPlan === true) throw error.isRefusal === true ? Object.assign(lost(say, error), { isRefusal: true }) : lost(`${say} It was sent through your Antigravity, so it may count in your plan.`, error);
    if (!isRecord(error) || error.notSent !== true) throw lost(`The picture question may have reached the model, but no reply came: ${say} It counts as paid; only a new attempt is sent.`, error);
    await rm(join(folder, `${key}.json`), { force: true });
    await syncFolder(folder);
    throw error.isRefusal === true ? Object.assign(new NoAnswer(say, { cause: error }), { isRefusal: true }) : new NoAnswer(`The picture question was not sent: ${say}`, { cause: error });
  }
  await saveWhole(folder, `${key}.reply`, packed(reply));
  await saveAnswered(folder, key, facts, reply, false);
  return { reply, isUntold: true };
}

/** What a body without a picture says, whatever its form: its texts, else its beginning. */
function wordsIn(raw: Uint8Array): string {
  const body = Buffer.from(raw).toString('utf8'), said: string[] = [];
  const read = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(read);
    else if (isRecord(value) && value.type !== 'thought' && value.thought !== true) for (const [name, one] of Object.entries(value)) {
      if (typeof one !== 'string') read(one);
      else if (['text', 'message', 'blockReason', 'finishReason', 'finishMessage'].includes(name)) said.push(one);
    }
  };
  try { read(JSON.parse(body)); } catch { /* No JSON: its beginning is told. */ }
  return (said.join(' ') || body).replace(/\s+/gu, ' ').trim().slice(0, 400);
}

// ── From the reply to the patch ──
async function decoded({ bytes }: { readonly bytes: Uint8Array }, signal: AbortSignal): Promise<{ data: Uint8Array; width: number; height: number }> {
  // By what it is, not by what it is called.
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 ? readGeminiJpegGeometry(bytes) : null;
  try {
    if (!jpeg) return await decodePngPixels(bytes);
    return { ...jpeg, data: await decodeGeminiJpeg(bytes, jpeg.width, jpeg.height, signal, jpeg.width * jpeg.height > 2_000_000 ? '2K' : '1K') };
  } catch (error) { signal.throwIfAborted(); throw new Error('The picture in the reply cannot be read.', { cause: error }); }
}

/**
 * How two pictures differ over `where`: the mean, and what all but one pixel in a thousand stay under. As much as both
 * change around a pixel is let pass: an edge drawn anew half a pixel off is in both, a thin line that is gone is in one.
 */
function apart(a: Uint8Array, b: Uint8Array, width: number, where: (p: number) => boolean): { mean: number; most: number } {
  const counts = new Uint32Array(256), height = a.length / 4 / width;
  const change = (of: Uint8Array, x: number, y: number, c: number): number => {
    let least = 255, largest = 0;
    for (let j = Math.max(0, y - 1); j <= Math.min(height - 1, y + 1); j += 1) for (let i = Math.max(0, x - 1); i <= Math.min(width - 1, x + 1); i += 1) {
      const near = of[(j * width + i) * 4 + c]!;
      if (near < least) least = near;
      if (near > largest) largest = near;
    }
    return largest - least;
  };
  let sum = 0, count = 0, most = 255;
  for (let p = 0; p < width * height; p += 1) if (where(p)) {
    const x = p % width, y = (p - x) / width;
    let by = 0;
    for (let c = 0; c < 3; c += 1) { const step = Math.abs(a[p * 4 + c]! - b[p * 4 + c]!); if (step > by) by = Math.max(by, step - Math.min(change(a, x, y, c), change(b, x, y, c))); }
    counts[by]! += 1; sum += by; count += 1;
  }
  for (let above = counts[255]!; most > 0 && above <= count / 1000; above += counts[most]!) most -= 1;
  return { mean: count ? sum / count : 0, most };
}

/** How far at most a corner of the hole's box had lain off: with another scale the middle of the part says too little. */
function shiftOver(hole: Uint8Array, width: number, height: number, { scaleX, scaleY, shiftX, shiftY }: GeminiCarrierRegistrationResult): number {
  let left = width, right = 0, top = height, bottom = 0;
  hole.forEach((is, p) => { if (is) { const x = p % width, y = (p - x) / width; left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); } });
  const off = (at: number, size: number, scale: number, shift: number): number => Math.abs((at - (size - 1) / 2) * (scale - 1) + shift);
  return Math.hypot(Math.max(off(left, width, scaleX, shiftX), off(right, width, scaleX, shiftX)), Math.max(off(top, height, scaleY, shiftY), off(bottom, height, scaleY, shiftY)));
}

/** So many times the hole may change beside it, as `paint` in the conductor counts it. */
const MOST_BESIDE = 2;
const maskOf = (hole: Uint8Array): Uint8Array => { const mask = new Uint8Array(hole.length * 4); hole.forEach((is, p) => { if (is) mask[p * 4 + 3] = 255; }); return mask; };

/** As the model drew it. Whoever asked lays it over the photo. */
async function drawn(image: NonNullable<Reply['image']>, signal: AbortSignal): Promise<Pick<Painted, 'patch' | 'placed' | 'shift'>> {
  const { data, height, width } = await decoded(image, signal);
  return { patch: { width, height, data: new Uint8ClampedArray(data) }, placed: 'unknown', shift: 0 };
}

/** Free, and the same again from the same reply. */
async function laidOver({ hole: given, keep, part, whole: isWhole }: PaintAsk, image: NonNullable<Reply['image']>, signal: AbortSignal): Promise<Pick<Painted, 'patch' | 'placed' | 'shift'>> {
  const { height, width } = part, source = bytesOf(part);
  let reply = await decoded(image, signal);
  if (Math.abs(reply.width / reply.height / (width / height) - 1) > MOST_OFF_SHAPE) throw new Error(`The reply has another shape: ${reply.width.toString()}x${reply.height.toString()} for a part of ${width.toString()}x${height.toString()}.`);
  const less = Math.min(1, GEMINI_FRAME_LIMITS.maxScale * Math.min(width / reply.width, height / reply.height), Math.sqrt(MOST_REPLY_PIXELS / (reply.width * reply.height)));
  if (less < 1) { const to = { width: Math.floor(reply.width * less), height: Math.floor(reply.height * less) }; reply = { ...to, data: downsampleAreaSourceRgba(reply.data, reply.width, reply.height, to.width, to.height) }; }
  const mapping = createGeminiFrameMapping(width, height, reply.width, reply.height);
  if (!mapping) throw new Error(`The reply is too small: ${reply.width.toString()}x${reply.height.toString()} for a part of ${width.toString()}x${height.toString()}.`);

  // The reply went through one change of size and back; what it is held against goes through the same, or softness reads as a shift.
  const reference = reply.width === width && reply.height === height ? source : mapGeminiFullFrame(prepareGeminiFullFrame(source, mapping), mapping);
  const lie = (over: Uint8Array, requireFarAgreement: boolean): GeminiCarrierRegistrationResult => registerGeminiCarrierFrame({ candidate: reply.data, candidateWidth: reply.width, candidateHeight: reply.height, reference, mask: over, targetWidth: width, targetHeight: height, mapping, requireFarAgreement });
  let asked = given;
  if (isWhole) {
    // What it changed is found by where it lies, and where it lies is told best by what it did not change.
    const first = lie(new Uint8Array(source.length), false).pixels, changed = changesOf(first, reference, width, height);
    if (isBlankReply(first, source, maskOf(given), width * height)) throw new Error('The reply is blank: one color and no picture.');
    if (!changed) return { patch: { width, height, data: new Uint8ClampedArray(mapGeminiFullFrame(reply.data, mapping)) }, placed: 'other', shift: 0 };
    if (!changed.some(Boolean)) throw new Error('Nothing was done: the reply is the same as the photo.');
    asked = changed;
  }
  const mask = maskOf(asked), found = lie(mask, true);
  // `anchorCount` only says that there were points. When no place suits them the reply comes back as it lay, with a high loss.
  const isPlaced = found.anchorCount >= GEMINI_REGISTRATION_LIMITS.minAnchors && found.lossAfter < GEMINI_REGISTRATION_LIMITS.maxAcceptedLoss;
  if (isBlankReply(found.pixels, source, mask, width * height)) throw new Error('The reply is blank: one color and no picture.');
  // Without a known place every edge would look changed.
  const { hole, more } = isPlaced ? reachOf(found.pixels, reference, asked, keep, width, height, isWhole) : { hole: asked, more: 0 };
  if (more) hole.forEach((is, p) => { if (is) mask[p * 4 + 3] = 255; });
  if (hole.some((is, p) => is && found.pixels[p * 4 + 3]! < 255)) throw new Error('The reply is see-through inside the hole.');

  const tone = correctGenerativeDrift(source, found.pixels, mask, width, height, { ringOnly: !isWhole, maxAfterDeltaE: GENERATIVE_DRIFT_RING_LIMITS.maxAfterDeltaE, newContent: true });
  const { driftDeltaEOutsideBefore: off, driftSkipCode: code } = tone.measurements;
  const shift = found.reRegistered ? shiftOver(hole, width, height, found) : 0, rim = Math.ceil(shift) + 2;
  // What a true copy differs by is seen outside of the hole, away from the edge the shift left empty. Capped, or a reply that changed everything would count as a copy.
  const outside = apart(found.pixels, reference, width, (p) => { const x = p % width, y = (p - x) / width; return !hole[p] && x >= rim && y >= rim && x < width - rim && y < height - rim; });
  // Before and after the tone was put right: that is fitted on the ring, and may move a color the ring does not have. The
  // room is what a JPEG adds at a strong edge, no more: a paid reply that took something faint away must get through.
  const isSame = [found.pixels, tone.pixels].some((pixels) => { const inside = apart(pixels, reference, width, (p) => asked[p] !== 0); return inside.mean <= Math.min(outside.mean, 3) + 1 && inside.most <= Math.min(outside.most, 6) + 10; });
  if (isSame) throw new Error('Nothing was done: inside the hole the reply is the same as the part.');

  // Where one tone for all does not fit, the step at the rim is faded into the hole.
  const isMatched = code === DRIFT_SKIP_CODE.applied || code === DRIFT_SKIP_CODE.localShift || code === DRIFT_SKIP_CODE.noGain && off <= GENERATIVE_DRIFT_RING_LIMITS.maxAfterDeltaE;
  const colors = isMatched || isWhole ? tone.pixels : blendZoneEdgeMembrane(source, tone.pixels, hole, width, height, Math.max(12, Math.round(Math.max(width, height) / 32))).pixels;
  const soft = geminiPasteWeights(mask, width, height, Math.max(2, Math.min(6, Math.round(Math.max(width, height) / 256)))), data = new Uint8ClampedArray(source.length);
  // A lamp that goes takes its light with it, and on a smooth wall that ends at no hole: a part needs this as much as a whole photo. Whoever asked for a part refuses one in which more changed beside the hole than MOST_BESIDE.
  const all = Float32Array.from(soft);
  for (const beside of isWhole ? [fadeOf, easedOf] : [fadeOf]) beside(colors, reference, hole, width, height).forEach((weight, p) => { if (weight > all[p]! && !keep?.[p]) all[p] = weight; });
  let past = 0, inside = 0;
  asked.forEach((is, p) => { if (is) inside += 1; else if (Math.round(all[p]! * 255) > 0) past += 1; });
  if (isWhole || past <= inside * MOST_BESIDE) soft.set(all);
  soft.forEach((weight, p) => { if (weight > 0) { data.set(colors.subarray(p * 4, p * 4 + 3), p * 4); data[p * 4 + 3] = Math.round(weight * 255); } });
  return { patch: { width, height, data }, placed: isPlaced ? 'known' : 'unknown', shift: isPlaced ? shift : 0 };
}

/** Waits for it until Stop; what is waited for goes on. */
function untilStop<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((done, fail) => {
    const stop = (): void => { fail(signal.reason as Error); };
    signal.addEventListener('abort', stop, { once: true });
    work.then(done, fail).finally(() => { signal.removeEventListener('abort', stop); });
  });
}

/** An error over a reply that was paid just now has its cost as `usd`. */
export function chainPainter({ folder, send }: { readonly folder: string; readonly send: SendPicture }): (ask: PaintAsk, signal: AbortSignal) => Promise<Painted> {
  const home = resolve(folder);
  return async (ask, signal) => {
    signal.throwIfAborted();
    checked(ask);
    const key = keyOf(ask), name = join(home, key);
    let one = going.get(name);
    if (!one) {
      const work: Work = { waiting: 0, got: replyTo(ask, key, home, send, () => { if (work.waiting === 0 && going.get(name) === work) going.delete(name); return work.waiting > 0; }) };
      one = work;
      going.set(name, work);
      const over = (): void => { if (going.get(name) === work) going.delete(name); };
      work.got.then(over, over);
    }
    one.waiting += 1;
    let got: Going;
    try { got = await untilStop(one.got, signal); } finally { one.waiting -= 1; }
    const { image, raw, usd } = got.reply, isNew = got.isUntold;
    got.isUntold = false;
    if (isNew) await saveAnswered(home, key, { width: ask.part.width, height: ask.part.height, words: ask.words, attempt: ask.attempt }, got.reply, true);
    try {
      if (!image) throw new NoAnswer(`The model gave no picture. It says: ${wordsIn(raw) || 'nothing'}`);
      return { ...await (ask.asDrawn ? drawn(image, signal) : laidOver(ask, image, signal)), usd: isNew ? usd : 0, isNew };
    } catch (error) { throw isNew && error instanceof Error ? Object.assign(error, { usd }) : error; }
  };
}
