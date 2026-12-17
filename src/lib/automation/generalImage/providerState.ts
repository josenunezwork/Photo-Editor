/**
 * Why the engine's model provider is limited right now (quota, rate limit, sign-in, cleanup halt). Advisory only: it
 * never changes `providerReady` or what the editor lets the person send. It travels in a response header, not the
 * status body, because older pages parse the status body as an exact record and would treat a new key as no engine.
 */
import type { GeneralImageModelRefusalCause } from './errors';

export const GENERAL_IMAGE_PROVIDER_STATE_HEADER = 'X-Gimpshop-Provider-State';

export const GENERAL_IMAGE_PROVIDER_STATE_KINDS = Object.freeze(['quota', 'rate-limited', 'signed-out', 'halted'] as const);
export type GeneralImageProviderStateKind = typeof GENERAL_IMAGE_PROVIDER_STATE_KINDS[number];

/** `since` and `until` are epoch milliseconds; `until`, when present, is after `since`. */
export type GeneralImageProviderState = Readonly<{ kind: GeneralImageProviderStateKind; since: number; until?: number }>;

const validTime = (value: number) => Number.isSafeInteger(value) && value >= 0;

/** `kind;since=<ms>[;until=<ms>]`. */
export function formatGeneralImageProviderStateHeader(state: GeneralImageProviderState): string {
  if (!GENERAL_IMAGE_PROVIDER_STATE_KINDS.includes(state.kind) || !validTime(state.since)
    || (state.until !== undefined && (!validTime(state.until) || state.until <= state.since))) {
    throw new TypeError('Invalid provider state.');
  }
  return `${state.kind};since=${state.since}${state.until === undefined ? '' : `;until=${state.until}`}`;
}

/** Strict: anything but the exact format gives undefined, so a malformed header never fails a status read. */
export function parseGeneralImageProviderStateHeader(value: string | null): GeneralImageProviderState | undefined {
  if (value === null || value.length > 100) return undefined;
  const match = /^([a-z-]+);since=(0|[1-9][0-9]*)(?:;until=(0|[1-9][0-9]*))?$/.exec(value);
  if (!match) return undefined;
  const kind = match[1] as GeneralImageProviderStateKind;
  if (!GENERAL_IMAGE_PROVIDER_STATE_KINDS.includes(kind)) return undefined;
  const since = Number(match[2]);
  const until = match[3] === undefined ? undefined : Number(match[3]);
  if (!validTime(since) || (until !== undefined && (!validTime(until) || until <= since))) return undefined;
  return Object.freeze(until === undefined ? { kind, since } : { kind, since, until });
}

/** The provider state a refused turn's cause implies, or null for a cause that says nothing about the provider. */
export function generalImageProviderStateKindForCause(cause: GeneralImageModelRefusalCause | null | undefined): Exclude<GeneralImageProviderStateKind, 'halted'> | null {
  switch (cause) {
    case 'provider-quota': return 'quota';
    case 'provider-rate-limited': return 'rate-limited';
    case 'provider-auth': return 'signed-out';
    default: return null;
  }
}

/** A rate limit is short-lived: the state lapses this long after it was seen. Quota and sign-out last until a clean turn. */
export const GENERAL_IMAGE_RATE_LIMITED_STATE_MS = 120_000;

/** The state still worth reporting at `now`, or null once a rate limit has lapsed. */
export function currentGeneralImageProviderState(state: GeneralImageProviderState | null, now: number): GeneralImageProviderState | null {
  if (state?.kind === 'rate-limited' && now - state.since >= GENERAL_IMAGE_RATE_LIMITED_STATE_MS) return null;
  return state;
}

/**
 * Models newer than the ones the engine runs, seen in a provider's list but not priced yet. Advisory, and in a header for
 * the same reason as the provider state. It is not a provider state: those mark a stopped task as the provider's failure.
 */
export const GENERAL_IMAGE_NEWER_MODELS_HEADER = 'X-Gimpshop-Newer-Models';

const NEWER_MODELS = /^[a-z0-9][a-z0-9.-]{0,63}(?:,[a-z0-9][a-z0-9.-]{0,63}){0,3}$/;

/** Undefined for anything but one to four plain model ids, so a bad name is dropped and the status still arrives. */
export function parseGeneralImageNewerModelsHeader(value: string | null): readonly string[] | undefined {
  return value !== null && NEWER_MODELS.test(value) ? Object.freeze(value.split(',')) : undefined;
}
