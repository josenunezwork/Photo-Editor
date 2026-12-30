/** What this Mac still lacks before Ask can cut things out and have the result looked at, and the offer of it. The words and the hands come from above (askLacks.ts). */
import type { AskPlan } from '@/lib/automation/askFace/askFace';
import { chainCan } from '@/lib/automation/generalImage/chainClient';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { declineCutoutFinderPromptThisVisit, isCutoutFinderDeclinedThisVisit, objectModelAllowed } from '@/lib/segmentation/objectModelChoice';
import { strongCutterNo } from '@/lib/segmentation/strongCutterFacts';
import { lacksHands, type Lacks, type LacksClick } from '@/lib/shell/askLacks';
import { isSubjectObjectModelOnDevice } from '@/ui/canvas/cutout-finder/subjectObjectFinder';

async function hasNativeCutter(): Promise<boolean> {
  const status = await getPlatformHost().models?.status({}).catch(() => null);
  return status?.ok === true && status.value.available.includes('isnet');
}
/** The cut-out model of before, in the shell of the Mac app or kept by the page. Asks for nothing. */
export const isSpareHere = async (isSet = false): Promise<boolean> => (!isSet && await hasNativeCutter()) || await isSubjectObjectModelOnDevice();
/** Whether the stronger cut-out model can be had here, and is. Its client names the model's address, so it loads by itself. */
async function strongCutter(): Promise<'here' | 'lacking' | 'not-for-here'> {
  try {
    const { isStrongHere, mayOfferStrong } = await import('@/ui/canvas/segmentation-lazy/strongCutterClient');
    return await isStrongHere() ? 'here' : await mayOfferStrong() ? 'lacking' : 'not-for-here';
  } catch { return 'not-for-here'; }
}
let isSpareKept = false;
/** Where the stronger model runs, that one is offered; who has the one of before is asked once, and never without a connection. A set does not cut with the one of the Mac app's shell. */
export async function lacksModel(isSet = false): Promise<Pick<Lacks, 'hasSpare' | 'isStrong' | 'model'>> {
  const strong = await strongCutter();
  if (strong === 'here') return { model: false };
  const hasSpare = await isSpareHere(isSet);
  if (strong === 'not-for-here') return { model: !hasSpare };
  return hasSpare ? isSpareKept || strongCutterNo.allowed() || navigator.onLine === false ? { model: false } : { model: true, isStrong: true, hasSpare } : { model: true, isStrong: true };
}
/** Not Now to the stronger model from a person whose cut-out model of before goes on: for good, but after a download that broke off for this visit. */
export function keepSpare(isForGood: boolean): void { isSpareKept = true; if (isForGood) strongCutterNo.remember(); }
/** Only an engine that this app can turn on itself. */
export async function isEngineOff(): Promise<boolean> {
  const status = await getPlatformHost().engine?.status({}).catch(() => null);
  return status?.ok === true && (status.value.state === 'stopped' || status.value.state === 'failed');
}

let engineDeclined = false;
/** Not Now holds until the app is opened again, for the model with every other place that asks for it. */
export function declineLacks({ engine, hasSpare, model }: Lacks): void { if (hasSpare) return; if (model) declineCutoutFinderPromptThisVisit(); else if (engine) engineDeclined = true; }
export const isDeclined = ({ engine, hasSpare, isStrong, model }: Lacks): boolean => (model && !hasSpare && (isStrong === true || !objectModelAllowed()) && isCutoutFinderDeclinedThisVisit()) || (engine && engineDeclined);

/** Offers what is lacking until it is here or the person goes on without it. True: cut-outs can be made. `press` waits for one of the two buttons; null is no. */
export async function provide(lacks: Lacks, press: (plan: AskPlan) => Promise<LacksClick | null>, onStep: (words: string) => void, signal: AbortSignal): Promise<boolean> {
  const hands = await lacksHands();
  if (!hands) return false;
  let left = lacks, trouble: string | null = null;
  if (!left.engine && !left.isStrong && objectModelAllowed()) { trouble = await hands.bring(left, null, onStep, signal); if (trouble === null) return true; }
  for (;;) {
    const click = await press(hands.offer(left, trouble));
    signal.throwIfAborted();
    if (!click) { if (left.hasSpare) keepSpare(trouble === null); return left.hasSpare === true; }
    trouble = await hands.bring(left, click, onStep, signal);
    if (trouble === null) return true;
    if (left.model && left.engine && (await chainCan(signal)).ask) left = { ...left, engine: false };
  }
}
