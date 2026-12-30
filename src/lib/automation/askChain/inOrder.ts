/**
 * A question of the desk in pieces: a picture stands where the words say `[picture 2]` on a line of its own, and each turn is a piece.
 * The provider remembers what it has read up to the end of a question, and finds it again in a longer one when that end was a picture:
 * between two pieces of words it does not (measured, 30 December 2026). A question that only grew at its end costs a tenth up to there.
 */
const PLACE = /^\[picture (\d{1,2})\]$/gmu, TURN = /(?<=\n)(?=## (?:You|The desk)\n)/u;

/** Words, and pictures by their number from 0. One that the words do not name stands in front. */
export function inOrder(words: string, count: number): readonly (string | number)[] {
  const all: (string | number)[] = [], put = new Set<number>(), say = (text: string): void => { if (text.trim()) all.push(text.trim()); };
  for (const turn of words.split(TURN)) {
    let from = 0;
    for (const found of turn.matchAll(PLACE)) {
      const n = Number(found[1]) - 1;
      if (n < 0 || n >= count || put.has(n)) continue;
      say(turn.slice(from, found.index)); all.push(n); put.add(n);
      from = found.index + found[0].length;
    }
    say(turn.slice(from));
  }
  return [...Array.from({ length: count }, (_, n) => n).filter((n) => !put.has(n)), ...all];
}
