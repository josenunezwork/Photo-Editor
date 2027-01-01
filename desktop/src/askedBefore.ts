import { isWorthKeeping } from './claudeAlone';

type Block = { readonly type: 'text'; readonly text: string } | { readonly type: 'image'; readonly source: { readonly data: string } };
const isSame = (one: Block, other: Block | undefined): boolean => (one.type === 'text' ? other?.type === 'text' && other.text === one.text : other?.type === 'image' && other.source.data === one.source.data);
/** More of them than a wish has beginnings. */
const MOST = 8;

/**
 * The later questions of a wish begin as its first one did, with the photos and the wish, and their own words follow at once. Claude finds again what it has
 * read only where a piece ends. So the piece ends here where the first question ended, and a mark says so. Not a letter is added, left out or moved.
 */
export class AskedBefore {
  private readonly beginnings: (readonly Block[])[] = [];
  laid<Piece extends Block>(page: string, question: readonly Piece[]): readonly object[] {
    if (!isWorthKeeping(page)) return question;
    for (const before of this.beginnings) {
      const end = before.length - 1, last = before[end], here = question[end];
      if (last?.type !== 'text' || here?.type !== 'text' || !before.slice(0, end).every((one, n) => isSame(one, question[n])) || !here.text.startsWith(last.text)) continue;
      const rest = here.text.slice(last.text.length), isMore = rest !== '' && /^\s/u.test(rest);
      // The very same question once more needs no mark: one stands at its end anyway.
      if (rest === '' ? question.length === before.length : !isMore) continue;
      return [...question.slice(0, end), { type: 'text', text: last.text, cache_control: { type: 'ephemeral' } }, ...(isMore ? [{ type: 'text', text: rest }] : []), ...question.slice(before.length)];
    }
    if (this.beginnings.length < MOST && !this.beginnings.some((one) => one.length === question.length && one.every((piece, n) => isSame(piece, question[n])))) this.beginnings.push(question);
    return question;
  }
}
