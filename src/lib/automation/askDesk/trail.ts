/**
 * What was tried at the desk, one line for each try and why it did not hold, and the signs that whoever leads is going round in a
 * circle. Read off what the desk said already: nobody is asked for it, and an easy wish leaves no sign.
 */
import type { Doubt } from '@/lib/automation/askLook/look';

/** `again`: two looks found a fault at the same place, or the same wish undone. `same way`: this photo refused one command twice for one reason. `worse`: a mend was held against the state before, and that one stays. `gave up`: it wanted to end with nothing. */
export type Sign = 'again' | 'gave up' | 'same way' | 'worse';
export interface Tried { readonly way: string; readonly why: string }

const MOST_WAY = 420, MOST_WHY = 420, MOST_LINES = 8;
const short = (text: string, most: number): string => { const plain = text.replace(/\s+/gu, ' ').trim(); return plain.length <= most ? plain : `${plain.slice(0, most)} …`; };
/** A program without its remarks, and the reason of a stop without its places and numbers: the same one, whatever it was tried on. */
const wayOf = (program: string): string => short(program.replace(/^\s*\/\/.*$/gmu, ''), MOST_WAY), reasonOf = (words: string): string => (words.split('\n')[0] ?? '').replace(/^It stopped(?: in line \d+)?: /u, '').replace(/“[^”]*”|\[[^\]]*\]|[\d.,]+/gu, '#').slice(0, 90);
/** A slip of the pen, not a trouble with the photo: the next program nearly always has it right (counted over 27 saved runs). */
const SLIP = /^(?:It stopped(?: in line \d+)?: )?(?:(?:Reference|Syntax|Type)Error: |Error: (?:This is no |`keep` and `clear` take ))/u;
const isSame = (one: Doubt, other: Doubt): boolean => (one.isMissed === true && other.isMissed === true) || (one.place !== null && other.place !== null && one.place.box.left < other.place.box.right && other.place.box.left < one.place.box.right && one.place.box.top < other.place.box.bottom && other.place.box.top < one.place.box.bottom);

export class Trail {
  private readonly all: Tried[] = [];
  private readonly stops = new Map<string, number>();
  private before: readonly Doubt[] = [];
  private last = '';
  private seen: Sign | null = null;

  /** A program ran, or stopped with these words. */
  ran(program: string, words: string, isError: boolean): void {
    this.last = wayOf(program);
    if (!isError) return;
    const reason = reasonOf(words), count = (this.stops.get(reason) ?? 0) + 1;
    this.stops.set(reason, count);
    this.all.push({ way: this.last, why: `stopped: ${short(words.split('\n')[0] ?? '', MOST_WHY)}` });
    if (count > 1 && !SLIP.test(words)) this.seen ??= 'same way';
  }
  /** Handed in and sent back, for what was seen in it. */
  back(doubts: readonly Doubt[], isWorse: boolean): void {
    this.all.push({ way: this.last, why: `sent back${isWorse ? ', worse than the one before' : ''}: ${short(doubts.map(({ why }) => why).join(' | '), MOST_WHY)}` });
    if (isWorse) this.seen = 'worse';
    else if (this.before.some((was) => doubts.some((now) => isSame(was, now)))) this.seen = 'again';
    this.before = doubts;
  }
  /** It wanted to end the work with nothing in hand. */
  gaveUp(say: string): void { this.all.push({ way: this.last, why: `wanted to give up: ${short(say, MOST_WHY)}` }); this.seen = 'gave up'; }

  sign(): Sign | null { return this.seen; }
  /** Somebody helped: only what goes wrong from now on is a sign again. */
  helped(): void { this.seen = null; this.stops.clear(); this.before = []; }
  lines(): string { return this.all.slice(-MOST_LINES).map(({ way, why }, n) => `${(n + 1).toString()}. \`${way || 'nothing yet'}\` → ${why}`).join('\n'); }
}
