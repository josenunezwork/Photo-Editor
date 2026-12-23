import { ASK_COPY } from './askCopy';
import { ASK_OFFER_COPY } from './askOfferCopy';

/**
 * Where a person's press of Ask's engine button goes: an express send that starts with the remembered setup, the
 * engine's Send card (its sharing review), or the engine's setup. The host builds every Ask engine hand-off from this
 * one decision (`engineHandOffFor`), and the button's label reads the same call, so the name cannot promise a route the
 * press does not take. Adding a second predicate for the label is the wrong edit.
 */
export type AskEngineOpenRoute = 'express' | 'review' | 'setup';

/**
 * `opensReview` is read only with a remembered setup: it says the words must stop at the Send card anyway (a removal,
 * explicit engine words, glass, compound perspective).
 */
export function askEngineOpenRoute(remembered: boolean, offered: boolean, opensReview: () => boolean): AskEngineOpenRoute {
  if (!remembered && !offered) return 'setup';
  return remembered && !opensReview() ? 'express' : 'review';
}

/** Whether the remembered engine settings let a run buy images. */
export const allowsPaidImages = (setup: Readonly<{ allowImageServices: boolean; maxImageCostMicros: number }> | null): boolean =>
  setup !== null && setup.allowImageServices && setup.maxImageCostMicros > 0;

/**
 * Where the press lands, in the host's own order: beside a project page a person's non-setup hand-off opens the page's
 * photo first (`openHubAskPhotoForEngine`), so neither a send nor the Send card happens there. An express send whose
 * remembered settings include paid images stops at the Send card (`GeneralImageTaskPanel`), so it is a review by name.
 */
export type AskEngineOpenTarget = AskEngineOpenRoute | 'hub-photo';
export function askEngineOpenTarget(route: AskEngineOpenRoute, hubTakes: () => boolean, paidImages = false): AskEngineOpenTarget {
  return route !== 'setup' && hubTakes() ? 'hub-photo' : route === 'express' && paidImages ? 'review' : route;
}

/**
 * The engine button's name for a route: a press that starts at once says Send to Image Engine, one that opens the Send
 * card says Review and Send…. The setup route, a press that opens a project page's photo, and a host that does not say
 * where the press goes keep the neutral name.
 */
export function askEngineOpenLabel(route: AskEngineOpenTarget | undefined): string {
  return route === 'express' ? ASK_OFFER_COPY.sendToEngine : route === 'review' ? ASK_OFFER_COPY.reviewInEngine : ASK_COPY.openInEngine;
}
