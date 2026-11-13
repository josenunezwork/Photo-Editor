/**
 * ADR 0097: the image worker's own link carries its one-run token as `#engine=<token>`. This takes it out of the
 * address bar as the page starts, before anything else reads the location, and leaves it in tab storage for the
 * engine setup to pick up. It decides nothing and contacts nothing.
 */
export const ENGINE_OFFER_STORAGE_KEY = 'gimpshop.generalImage.engineOffer';

/** Whether this page load arrived by that link. A flag, never the token; read once by `takeEngineLinkArrival`. */
let arrivedByEngineLink = false;

export function consumeEngineOfferFromLocation(): boolean {
  if (typeof window === 'undefined') return false;
  const match = /^#engine=([a-f0-9]{64})$/.exec(window.location.hash);
  if (!match) return false;
  try { window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search); } catch { /* The token is still stored below. */ }
  try { window.sessionStorage.setItem(ENGINE_OFFER_STORAGE_KEY, match[1]!); } catch { return false; }
  arrivedByEngineLink = true;
  return true;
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
