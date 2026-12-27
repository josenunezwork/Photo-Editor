import { fillModelYes } from '@/lib/segmentation/fillModelChoice';
import { askForModel, type ModelQuestion } from '@/lib/shell/modelQuestion';
import { promptSegmentationClient } from '@/ui/canvas/segmentation-lazy/promptSegmentationClient';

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
function wantsDownload(stage: ModelQuestion['stage'], signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    const answer = (yes: boolean): void => { signal.removeEventListener('abort', close); resolve(yes); };
    const close = (): void => { answer(false); askForModel(null); };
    signal.addEventListener('abort', close, { once: true });
    askForModel({ model: 'fill', stage, onDownload: () => { answer(true); }, onStop: () => { putOff(); close(); }, onReplaced: () => { answer(false); } });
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
    if (!stage || !mayAsk || signal.aborted || !await wantsDownload(stage, signal)) return null;
  }
}
