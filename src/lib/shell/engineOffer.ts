/**
 * ADR 0097: the image worker's own link carries its one-run token as `#engine=<token>`. This takes it out of the
 * address bar as the page starts, before anything else reads the location, and leaves it in tab storage for the
 * engine setup to pick up. It decides nothing and contacts nothing.
 */
export const ENGINE_OFFER_STORAGE_KEY = 'gimpshop.generalImage.engineOffer';

export function consumeEngineOfferFromLocation(): boolean {
  if (typeof window === 'undefined') return false;
  const match = /^#engine=([a-f0-9]{64})$/.exec(window.location.hash);
  if (!match) return false;
  try { window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search); } catch { /* The token is still stored below. */ }
  try { window.sessionStorage.setItem(ENGINE_OFFER_STORAGE_KEY, match[1]!); } catch { return false; }
  return true;
}
