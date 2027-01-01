/**
 * A question of the desk host as it may go to Claude: cut into the pieces that the one list knows (askDesk/deskSends.ts), held against it, and put together
 * again from what the door gave back. The host says only “words” and “a picture”; whose words they are is told here, from the job as the person started it.
 */
import { questionThatMayGo, type DeskAskedPart } from '@/lib/automation/askDesk/deskDoor';
import type { DeskSending } from '@/lib/automation/askDesk/deskSends';

import type { SentQuestion } from './hostWire';

export { LOOK_PAGES } from '../../desktop/scripts/pydesk/deskPages';

/** What the person handed over with the wish. */
export interface AskedFor extends Pick<DeskSending, 'places'> { readonly wish: string; readonly photos: readonly string[]; readonly lists: readonly { readonly name: string; readonly words: string }[] }
/** `words` names each picture on a line of its own, `[picture 1]`, as a question with a key does (askChain/inOrder.ts). */
export interface ReadyQuestion { readonly page: string; readonly words: string; readonly pictures: readonly Uint8Array[] }

/** Shorter words are found everywhere, and would cut a print into pieces too small to be looked at. */
const LEAST_CUT = 12, PROBE = 200;
interface Found { readonly from: number; readonly to: number; readonly part: DeskAskedPart }
const sameRun = (text: string, at: number, words: string): number => { let n = 0; while (n < words.length && at + n < text.length && text[at + n] === words[n]) n += 1; return n; };

/** The wish stands in some questions as in a line of JSON. */
const waysOf = (wish: string): readonly string[] => [...new Set([wish, JSON.stringify(wish).slice(1, -1)])];
/** The person's own words, and those of their lists, are not held to the rules for what a program prints. Each once: a print that says them again is a print. */
function piecesOf(text: string, { lists, wish }: AskedFor): readonly DeskAskedPart[] {
  const found: Found[] = [];
  for (const way of waysOf(wish)) { const from = way.length < LEAST_CUT ? -1 : text.indexOf(way); if (from >= 0) { found.push({ from, to: from + way.length, part: { is: 'words', text: way } }); break; } }
  for (const { name, words } of lists) {
    const from = words.length < LEAST_CUT ? -1 : text.indexOf(words.slice(0, PROBE));
    if (from >= 0) { const to = from + sameRun(text, from, words); found.push({ from, to, part: { is: 'list', name, text: text.slice(from, to) } }); }
  }
  const out: DeskAskedPart[] = [];
  let at = 0;
  for (const { from, part, to } of found.sort((a, b) => a.from - b.from)) { if (from < at) continue; if (from > at) out.push({ is: 'made', text: text.slice(at, from) }); out.push(part); at = to; }
  return at < text.length ? [...out, { is: 'made', text: text.slice(at) }] : out;
}
/** A picture behind “Given: cup.jpg (…” is that photo, small, and has to be as small as the desk draws one. */
function pictureOf(jpeg: Uint8Array, before: string | null, { photos }: AskedFor): DeskAskedPart {
  if (!before?.startsWith('Given: ')) return { is: 'view', jpeg };
  return { is: 'photo', name: photos.find((name) => before.startsWith(`Given: ${name} (`)) ?? '', jpeg };
}

/** `instructions`: the app's own pages. `refused`: the kinds of the pieces that may not go; then nothing goes. */
export function readyQuestion({ page, said }: SentQuestion, asked: AskedFor, instructions: readonly string[]): ReadyQuestion | { readonly refused: readonly string[] } {
  const cut = said.map((one, at): readonly DeskAskedPart[] => { const before = said[at - 1]; return typeof one === 'string' ? piecesOf(one, asked) : [pictureOf(one.jpeg, typeof before === 'string' ? before : null, asked)]; });
  const sending: DeskSending = { words: waysOf(asked.wish), photos: asked.photos.map((name) => ({ name, width: 0, height: 0 })), lists: asked.lists, instructions, places: asked.places };
  const sent = questionThatMayGo([{ is: 'instructions', text: page }, ...cut.flat()], sending);
  if ('refused' in sent) return sent;
  const [first, ...goes] = sent.goes, pictures: Uint8Array[] = [];
  let next = 0;
  const words = cut.map((parts) => goes.slice(next, next += parts.length).map((one) => ('jpeg' in one ? `[picture ${pictures.push(one.jpeg).toString()}]` : one.text.replaceAll(/^\[(?=picture \d)/gmu, '[ '))).join('')).join('\n');
  return { page: first && 'text' in first ? first.text : '', words, pictures };
}
