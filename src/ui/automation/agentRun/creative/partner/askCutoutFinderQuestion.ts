import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import {
  claimCutoutFinderPrompt,
  declineCutoutFinderPromptThisVisit,
  isCutoutFinderDeclinedThisVisit,
  objectModelAllowed,
  releaseCutoutFinderPrompt,
  resetCutoutFinderPromptForTests,
} from '@/lib/segmentation/objectModelChoice';

/**
 * The Ask cut-out prompt for the 176 MB on-device object model, held in memory for this visit only.
 * Not Now hides it for the rest of the visit (ADR 0319); nothing here ever triggers a download by itself.
 */
export interface AskCutoutFinderPrompt {
  readonly documentId: string;
  readonly revision: number;
  readonly wish: string;
  readonly rerunKey: string;
}

type RerunHandler = (prompt: AskCutoutFinderPrompt) => void;

let currentPrompt: AskCutoutFinderPrompt | null = null;
let downloading = false;
let rerunHandler: RerunHandler | null = null;
let warmedOnce = false;
const reranKeys = new Set<string>();
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of [...listeners]) listener();
}

export function subscribeAskCutoutFinderPrompt(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function readAskCutoutFinderPrompt(): AskCutoutFinderPrompt | null {
  return isCutoutFinderDeclinedThisVisit() ? null : currentPrompt;
}

export function readAskCutoutFinderDownloading(): boolean {
  return downloading;
}

export function setAskCutoutFinderDownloading(active: boolean): void {
  if (downloading === active) return;
  downloading = active;
  notify();
}

export function offerAskCutoutFinder(documentId: string, revision: number, wish: string, turnKey: string): void {
  if (objectModelAllowed() || isCutoutFinderDeclinedThisVisit()) return;
  const rerunKey = `${documentId}:${revision}:${turnKey}:${wish.trim().toLowerCase()}`;
  if (currentPrompt?.rerunKey === rerunKey) return;
  if (!claimCutoutFinderPrompt('ask')) return;
  currentPrompt = { documentId, revision, wish, rerunKey };
  notify();
}

export function clearAskCutoutFinder(): void {
  if (currentPrompt === null) return;
  currentPrompt = null;
  releaseCutoutFinderPrompt('ask');
  notify();
}

/** Offers the finder download after a refusal or a doubtful draft when the model is missing; otherwise clears any old offer. */
export function noteAskCutoutFinderOutcome(
  preparation: Readonly<{ wasFinderUnavailable(): boolean; isDoubtfulForFinder(): boolean }>,
  document: Readonly<{ id: string; revision: number }> | null | undefined,
  wish: string,
  intentRevision: number,
  refused: boolean,
): void {
  if (document && preparation.wasFinderUnavailable() && (refused || preparation.isDoubtfulForFinder())) {
    offerAskCutoutFinder(document.id, document.revision, wish, String(intentRevision));
  } else {
    clearAskCutoutFinder();
  }
}

/** Not Now in this visit: never ask a second time before the next visit (shared across Ask and menus). */
export function declineAskCutoutFinderThisVisit(): void {
  declineCutoutFinderPromptThisVisit();
  currentPrompt = null;
  notify();
}

export function registerAskCutoutFinderRerun(handler: RerunHandler | null): () => void {
  rerunHandler = handler;
  return () => { if (rerunHandler === handler) rerunHandler = null; };
}

/** Runs the waiting wish once after the person's pressed download finishes. */
export function triggerAskCutoutFinderRerun(prompt: AskCutoutFinderPrompt): boolean {
  if (reranKeys.has(prompt.rerunKey)) return false;
  reranKeys.add(prompt.rerunKey);
  if (currentPrompt?.rerunKey === prompt.rerunKey) {
    currentPrompt = null;
    releaseCutoutFinderPrompt('ask');
    notify();
  }
  rerunHandler?.(prompt);
  return true;
}

/**
 * True when the wording asks to cut out one named product/subject ("cut out the product", "cut out the bottle"),
 * as opposed to removing/replacing/blurring the background ("remove the background", "cut out the background").
 */
export function asksForSingleProductCutout(wording: string): boolean {
  if (typeof wording !== 'string' || wording.length > 2000) return false;
  // Read before everyday-word rewriting, which turns "cut out the product" into "remove the background".
  const text = stripConversationalEdgesV1(wording);
  return /^cut out (?!the background\b|background\b|the backdrop\b|backdrop\b)/u.test(text);
}

/**
 * When Ask opens with a photo and the object model is already stored on this device, warms its worker once in idle time.
 * Reads Cache Storage only; never triggers a download.
 */
export function scheduleWarmAskObjectFinder(): () => void {
  if (warmedOnce || typeof window === 'undefined') return () => undefined;
  let cancelled = false;
  const run = () => {
    if (cancelled || warmedOnce) return;
    warmedOnce = true;
    void import('@/ui/canvas/cutout-finder/subjectObjectFinder')
      .then(({ warmCachedSubjectObjectFinder }) => (!cancelled ? warmCachedSubjectObjectFinder() : undefined))
      .catch(() => undefined);
  };
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(run, { timeout: 2500 });
    return () => { cancelled = true; window.cancelIdleCallback(id); };
  }
  const timer = window.setTimeout(run, 1200);
  return () => { cancelled = true; window.clearTimeout(timer); };
}

export function resetAskCutoutFinderStateForTests(): void {
  resetCutoutFinderPromptForTests();
  currentPrompt = null;
  downloading = false;
  rerunHandler = null;
  warmedOnce = false;
  reranKeys.clear();
  notify();
}
