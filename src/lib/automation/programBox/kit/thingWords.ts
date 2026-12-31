/** What the name of a thing tells of it: “the slim ring with a stone” is a ring. */
const HANGS = new Set(['ring', 'earring', 'necklace', 'pendant', 'bracelet', 'bangle', 'brooch', 'blouse', 'dress', 'skirt', 'jacket', 'coat', 'sweater', 'jumper', 'cardigan', 'hoodie', 'top', 'vest', 'scarf', 'trouser', 'jean', 'pant', 'short', 'sticker', 'poster', 'patch']);

/** Its main word without the plural; '' when it has no name. */
export function wordOf(name: string | undefined): string {
  const word = (name ?? '').toLowerCase().split(/[,(“"]|\s(?:with|without|of|on|in|from|and|for|by|at)\s/u)[0]!.trim().split(/\s+/u).at(-1)!.replace(/[^\p{L}-]/gu, '');
  return /[^s]s$/u.test(word) ? word.replace(/(?<=ss|x|ch|sh)es$|s$/u, '') : word;
}

/** Whether such a thing is shown hanging or lying, seen from the front, and not standing on its foot. */
export const hangs = (name: string | undefined): boolean => { const word = wordOf(name); return HANGS.has(word) || word.endsWith('shirt'); };
