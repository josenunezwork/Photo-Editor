import { readExactDataRecord } from '@/lib/automation/core/exactData';

export type GeneralImageProvider = 'gemini' | 'openai' | 'agy';
export type GeneralImageProviderRefusal = Readonly<{
  provider: GeneralImageProvider;
  reason: 'billing' | 'quota' | 'not-billed';
}>;

export function parseGeneralImageProviderRefusal(value: unknown): GeneralImageProviderRefusal | null {
  const refusal = readExactDataRecord(value, { required: ['provider', 'reason'] });
  if (!refusal || (refusal.provider !== 'gemini' && refusal.provider !== 'openai' && refusal.provider !== 'agy')
    || (refusal.reason !== 'billing' && refusal.reason !== 'quota' && refusal.reason !== 'not-billed')) return null;
  return { provider: refusal.provider, reason: refusal.reason };
}
