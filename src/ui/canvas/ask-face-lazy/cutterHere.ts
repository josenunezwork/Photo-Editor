/** What this Mac still lacks before Ask can cut things out and have the result looked at, and the offer of it. The words and the hands come from above (askLacks.ts). */
import type { AskPlan } from '@/lib/automation/askFace/askFace';
import { chainCan } from '@/lib/automation/generalImage/chainClient';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { declineCutoutFinderPromptThisVisit, isCutoutFinderDeclinedThisVisit, objectModelAllowed } from '@/lib/segmentation/objectModelChoice';
import { lacksHands, type Lacks, type LacksClick } from '@/lib/shell/askLacks';
import { isSubjectObjectModelOnDevice } from '@/ui/canvas/cutout-finder/subjectObjectFinder';

export async function hasNativeCutter(): Promise<boolean> {
  const status = await getPlatformHost().models?.status({}).catch(() => null);
  return status?.ok === true && status.value.available.includes('isnet');
}
export const lacksModel = async (): Promise<boolean> => !await hasNativeCutter() && !await isSubjectObjectModelOnDevice();
/** Only an engine that this app can turn on itself. */
export async function isEngineOff(): Promise<boolean> {
  const status = await getPlatformHost().engine?.status({}).catch(() => null);
  return status?.ok === true && (status.value.state === 'stopped' || status.value.state === 'failed');
}

let engineDeclined = false;
/** Not Now holds until the app is opened again, for the model with every other place that asks for it. */
export function declineLacks({ engine, model }: Lacks): void { if (model) declineCutoutFinderPromptThisVisit(); else if (engine) engineDeclined = true; }
export const isDeclined = ({ engine, model }: Lacks): boolean => (model && !objectModelAllowed() && isCutoutFinderDeclinedThisVisit()) || (engine && engineDeclined);

/** Offers what is lacking until it is here or the person goes on without it. `press` waits for one of the two buttons; null is no. */
export async function provide(lacks: Lacks, press: (plan: AskPlan) => Promise<LacksClick | null>, onStep: (words: string) => void, signal: AbortSignal): Promise<boolean> {
  const hands = await lacksHands();
  if (!hands) return false;
  let left = lacks, trouble: string | null = null;
  if (!left.engine && objectModelAllowed()) { trouble = await hands.bring(left, null, onStep, signal); if (trouble === null) return true; }
  for (;;) {
    const click = await press(hands.offer(left, trouble));
    signal.throwIfAborted();
    if (!click) return false;
    trouble = await hands.bring(left, click, onStep, signal);
    if (trouble === null) return true;
    if (left.model && left.engine && (await chainCan(signal)).ask) left = { model: true, engine: false };
  }
}
