import type { QualityPlace, QualityUse } from '@/lib/run/quality/choice';
import { readQualityStanding } from './choiceStore';

export type MaySend =
  | { readonly ok: true; readonly limitMicros: number; readonly by: 'saved' | 'typed'; readonly at?: string; /** The limit as the person saved it, before a typed cap. */ readonly savedMicros?: number }
  | { readonly ok: false; readonly why: 'nobody-chose' | 'this-mac-only' | 'choice-unreadable'; readonly at?: string }
  | { readonly ok: false; readonly why: 'above-saved-limit'; readonly savedMicros: number };

/**
 * May photos of this place go to this service now, and for at most how much? The only rule there is: `askBeforeSending` asks
 * it again for every photo. A cap typed on the command line counts for its own run where nobody has chosen; where somebody
 * has, it can lower their limit, and can neither raise it nor overrule a no.
 */
export async function maySend(ask: { readonly directory: string | null; readonly place: QualityPlace; readonly use: QualityUse; readonly typedLimitMicros?: number }): Promise<MaySend> {
  const typed = ask.typedLimitMicros, saved = await readQualityStanding(ask.directory, ask.place, ask.use);
  if (saved.standing === 'unreadable') return { ok: false, why: 'choice-unreadable' };
  if (saved.standing === 'this-mac') return { ok: false, why: 'this-mac-only', at: saved.at };
  if (saved.standing === 'none') return typed === undefined ? { ok: false, why: 'nobody-chose' } : { ok: true, limitMicros: typed, by: 'typed' };
  if (typed !== undefined && typed > saved.limitMicros) return { ok: false, why: 'above-saved-limit', savedMicros: saved.limitMicros };
  return { ok: true, limitMicros: typed ?? saved.limitMicros, by: 'saved', at: saved.at, savedMicros: saved.limitMicros };
}
