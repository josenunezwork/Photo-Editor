import type { GeneralImagePace } from '@/lib/automation/generalImage/types';
import { ENGINE_OFFER_STORAGE_KEY } from '@/lib/shell/engineOffer';

/** The choices a person made for their last hand-started engine task, kept for this browser tab only. */
export interface GeneralImageSessionSetup {
  readonly pairingAddress: string;
  readonly sharePreviews: boolean;
  readonly maxModelCostMicros: number;
  readonly pace: GeneralImagePace;
}

const SETUP_KEY = 'gimpshop.generalImage.engine';
const OFFER_KEY = ENGINE_OFFER_STORAGE_KEY;
const TOKEN = /^[a-f0-9]{64}$/;
const PACES: readonly string[] = ['until-accepted', 'until-complete', 'each-candidate'];

/** The worker's one-run token from an `#engine=<token>` link, or null for any other fragment. */
export function generalImageEngineOfferFromHash(hash: string): string | null {
  const match = /^#engine=([a-f0-9]{64})$/.exec(hash);
  return match ? match[1]! : null;
}

function parseSetup(raw: string | null): GeneralImageSessionSetup | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<GeneralImageSessionSetup> | null;
    if (!value || typeof value.pairingAddress !== 'string' || value.pairingAddress.length === 0 || value.pairingAddress.length > 256
      || typeof value.sharePreviews !== 'boolean' || !Number.isSafeInteger(value.maxModelCostMicros) || (value.maxModelCostMicros as number) < 0
      || typeof value.pace !== 'string' || !PACES.includes(value.pace)) return null;
    return Object.freeze({ pairingAddress: value.pairingAddress, sharePreviews: value.sharePreviews, maxModelCostMicros: value.maxModelCostMicros as number, pace: value.pace });
  } catch { return null; }
}

function read(key: string): string | null {
  try { return typeof sessionStorage === 'undefined' ? null : sessionStorage.getItem(key); } catch { return null; }
}
function write(key: string, value: string | null): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    if (value === null) sessionStorage.removeItem(key); else sessionStorage.setItem(key, value);
  } catch { /* The tab still holds the value in memory for this visit. */ }
}

let current: GeneralImageSessionSetup | null = parseSetup(read(SETUP_KEY));
let offer: string | null = (() => { const stored = read(OFFER_KEY); return stored && TOKEN.test(stored) ? stored : null; })();
const listeners = new Set<() => void>();
const notify = (): void => { for (const listener of listeners) listener(); };

/**
 * ADR 0097. Tab storage only (`sessionStorage`): a reload keeps the connection, closing the tab forgets it, and
 * nothing is written to `localStorage` or sent anywhere. The token is the worker's own one-run token, so a stored
 * value stops working the moment that worker stops.
 */
export const generalImageSessionSetup = Object.freeze({
  get: (): GeneralImageSessionSetup | null => current,
  set: (setup: GeneralImageSessionSetup): void => {
    current = Object.freeze({ ...setup }); offer = null;
    write(SETUP_KEY, JSON.stringify(current)); write(OFFER_KEY, null); notify();
  },
  clear: (): void => {
    if (current === null && offer === null) return;
    current = null; offer = null; write(SETUP_KEY, null); write(OFFER_KEY, null); notify();
  },
  /** A worker token offered by its own link and not yet used for a task: it prefills pairing and decides nothing else. */
  getOffer: (): string | null => offer,
  /** Takes an `#engine=` token out of the address bar. Returns whether one was taken. */
  consumeOfferFromLocation: (): boolean => {
    if (typeof window === 'undefined') return false;
    const token = generalImageEngineOfferFromHash(window.location.hash);
    if (!token) return false;
    try { window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search); } catch { /* The token is still taken below. */ }
    offer = token; write(OFFER_KEY, token); notify();
    return true;
  },
  subscribe: (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
});

generalImageSessionSetup.consumeOfferFromLocation();
