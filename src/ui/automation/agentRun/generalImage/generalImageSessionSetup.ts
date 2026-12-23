import type { GeneralImagePace } from '@/lib/automation/generalImage/types';
import { parseGeneralImagePairing } from '@/lib/automation/generalImage/discovery';
import { ENGINE_OFFER_STORAGE_KEY } from '@/lib/shell/engineOffer';
import { usePaidImageGenerationPreference } from '@/lib/shell/paidImageGenerationPreference';

/** The choices a person made for their last hand-started engine task, kept for this browser tab only. */
export interface GeneralImageSessionSetup {
  readonly pairingAddress: string;
  readonly sharePreviews: boolean;
  readonly maxModelCostMicros: number;
  readonly pace: GeneralImagePace;
  /** Whether that task granted the named service permission to edit its photo. */
  readonly allowImageServices: boolean;
  /** No provider was chosen. A fresh Send can offer the default without reusing an old grant. */
  readonly imageServiceChoiceUnset?: true;
  /** The per-task image limit agreed with that choice; 0 when the image service is off. */
  readonly maxImageCostMicros: number;
  /**
   * The image service the person agreed to, as the worker named it (`provider / model`); null when off. An express
   * start uses the image service only while the paired worker still names this same one.
   */
  readonly imageServiceName: string | null;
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
    const imageService = parseImageServiceChoice(value);
    if (!imageService) return null;
    return Object.freeze({ pairingAddress: value.pairingAddress, sharePreviews: value.sharePreviews, maxModelCostMicros: value.maxModelCostMicros as number, pace: value.pace, ...imageService,
      ...(!imageService.allowImageServices && (value.allowImageServices === undefined || value.imageServiceChoiceUnset === true) ? { imageServiceChoiceUnset: true as const } : {}) });
  } catch { return null; }
}

type ImageServiceChoice = Pick<GeneralImageSessionSetup, 'allowImageServices' | 'maxImageCostMicros' | 'imageServiceName'>;
const IMAGE_SERVICE_OFF: ImageServiceChoice = Object.freeze({ allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null });

/** No stored grant can authorize a send without both the limit and the exact named service. */
function parseImageServiceChoice(value: Partial<GeneralImageSessionSetup>): ImageServiceChoice | null {
  if (value.allowImageServices === undefined) return IMAGE_SERVICE_OFF;
  if (typeof value.allowImageServices !== 'boolean') return null;
  if (!value.allowImageServices) return IMAGE_SERVICE_OFF;
  const limit = value.maxImageCostMicros, name = value.imageServiceName;
  if (!Number.isSafeInteger(limit) || (limit as number) <= 0 || typeof name !== 'string' || name.length === 0 || name.length > 256) return null;
  return Object.freeze({ allowImageServices: true, maxImageCostMicros: limit as number, imageServiceName: name });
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

let current: GeneralImageSessionSetup | null = __AGENTIC_PROVIDERS__ ? parseSetup(read(SETUP_KEY)) : null;
const preference = usePaidImageGenerationPreference;
// Older saves used the same false for the old default and an opt-out. Preserve it because consent cannot be recovered.
if (current && !current.allowImageServices && !current.imageServiceChoiceUnset && preference.getState().choice === null) {
  preference.getState().setChoice(false);
}
let localOnlyCurrent: GeneralImageSessionSetup | null = null;
let offer: string | null = __AGENTIC_PROVIDERS__ ? (() => { const stored = read(OFFER_KEY); return stored && TOKEN.test(stored) ? stored : null; })() : null;
// An `#engine=` link written at boot (engineOffer.ts) precedes this module; drop any older tab setup after preserving a legacy opt-out above.
if (offer && current) {
  current = null;
  write(SETUP_KEY, null);
}
/** The link another tab handed over. It lives in this page only: neither it nor a setup that holds it reaches tab storage. */
let borrowed: string | null = null;
const tokenOf = (address: string): string | null => parseGeneralImagePairing(address)?.token ?? null;
const listeners = new Set<() => void>();
const notify = (): void => { for (const listener of listeners) listener(); };
const acceptOffer = (token: string, fromAnotherTab = false): void => {
  if (fromAnotherTab) borrowed = token; else if (borrowed === token) borrowed = null;
  // Replacing current keeps pairing pointed at the new link and prevents an earlier run's sharing choices from carrying over.
  offer = token; current = null; localOnlyCurrent = null; write(SETUP_KEY, null); write(OFFER_KEY, fromAnotherTab ? null : token); notify();
};
preference.subscribe((next, previous) => { if (next.choice !== previous.choice) notify(); });

/**
 * ADR 0097. Tab storage only (`sessionStorage`): a reload keeps the connection, closing the tab forgets it, and
 * the paired recipient and allowance stay in the tab. The separate profile preference stores only a boolean.
 * A link another tab gave this one is not even that: it is held in memory, so a reload asks for one more press.
 * The token is the worker's own one-run token, so it stops working the moment that worker stops.
 */
export const generalImageSessionSetup = Object.freeze({
  get: (): GeneralImageSessionSetup | null => {
    if (!current?.allowImageServices || preference.getState().choice !== false) return current;
    return localOnlyCurrent ??= Object.freeze({ ...current, ...IMAGE_SERVICE_OFF });
  },
  set: (setup: GeneralImageSessionSetup): void => {
    // The stored value is what a reload reads back, so a choice that would not read back is kept as off.
    current = Object.freeze({ ...setup, ...(parseImageServiceChoice(setup) ?? IMAGE_SERVICE_OFF) }); offer = null; localOnlyCurrent = null;
    write(SETUP_KEY, borrowed !== null && tokenOf(current.pairingAddress) === borrowed ? null : JSON.stringify(current)); write(OFFER_KEY, null); notify();
  },
  clear: (): void => {
    if (current === null && offer === null) return;
    current = null; offer = null; localOnlyCurrent = null; write(SETUP_KEY, null); write(OFFER_KEY, null); notify();
  },
  /** A worker token offered by its own link and not yet used for a task: it prefills pairing and decides nothing else. */
  getOffer: (): string | null => offer,
  /** The origin-checked, one-use handshake offers pairing, never a sharing choice. */
  offer: (token: string): void => {
    if (!TOKEN.test(token)) return;
    acceptOffer(token);
  },
  /** A link another tab of this browser gave this one on the person's press (generalImageConnection.ts): an offer, kept in memory only. */
  borrow: (token: string): void => {
    if (!TOKEN.test(token)) return;
    acceptOffer(token, true);
  },
  /** Reconnect can recheck a live token, while a fresh Send must supply the sharing choices. */
  offerForReview: (): void => {
    if (!current) return;
    offer = tokenOf(current.pairingAddress);
    current = null; localOnlyCurrent = null;
    write(SETUP_KEY, null); write(OFFER_KEY, offer === borrowed ? null : offer); notify();
  },
  /** Takes an `#engine=` token out of the address bar. Returns whether one was taken. */
  consumeOfferFromLocation: (): boolean => {
    if (typeof window === 'undefined') return false;
    const token = generalImageEngineOfferFromHash(window.location.hash);
    if (!token) return false;
    try { window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search); } catch { /* The token is still taken below. */ }
    acceptOffer(token);
    return true;
  },
  subscribe: (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
});

if (__AGENTIC_PROVIDERS__) generalImageSessionSetup.consumeOfferFromLocation();
