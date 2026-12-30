import type { QualityPlace, QualityUse } from '@/lib/run/quality/choice';
import { readQualityStanding } from './choiceStore';

export type MaySend =
  | { readonly ok: true; readonly limitMicros: number; readonly by: 'saved' | 'typed'; readonly at?: string; readonly savedMicros?: number }
  | { readonly ok: false; readonly why: 'nobody-chose' | 'this-mac-only' | 'choice-unreadable'; readonly at?: string }
  | { readonly ok: false; readonly why: 'above-saved-limit'; readonly savedMicros: number };

export async function maySend(ask: { readonly directory: string | null; readonly place: QualityPlace; readonly use: QualityUse; readonly typedLimitMicros?: number }): Promise<MaySend> {
  const typed = ask.typedLimitMicros, saved = await readQualityStanding(ask.directory, ask.place, ask.use);
  if (saved.standing === 'unreadable') return { ok: false, why: 'choice-unreadable' };
  if (saved.standing === 'this-mac') return { ok: false, why: 'this-mac-only', at: saved.at };
  if (saved.standing === 'none') return typed === undefined ? { ok: false, why: 'nobody-chose' } : { ok: true, limitMicros: typed, by: 'typed' };
  if (typed !== undefined && typed > saved.limitMicros) return { ok: false, why: 'above-saved-limit', savedMicros: saved.limitMicros };
  return { ok: true, limitMicros: typed ?? saved.limitMicros, by: 'saved', at: saved.at, savedMicros: saved.limitMicros };
}
