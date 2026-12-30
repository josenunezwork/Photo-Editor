/**
 * The conversation at the desk: one model, one conversation, tool calls until it finishes. What it costs does not grow with every step:
 * the page and what was said are read again from the provider's memory, and old pictures leave the conversation several at a time.
 */
import type { Pixels } from '@/lib/automation/askChain/types';

export type DeskModel = 'small' | 'large' | 'lead';
export interface Tool { readonly name: string; readonly description: string; readonly input_schema: Readonly<Record<string, unknown>> }
/** A part of what the model said. What this code does not know goes back as it came. */
export type Block = Readonly<Record<string, unknown>> & { readonly type: string };
export interface ToolCall { readonly id: string; readonly name: string; readonly input: unknown }
export type Said = { readonly is: 'words'; readonly text: string } | { readonly is: 'picture'; readonly pixels: Pixels };
/** `replies` answer the calls of the turn before, in their order; `said` stands alone in the first turn, and after a turn without a call. */
export type Turn = { readonly by: 'model'; readonly blocks: readonly Block[] } | { readonly by: 'desk'; readonly said: readonly Said[]; readonly replies: readonly { readonly id: string; readonly isError: boolean; readonly said: readonly Said[] }[] };
export interface TalkAsk { readonly page: string; readonly tools: readonly Tool[]; readonly turns: readonly Turn[]; readonly model: DeskModel }
export interface TalkAnswer { readonly blocks: readonly Block[]; readonly usd: number; readonly ms: number; /** It stopped because it had no more room for words. */ readonly isCut: boolean }
/** `mostShown`: so many new pictures one question takes beside those that always go along. */
export type Talk = ((ask: TalkAsk, signal: AbortSignal) => Promise<TalkAnswer>) & { readonly mostShown?: number };

export const callsIn = (blocks: readonly Block[]): ToolCall[] => blocks.flatMap((one) => (one.type === 'tool_use' && typeof one.id === 'string' && typeof one.name === 'string' ? [{ id: one.id, name: one.name, input: one.input }] : []));
export const textIn = (blocks: readonly Block[]): string => blocks.flatMap((one) => (one.type === 'text' && typeof one.text === 'string' ? [one.text] : [])).join('\n').trim();

/** So many pictures stay in the conversation at most, and so many are left when the old ones go. Each time that happens the rest is read anew at the full price, so they go together. */
export const MOST_PICTURES = 18, LEFT_PICTURES = 6;
const GONE: Said = { is: 'words', text: '(This view was taken out to make room. Look again if you need it.)' };
/** A thought is signed for the very conversation it stood in. Once something before it was taken out it is refused, so the old thoughts go with the old pictures; what was said and called stays. */
const isLasting = ({ type }: Block): boolean => type !== 'thinking' && type !== 'redacted_thinking';
const picturesIn = (said: readonly Said[]): number => said.filter(({ is }) => is === 'picture').length;
export function withoutOld(turns: readonly Turn[], first = 1): readonly Turn[] {
  const count = turns.reduce((sum, turn, n) => sum + (n < first || turn.by === 'model' ? 0 : picturesIn(turn.said) + turn.replies.reduce((all, one) => all + picturesIn(one.said), 0)), 0);
  if (count <= MOST_PICTURES) return turns;
  // Nobody has seen those of the newest turn yet.
  const last = turns.at(-1), newest = last?.by === 'desk' && turns.length > first ? picturesIn(last.said) + last.replies.reduce((all, one) => all + picturesIn(one.said), 0) : 0;
  let over = count - Math.max(LEFT_PICTURES, newest);
  const thin = (said: readonly Said[]): readonly Said[] => said.map((one) => (one.is === 'picture' && over > 0 ? (over -= 1, GONE) : one));
  return turns.map((turn, n) => (turn.by === 'model' ? { ...turn, blocks: turn.blocks.filter(isLasting) } : n < first || over <= 0 ? turn : { ...turn, said: thin(turn.said), replies: turn.replies.map((one) => ({ ...one, said: thin(one.said) })) }));
}
