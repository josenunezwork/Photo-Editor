/** What Ask lacks, in words, and its two hands: the download of the cut-out model and the start of the app's engine. Nothing is fetched or started without the person's yes. */
import type { AskPlan } from '@/lib/automation/askFace/askFace';
import { chainCan } from '@/lib/automation/generalImage/chainClient';
import { currentObjectModelDownload, currentObjectModelDownloadSettlement, subscribeObjectModelDownload, subscribeObjectModelDownloadSettlement } from '@/lib/segmentation/objectModelDownload';
import { SALIENT_OBJECT_MODEL_BYTES } from '@/lib/segmentation/salientObjectModelFacts';
import { STRONG_CUTTER_BYTES } from '@/lib/segmentation/strongCutterFacts';
import type { Lacks, LacksClick, LacksHands } from '@/lib/shell/askLacks';
import { isSubjectObjectModelOnDevice } from '@/ui/canvas/cutout-finder/subjectObjectFinder';
import { allowObjectModelDownload, OBJECT_MODEL_NO_PROGRESS_MS, withdrawObjectModelDownload } from '@/ui/projects/away/objectModelAsk';
import { OBJECT_MODEL_ASK_COPY } from '@/ui/projects/away/objectModelAskCopy';

import { DESKTOP_ENGINE_COPY, desktopEngineStart } from '@/ui/automation/agentRun/generalImage/desktopEngineStart';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';

const MODEL = OBJECT_MODEL_ASK_COPY, BOTH_BYTES = STRONG_CUTTER_BYTES + SALIENT_OBJECT_MODEL_BYTES, megabytes = (bytes: number): number => Math.round(bytes / 1_000_000),
  /** A new person gets the finder of before along with the stronger one: it steps in where that one is refused. */
  size = (isStrong?: boolean): number => megabytes(isStrong ? BOTH_BYTES : SALIENT_OBJECT_MODEL_BYTES), ENGINE_MS = 60_000, ENGINE_EVERY_MS = 500;
const COPY = {
  engine: 'The image engine of this app is off. Claude looks at the result through it.', engineDraws: 'The image engine of this app is off. Pictures are drawn through it.', engineToo: 'The image engine of this app is turned on, too: Claude looks at the result through it.', starting: 'Turning on the image engine', failed: 'The image engine couldn’t start. Try again.',
  byHand: 'Without it, edges are traced by hand.', unseen: 'Without it, nobody checks the result before you see it.', undrawn: 'Without it, no picture is drawn.', neither: 'Without them, edges are traced by hand and nobody checks the result.', on: 'Turn On', both: 'Download and Turn On',
  better: `A better finder is here: it cuts out more things right, on your device (${String(megabytes(STRONG_CUTTER_BYTES))} MB, once).`, noRoom: 'There isn’t enough free space on this device to keep the finder. Make some room, then try again.', spare: 'Without it, the finder you have does it.',
  setModel: (isStrong?: boolean) => `A finder cuts the products out on your device (${String(size(isStrong))} MB, once).`, setEngine: 'The image engine of this app is turned on: Claude looks at the results through it.', setDownload: 'Download and Send', setSpare: 'Send Without It', setOn: 'Turn On and Send',
} as const;

function offerOf({ draws, engine, hasSpare, isStrong, model }: Lacks, trouble: string | null): AskPlan {
  const words = trouble ?? (hasSpare ? COPY.better : model ? MODEL.cutoutFinderQuestion(size(isStrong)) : draws ? COPY.engineDraws : COPY.engine);
  return { words, aboutUsd: 0, mostUsd: 0, gets: hasSpare ? COPY.spare : model && engine ? `${COPY.engineToo} ${COPY.neither}` : model ? COPY.byHand : draws ? COPY.undrawn : COPY.unseen, offer: { yes: trouble ? MODEL.tryAgain : model ? (engine ? COPY.both : MODEL.download) : COPY.on, no: MODEL.notNow } };
}

/** For the card of a set, whose Send is the yes. Null: nothing is lacking. */
export const setNeeds = ({ engine, hasSpare, isStrong, model }: Lacks): { readonly words: string; readonly send: string; /** Sends it with the cut-out model that is here already. */ readonly without?: string } | null => (model || engine ? { words: [...(hasSpare ? [COPY.better, COPY.spare] : model ? [COPY.setModel(isStrong)] : []), ...(engine ? [COPY.setEngine] : [])].join(' '), send: model ? COPY.setDownload : COPY.setOn, ...(hasSpare ? { without: COPY.setSpare } : {}) } : null);

/** The download the person's yes stands for. Stopped with the work that waits for it. */
function fetchModel(isAsked: boolean, onStep: (words: string) => void, signal: AbortSignal, before = 0): Promise<string | null> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const failed = (): string => (navigator.onLine ? MODEL.failed : MODEL.offline);
    const tell = (): void => { const progress = currentObjectModelDownload(); if (progress) { clearTimeout(late); onStep(MODEL.cutoutFinderDownloading({ loaded: before + progress.loaded, total: before + progress.total })); } };
    const end = (act: () => void): void => { clearTimeout(late); for (const one of off) one(); signal.removeEventListener('abort', halt); act(); };
    // A fetch that never begins may say nothing at all.
    const late = setTimeout(() => { void isSubjectObjectModelOnDevice().then((here) => { end(() => { resolve(here ? null : failed()); }); }); }, OBJECT_MODEL_NO_PROGRESS_MS);
    // Without room to store it the model is here all the same, until the app is closed.
    const off = [subscribeObjectModelDownload(tell), subscribeObjectModelDownloadSettlement(() => { const isHere = currentObjectModelDownloadSettlement()?.outcome === 'ready'; end(() => { resolve(isHere ? null : failed()); }); })];
    // A yes from before this wish stays; one that was given for it goes with it.
    const stop = allowObjectModelDownload(), halt = (): void => { end(() => { if (isAsked) withdrawObjectModelDownload(); else stop(); reject(signal.reason as Error); }); };
    signal.addEventListener('abort', halt, { once: true });
    tell();
  });
}

/** The stronger one comes through its own worker, and only so: no yes of it is kept, for it is asked for by name each time. */
async function fetchStronger(isAlone: boolean, onStep: (words: string) => void, signal: AbortSignal): Promise<string | null> {
  const failed = (): string => (navigator.onLine ? MODEL.failed : MODEL.offline);
  try {
    const { fetchStrong } = await import('@/ui/canvas/segmentation-lazy/strongCutterClient');
    const came = await fetchStrong(({ loaded, total }) => { onStep(MODEL.cutoutFinderDownloading({ loaded, total: isAlone ? total : BOTH_BYTES })); }, signal);
    if (came !== 'here') return came === 'no-room' ? COPY.noRoom : failed();
    // The better one is here: whatever becomes of the other, the wish goes on.
    if (!isAlone && !await isSubjectObjectModelOnDevice()) await fetchModel(true, onStep, signal, STRONG_CUTTER_BYTES);
    return null;
  } catch { signal.throwIfAborted(); return failed(); }
}

async function startEngine(click: LacksClick, onStep: (words: string) => void, signal: AbortSignal): Promise<string | null> {
  onStep(COPY.starting);
  await desktopEngineStart.start(click, () => { void generalImageConnection.discover(); });
  for (const until = Date.now() + ENGINE_MS; Date.now() < until;) {
    const can = await chainCan(signal), { pairingFailed, pending, state } = desktopEngineStart.get();
    if (can.ask) return null;
    if (!pending && (pairingFailed || state === 'failed' || state === 'stopped' || state === 'not-configured' || state === 'port-busy')) return state === 'port-busy' || state === 'not-configured' ? DESKTOP_ENGINE_COPY[state] : COPY.failed;
    await new Promise((next) => { setTimeout(next, ENGINE_EVERY_MS); });
    signal.throwIfAborted();
  }
  // It runs, and says itself why Claude cannot be asked.
  return (await chainCan(signal)).say || COPY.failed;
}

async function fetchLacks({ engine, hasSpare, isStrong, model }: Lacks, click: LacksClick | null, onStep: (words: string) => void, signal: AbortSignal): Promise<string | null> {
  const trouble = engine && click ? await startEngine(click, onStep, signal) : null;
  return trouble ?? (model ? isStrong ? fetchStronger(hasSpare === true, onStep, signal) : fetchModel(click !== null, onStep, signal) : null);
}

export const LACKS_HANDS: LacksHands = { offer: offerOf, bring: fetchLacks };
