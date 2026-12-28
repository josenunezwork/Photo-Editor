/** Plain reply when a message has no readable words (only a smiley, punctuation, or keyboard mash). */
export const ASK_UNREADABLE_REPLY = 'I didn’t understand that. Describe a change, or open Ideas.';

const FORWARD_ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'] as const;
const REVERSE_ROWS = ['poiuytrewq', 'lkjhgfdsa', 'mnbvcxz'] as const;
const SHORT_REVERSE_MASH = new Set(['dsa', 'ewq', 'cxz']);
const END_ROW_MASH = /(?:wr|qw|df|fg|hj|jk|kl|zx|xc|cv|vb|bn|nm|sd|sf|fd)$/u;

function isTransposedRowMash(word: string): boolean {
  if (word.length < 4) return false;
  for (const row of FORWARD_ROWS) {
    let min = row.length;
    let max = -1;
    let allInRow = true;
    for (const ch of word) {
      const idx = row.indexOf(ch);
      if (idx < 0) { allInRow = false; break; }
      if (idx < min) min = idx;
      if (idx > max) max = idx;
    }
    if (allInRow && max - min < 5 && (/[^aeiouy]{3}/u.test(word) || END_ROW_MASH.test(word))) return true;
  }
  return false;
}

function isGibberishWord(word: string): boolean {
  if (word.length < 3) return false;
  if (FORWARD_ROWS.some(row => row.includes(word))) return true;
  if (word.length >= 4 && REVERSE_ROWS.some(row => row.includes(word))) return true;
  if (SHORT_REVERSE_MASH.has(word)) return true;
  if (isTransposedRowMash(word)) return true;
  if (/^(.)\1{3,}$/u.test(word)) return true;
  return word.length >= 5 && !/[aeiouy]/u.test(word) && word !== 'https';
}

function isGibberishToken(token: string): boolean {
  if (/^[a-z]+$/u.test(token)) return isGibberishWord(token);
  const alphaDigits = /^([a-z]{4,})\d+$/u.exec(token);
  return alphaDigits !== null && isGibberishWord(alphaDigits[1]!);
}

/**
 * True when a non-empty message holds no readable edit words at all: only symbols/emoji ("😊", "???")
 * or Latin keyboard-mash/consonant-smash tokens ("asdf qwer", "asd qwe", "asfd qewr", "asdf123",
 * "asdf 😊"). Emoji and punctuation around words are stripped first; non-Latin scripts, standalone
 * numbers, and short technical acronyms ("ntsc", "xmps", "srgb", "cmyk") are never flagged.
 */
export function isUnreadableAskWords(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  const tokens = trimmed.match(/[\p{L}\p{N}]+/gu);
  if (!tokens || tokens.length === 0) return true;
  if (tokens.some(token => !/^[a-z0-9]+$/iu.test(token))) return false;
  return tokens.every(token => isGibberishToken(token.toLowerCase()));
}
