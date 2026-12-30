/** Where a line of words may end. Japanese and Chinese have no spaces: there it is between words, or, as layout programs do it, between letters. Thai has none either and stays whole: its words cannot be told apart well enough. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
/** No line begins with a closing sign, a small letter or a mark, nor ends with an opening one; and a number keeps what is counted. */
const NOT_FIRST = /^(?:[^\P{P}\p{Ps}\p{Pi}]|[ーぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ々ゝゞヽヾ％\p{M}])/u, NOT_LAST = /[\p{Ps}\p{Pi}\p{Sc}]$/u, KATAKANA = /[\p{Script=Katakana}ー]/u, ENDING = /^\p{Script=Hiragana}{1,3}$/u;
const LETTERS = /[\p{Script=Latin}\p{N}\p{M}'’.,-]+|\P{M}\p{M}*/gu;
const words = new Intl.Segmenter('ja', { granularity: 'word' });

/** The words in pieces that stay whole; put together they are the words again. A space belongs to the piece before it. */
export function piecesOf(text: string, isByLetter = false): string[] {
  return (text.match(/\S+\s*|^\s+/gu) ?? []).flatMap((word) => {
    if (!UNSPACED.test(word)) return [word];
    const out: string[] = [];
    for (const part of isByLetter ? word.match(LETTERS) ?? [] : [...words.segment(word)].map(({ segment }) => segment)) {
      const last = out.at(-1);
      if (last !== undefined && (/^\s/u.test(part) || NOT_FIRST.test(part) || NOT_LAST.test(last) || (!isByLetter && (ENDING.test(part) || (KATAKANA.test(last.slice(-1)) && KATAKANA.test(part[0]!)) || (/\p{N}$/u.test(last) && !/^\p{N}/u.test(part)))))) out[out.length - 1] = last + part; else out.push(part);
    }
    return out;
  });
}
export const isUnspaced = (text: string): boolean => UNSPACED.test(text);
/** Lines of such words begin on the right. */
export const isFromRight = (text: string): boolean => /^[^\p{L}]*[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(text);
