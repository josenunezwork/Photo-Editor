/**
 * The conversation at the desk: one model, one conversation, tool calls until it finishes. What it costs does not grow with every step:
 * the page and what was said are read again from the provider's memory, and old pictures leave the conversation several at a time.
 */
import type { Pixels } from '@/lib/automation/askChain/types';
import { KEY_PRICES, pictureTokens } from '@/lib/automation/askWay/askWay';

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

/**
 * What was said stays letter for letter as it is, for the provider reads it again at a tenth of the price up to the first place that
 * changed, and everything behind that anew. So old pictures and long old words go seldom and all together: when there are more than
 * this, or when another model goes on, who has read nothing yet. Measured on two long talks: half the price of small steps.
 */
export const MOST_PICTURES = 24, LEFT_PICTURES = 6, MOST_LETTERS = 60_000;
/** So many of the last steps keep their words when that happens, and so many letters stay of each part of an older one. */
const WHOLE_STEPS = 4, SHORT = 280;
export const TAKEN_OUT = '(This view was taken out to make room. Look again if you need it.)';
const GONE: Said = { is: 'words', text: TAKEN_OUT };
/** A thought is signed for the very conversation it stood in. Once something before it was taken out it is refused, so the old thoughts go with the old pictures; what was said and called stays. */
const isLasting = ({ type }: Block): boolean => type !== 'thinking' && type !== 'redacted_thinking';
const partsOf = (turn: Turn): readonly Said[] => (turn.by === 'model' ? [] : [...turn.replies.flatMap(({ said }) => said), ...turn.said]), picturesIn = (turn: Turn): number => partsOf(turn).filter(({ is }) => is === 'picture').length;
const lettersIn = (turn: Turn): number => (turn.by === 'model' ? JSON.stringify(turn.blocks.filter(isLasting)).length : partsOf(turn).reduce((sum, one) => sum + (one.is === 'words' ? one.text.length : 0), 0));
const shortened = (text: string, rest: string): string => (text.length <= SHORT + rest.length + 8 ? text : `${text.slice(0, SHORT)}${rest.replace('#', (text.length - SHORT).toString())}`);
const shortBlock = (block: Block): Block => {
  if (block.type === 'text' && typeof block.text === 'string') return { ...block, text: shortened(block.text, ' …') };
  const { input } = block;
  return typeof input === 'object' && input !== null && 'program' in input && typeof input.program === 'string' ? { ...block, input: { ...input, program: shortened(input.program, '\n// … # more letters') } } : block;
};

/** How long a talk is, for how long it may get: the count by which that was measured and chosen. No money is set aside by it; `mostTokensIn` does that, and counts more. */
export function talkTokens(text: string, pictures: readonly number[] = []): number {
  let others = 0;
  for (let at = 0; at < text.length; at += 1) if (text.charCodeAt(at) > 126) others += 1;
  return Math.ceil((text.length - others) / 3) + others * 2 + pictures.reduce((sum, tokens) => sum + tokens, 0);
}
const tokensIn = (turn: Turn): number => (turn.by === 'model' ? talkTokens(JSON.stringify(turn.blocks)) : talkTokens(partsOf(turn).map((one) => (one.is === 'words' ? one.text : '')).join('\n'), partsOf(turn).flatMap((one) => (one.is === 'picture' ? [pictureTokens(one.pixels)] : []))));
/** The tokens a talk may take beside its page and tools: a question to the small model that is longer than its table says costs five times as much, all of it. */
export const roomFor = (model: DeskModel, page: string, tools: readonly Tool[]): number => (model === 'small' ? KEY_PRICES['claude-haiku-5-5'].long.past - talkTokens(page + JSON.stringify(tools)) : Infinity);

/** `isNew`: whoever is asked next has read nothing of it. `room`: more tokens than this it must not be. */
export function withoutOld(turns: readonly Turn[], isNew = false, room = Infinity): readonly Turn[] {
  const later = turns.slice(1), count = later.reduce((sum, turn) => sum + picturesIn(turn), 0), isOverRoom = (all: readonly Turn[]): boolean => room < Infinity && all.reduce((sum, turn) => sum + tokensIn(turn), 0) > room;
  if (count <= (isNew ? LEFT_PICTURES : MOST_PICTURES) && later.reduce((sum, turn) => sum + lettersIn(turn), 0) <= (isNew ? MOST_LETTERS / 4 : MOST_LETTERS) && !isOverRoom(turns)) return turns;
  const left = thinned(turns, count, LEFT_PICTURES, WHOLE_STEPS);
  return isOverRoom(left) ? thinned(turns, count, 0, 1) : left;
}
/** So many pictures are left at least, and so many of the last steps keep their words. */
function thinned(turns: readonly Turn[], count: number, pictures: number, wholeSteps: number): readonly Turn[] {
  // Nobody has seen those of the newest turn yet.
  let over = count - Math.max(pictures, picturesIn(turns.at(-1)!));
  const steps = turns.flatMap((turn, n) => (turn.by === 'model' ? [n] : [])), whole = steps.at(-wholeSteps) ?? 0;
  const thin = (said: readonly Said[], n: number): readonly Said[] => said.map((one) => (one.is === 'picture' ? (over > 0 ? (over -= 1, GONE) : one) : n < whole ? { ...one, text: shortened(one.text, ' … # more letters were printed here.') } : one));
  return turns.map((turn, n) => {
    if (turn.by === 'model') { const lasting = turn.blocks.filter(isLasting); return { ...turn, blocks: n < whole ? lasting.map(shortBlock) : lasting }; }
    return n === 0 ? turn : { ...turn, replies: turn.replies.map((one) => ({ ...one, said: thin(one.said, n) })), said: thin(turn.said, n) };
  });
}
