/**
 * ADR 0097: the image worker's own link carries its one-run token as `#engine=<token>`. This takes it out of the
 * address bar as the page starts, before anything else reads the location, and leaves it in tab storage for the
 * engine setup to pick up. It decides nothing and contacts nothing.
 */
export const ENGINE_OFFER_STORAGE_KEY = 'gimpshop.generalImage.engineOffer';

/** Whether this page load arrived by that link. A flag, never the token; read once by `takeEngineLinkArrival`. */
let arrivedByEngineLink = false;

/** Takes an `#engine=` token out of the address bar; null for any other fragment, which stays. */
function takeTokenFromLocation(): string | null {
  const match = /^#engine=([a-f0-9]{64})$/.exec(window.location.hash);
  if (!match) return null;
  try { window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search); } catch { /* The caller still has the token. */ }
  return match[1]!;
}

function keepForTab(token: string): boolean {
  try { window.sessionStorage.setItem(ENGINE_OFFER_STORAGE_KEY, token); return true; } catch { return false; }
}

export function consumeEngineOfferFromLocation(): boolean {
  if (typeof window === 'undefined') return false;
  const token = takeTokenFromLocation();
  if (token === null || !keepForTab(token)) return false;
  arrivedByEngineLink = true;
  return true;
}

let takeLink: ((token: string) => void) | null = null;

/** The engine connection takes later links itself once it has loaded, so one that no longer works cannot replace one that does. */
export function setEngineLinkTaker(taker: ((token: string) => void) | null): void { takeLink = taker; }

let giveLink: (() => Promise<string | null>) | null = null;

/** Told at the start (main.tsx): where the link of a connected engine is held. That part of the app lies above those that ask the engine. */
export function setEngineLinkGiver(giver: (() => Promise<string | null>) | null): void { giveLink = giver; }
/** The engine's address with its one-run token; null without a connection. Asked for the first time it looks once for an engine this browser was connected to before, as the Ask panel does when it opens. */
export const engineLink = (): Promise<string | null> => giveLink?.() ?? Promise.resolve(null);

/**
 * The same link opened in a tab that already runs the editor changes only the fragment: nothing reloads, so the boot
 * read above never sees it. This takes it then. `arrived` hears that a link came, never the token.
 */
export function watchEngineLinks(arrived: () => void): () => void {
  const opened = () => {
    const token = takeTokenFromLocation();
    if (token === null) return;
    if (takeLink) takeLink(token);
    else keepForTab(token);
    arrived();
  };
  window.addEventListener('hashchange', opened);
  return () => { window.removeEventListener('hashchange', opened); };
}

/**
 * UX10 F2 — true once for a page load that `consumeEngineOfferFromLocation` took a link from, then false, so the
 * shell can open Ask for it exactly once. A reload of the same tab keeps the stored offer but is not an arrival.
 */
export function takeEngineLinkArrival(): boolean {
  const arrived = arrivedByEngineLink;
  arrivedByEngineLink = false;
  return arrived;
}
