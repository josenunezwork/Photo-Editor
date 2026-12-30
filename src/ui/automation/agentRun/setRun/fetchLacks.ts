/** What Ask lacks, in words, and its two hands: the download of the cut-out model and the start of the app's engine. Nothing is fetched or started without the person's yes. */
import type { AskPlan } from '@/lib/automation/askFace/askFace';
import { chainCan } from '@/lib/automation/generalImage/chainClient';
import { currentObjectModelDownload, currentObjectModelDownloadSettlement, subscribeObjectModelDownload, subscribeObjectModelDownloadSettlement } from '@/lib/segmentation/objectModelDownload';
import { SALIENT_OBJECT_MODEL_BYTES } from '@/lib/segmentation/salientObjectModelFacts';
import type { Lacks, LacksClick, LacksHands } from '@/lib/shell/askLacks';
import { isSubjectObjectModelOnDevice } from '@/ui/canvas/cutout-finder/subjectObjectFinder';
import { allowObjectModelDownload, OBJECT_MODEL_NO_PROGRESS_MS, withdrawObjectModelDownload } from '@/ui/projects/away/objectModelAsk';
import { OBJECT_MODEL_ASK_COPY } from '@/ui/projects/away/objectModelAskCopy';

import { DESKTOP_ENGINE_COPY, desktopEngineStart } from '@/ui/automation/agentRun/generalImage/desktopEngineStart';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';

const MODEL = OBJECT_MODEL_ASK_COPY, MEGABYTES = Math.round(SALIENT_OBJECT_MODEL_BYTES / 1_000_000), ENGINE_MS = 60_000, ENGINE_EVERY_MS = 500;
const COPY = {
  engine: 'The image engine of this app is off. Claude looks at the result through it.', engineDraws: 'The image engine of this app is off. Pictures are drawn through it.', engineToo: 'The image engine of this app is turned on, too: Claude looks at the result through it.', starting: 'Turning on the image engine', failed: 'The image engine couldn’t start. Try again.',
  byHand: 'Without it, edges are traced by hand.', unseen: 'Without it, nobody checks the result before you see it.', undrawn: 'Without it, no picture is drawn.', neither: 'Without them, edges are traced by hand and nobody checks the result.', on: 'Turn On', both: 'Download and Turn On',
  setModel: `A finder cuts the products out on your device (${String(MEGABYTES)} MB, once).`, setEngine: 'The image engine of this app is turned on: Claude looks at the results through it.', setDownload: 'Download and Send', setOn: 'Turn On and Send',
} as const;

function offerOf({ draws, engine, model }: Lacks, trouble: string | null): AskPlan {
  const words = trouble ?? (model ? MODEL.cutoutFinderQuestion(MEGABYTES) : draws ? COPY.engineDraws : COPY.engine);
  return { words, aboutUsd: 0, mostUsd: 0, gets: model && engine ? `${COPY.engineToo} ${COPY.neither}` : model ? COPY.byHand : draws ? COPY.undrawn : COPY.unseen, offer: { yes: trouble ? MODEL.tryAgain : model ? (engine ? COPY.both : MODEL.download) : COPY.on, no: MODEL.notNow } };
}

/** For the card of a set, whose Send is the yes. Null: nothing is lacking. */
export const setNeeds = ({ engine, model }: Lacks): { readonly words: string; readonly send: string } | null => (model || engine ? { words: [...(model ? [COPY.setModel] : []), ...(engine ? [COPY.setEngine] : [])].join(' '), send: model ? COPY.setDownload : COPY.setOn } : null);

/** The download the person's yes stands for. Stopped with the work that waits for it. */
function fetchModel(isAsked: boolean, onStep: (words: string) => void, signal: AbortSignal): Promise<string | null> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const failed = (): string => (navigator.onLine ? MODEL.failed : MODEL.offline);
    const tell = (): void => { const progress = currentObjectModelDownload(); if (progress) { clearTimeout(late); onStep(MODEL.cutoutFinderDownloading(progress)); } };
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

async function fetchLacks({ engine, model }: Lacks, click: LacksClick | null, onStep: (words: string) => void, signal: AbortSignal): Promise<string | null> {
  const trouble = engine && click ? await startEngine(click, onStep, signal) : null;
  return trouble ?? (model ? fetchModel(click !== null, onStep, signal) : null);
}

export const LACKS_HANDS: LacksHands = { offer: offerOf, bring: fetchLacks };
