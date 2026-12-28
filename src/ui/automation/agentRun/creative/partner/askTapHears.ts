type Hears = (words: string) => boolean;
let current: Hears | null = null;

/** While a tap is asked for, a number or "skip" said in the box answers it, for whoever does not point: by keyboard, and an AI program. */
export function answerTapByWords(hears: Hears): () => void {
  current = hears;
  return () => { if (current === hears) current = null; };
}
export const tapHears: Hears = words => current?.(words) ?? false;
