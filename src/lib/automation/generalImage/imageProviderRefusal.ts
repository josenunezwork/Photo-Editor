import { readExactDataRecord } from '@/lib/automation/core/exactData';

export type GeneralImageProvider = 'gemini' | 'openai' | 'agy';
export type GeneralImageProviderRefusal = Readonly<{
  provider: GeneralImageProvider;
  reason: 'billing' | 'quota' | 'not-billed' | 'no-room';
}>;

/** The two refusals of the person's own agy, as they are told; `errors.ts` has them as failure reasons. */
export const AGY_REFUSAL_COPY = Object.freeze({
  'agy-used-up': 'Your Antigravity plan has no images left for now.',
  'agy-no-room': 'Google has no room for images right now.',
});
/** The refusal a failure reason stands for: one that came before anything was sent travels only as its reason. */
export function imageProviderRefusalOfReason(reason: string | undefined): GeneralImageProviderRefusal | undefined {
  return reason === 'agy-used-up' ? { provider: 'agy', reason: 'quota' } : reason === 'agy-no-room' ? { provider: 'agy', reason: 'no-room' } : undefined;
}

export function parseGeneralImageProviderRefusal(value: unknown): GeneralImageProviderRefusal | null {
  const refusal = readExactDataRecord(value, { required: ['provider', 'reason'] });
  if (!refusal || (refusal.provider !== 'gemini' && refusal.provider !== 'openai' && refusal.provider !== 'agy')
    || (refusal.reason !== 'billing' && refusal.reason !== 'quota' && refusal.reason !== 'not-billed' && refusal.reason !== 'no-room')) return null;
  return { provider: refusal.provider, reason: refusal.reason };
}
