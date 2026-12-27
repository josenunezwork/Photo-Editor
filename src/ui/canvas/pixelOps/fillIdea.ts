import { fillModelYes } from '@/lib/segmentation/fillModelChoice';
import { fillsLarge, largeFillYes, turnLargeFillOff } from '@/lib/segmentation/largeFillChoice';
import { claimLargeDownloadQuestion } from '@/lib/segmentation/objectModelChoice';
import { askForModel, type ModelQuestion } from '@/lib/shell/modelQuestion';
import { canFillLarge, drawLargeFill, openLargeFill } from '@/ui/canvas/segmentation-lazy/largeFillClient';
import { promptSegmentationClient } from '@/ui/canvas/segmentation-lazy/promptSegmentationClient';
import type { SelectionFillIdea, SelectionFillWorkerResponse } from './selectionFillWorkerProtocol';

/**
 * How a fill may use the small model (behindHole.ts): `ask` where somebody took a thing out and waits, so the question
 * before its download may come up; `if-here` in the middle of painting or moving a slider, where nothing may.
 */
export type FillIdeaUse = 'ask' | 'if-here';

/** This computer's graphics cannot run the model: found out once a visit. */
let isTooMuch = false;

const PUT_OFF_KEY = 'gimpshop.fillModelPutOff.v1';
/** The day somebody last said Not Now or Cancel, when this browser would not store it. */
let putOffOn = '';
const today = (): string => new Date().toDateString();

/** The question comes back on another day. */
function putOff(): void {
  putOffOn = today();
  try { globalThis.localStorage?.setItem(PUT_OFF_KEY, putOffOn); } catch { /* Kept for this visit. */ }
}

function isPutOff(): boolean {
  if (putOffOn === today()) return true;
  try { return globalThis.localStorage?.getItem(PUT_OFF_KEY) === today(); } catch { return false; }
}

/** Shows the question and waits: whether they pressed Download. Another question in its place is a no for this fill only. */
function wantsDownload(model: 'fill' | 'large-fill', stage: ModelQuestion['stage'], signal: AbortSignal, onNo = putOff): Promise<boolean> {
  return new Promise((resolve) => {
    const answer = (yes: boolean): void => { signal.removeEventListener('abort', close); resolve(yes); };
    const close = (): void => { answer(false); askForModel(null); };
    signal.addEventListener('abort', close, { once: true });
    askForModel({ model, stage, onDownload: () => { answer(true); }, onStop: () => { onNo(); close(); }, onReplaced: () => { answer(false); } });
  });
}

/**
 * What a small model makes of a hole whose surround alone cannot say what stood there, or null: the fill then does what it
 * can by itself, which is today's result. Null wherever the model cannot run or may not be used, after a no, and where
 * somebody stands at the hole. `onMissing`: it would have helped, but is not on this device, and nobody was asked.
 */
export async function fillIdea(view: Uint8Array<ArrayBuffer>, use: FillIdeaUse, signal: AbortSignal, onMissing?: () => void): Promise<Uint8ClampedArray<ArrayBuffer> | null> {
  const mayAsk = use === 'ask';
  if (isTooMuch || !('gpu' in navigator)) return null;
  for (let hasPressed = false; ; hasPressed = true) {
    // Without a yes only a caller that wants to know looks further: whether somebody stands at the hole costs a model run.
    if (!fillModelYes.allowed() && (mayAsk ? isPutOff() : !onMissing)) return null;
    const run = new AbortController(), stop = (): void => { run.abort(); };
    signal.addEventListener('abort', stop, { once: true });
    let downloads = false;
    const found = await promptSegmentationClient().behindHole({
      view, mayDownload: mayAsk, signal: run.signal,
      // A model that is here already reports every byte as loaded at once.
      onProgress: (progress) => {
        downloads ||= progress.loaded < progress.total;
        if (downloads && !run.signal.aborted) {
          askForModel({ model: 'fill', stage: 'downloading', progress, onDownload: () => undefined, onStop: () => { putOff(); stop(); } });
        }
      },
    });
    signal.removeEventListener('abort', stop);
    if (downloads) askForModel(null);
    if (found.ok) return found.value;
    const { reason } = found;
    isTooMuch ||= reason === 'cpu-only';
    if (!mayAsk && reason === 'not-allowed') onMissing?.();
    // A download that ends without the model is only worth a word to somebody who just pressed for it.
    const stage = reason === 'not-allowed' ? 'ask' : hasPressed && (reason === 'offline' || reason === 'download-failed') ? reason : null;
    if (!stage || !mayAsk || signal.aborted || !await wantsDownload('fill', stage, signal)) return null;
  }
}

/** The larger download is offered again a month after a Not Now, and the smaller one from the next day on, as ever. */
const LARGE_NO_KEY = 'gimpshop.largeFillPutOff.v1', MONTH_MS = 30 * 24 * 3_600_000;
let largeNoAt = 0;
function putLargeOff(): void {
  putOff();
  largeNoAt = Date.now();
  try { globalThis.localStorage?.setItem(LARGE_NO_KEY, String(largeNoAt)); } catch { /* Kept for this visit. */ }
}
function isLargePutOff(): boolean {
  let at = largeNoAt;
  try { at = Math.max(at, Number(globalThis.localStorage?.getItem(LARGE_NO_KEY) ?? 0)); } catch { /* As in this visit. */ }
  return isPutOff() || Date.now() - at < MONTH_MS;
}

/** Makes the large model ready, with its card up while it downloads. Null when it is, else why not. */
async function openLarge(mayDownload: boolean, signal: AbortSignal): ReturnType<typeof openLargeFill> {
  const run = new AbortController(), stop = (): void => { run.abort(); };
  signal.addEventListener('abort', stop, { once: true });
  let downloads = false;
  const failed = await openLargeFill(mayDownload, run.signal, (progress) => {
    if (run.signal.aborted) return;
    downloads = true;
    askForModel({ model: 'large-fill', stage: 'downloading', progress, onDownload: () => undefined, onStop: () => { putOff(); stop(); } });
  });
  signal.removeEventListener('abort', stop);
  if (downloads) askForModel(null);
  if (failed === 'graphics') turnLargeFillOff();
  return failed;
}

/** The question about the large model, where this computer can run it: whether it is here now. Null: nobody was asked. */
async function takesLarge(signal: AbortSignal): Promise<boolean | null> {
  if (largeFillYes.allowed() || isLargePutOff() || !('gpu' in navigator) || !await canFillLarge() || !claimLargeDownloadQuestion('large-fill')) return null;
  for (let stage: ModelQuestion['stage'] = 'ask'; ;) {
    if (signal.aborted || !await wantsDownload('large-fill', stage, signal, putLargeOff)) return false;
    const failed = await openLarge(true, signal);
    if (!failed) return true;
    if (failed !== 'offline' && failed !== 'download-failed') return false;
    stage = failed;
  }
}

/** Answers what the fill's worker asks about a view: with a picture of the large model or the small one, or with none. */
export async function answerFillView({ view, isLarge }: Extract<SelectionFillWorkerResponse, { kind: 'view' }>, use: FillIdeaUse, signal: AbortSignal, onMissing?: () => void): Promise<SelectionFillIdea> {
  if (!isLarge) {
    const taken = use === 'ask' ? await takesLarge(signal) : null;
    if (taken) return { kind: 'idea', picture: null, goesLarge: true };
    // One question a fill: after this one, or with the large model's yes on record, the small one helps only if it is here.
    return { kind: 'idea', picture: await fillIdea(view, taken === null && !largeFillYes.allowed() ? use : 'if-here', signal, onMissing) };
  }
  if (!fillsLarge() || await openLarge(use === 'ask', signal)) return { kind: 'idea', picture: null };
  const drawn = await drawLargeFill(new Uint8ClampedArray(view.buffer), signal);
  if (drawn === 'graphics') turnLargeFillOff();
  return { kind: 'idea', picture: typeof drawn === 'string' ? null : drawn };
}
