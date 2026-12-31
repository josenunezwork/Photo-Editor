/**
 * The way back to a better state. A later try takes the name of the one before, so when it is worse, the one that stands was gone from the
 * desk, though it still goes out at the end. Here it is laid back under a name of its own, and whoever leads hears so.
 */
import type { KeptFacts } from '@/lib/automation/programBox/keptNames';
import type { KeptPicture } from '@/lib/automation/programBox/keptShelf';
import type { CountedAs } from '@/lib/automation/programBox/seenUnit';
import type { ProgramBoxResult } from '@/lib/automation/programBox/programBox';

import type { Desk } from './desk';
import { toldDoubt } from './placeTold';
import type { Tried } from './tries';

type PictureResult = Extract<ProgramBoxResult, { kind: 'picture' }>;
const MOST_TOLD = 4, MOST_NAMED = 6, /** So many worse tries in a row, and it hears that it may end with what stands. Told so after the first one, the small model always ended there, and most second tries are as good or better. */ TRIES = 2;
const isSamePicture = (a: PictureResult, b: PictureResult): boolean => {
  if (a.width !== b.width || a.bytes.length !== b.bytes.length) return false;
  for (let at = 0; at < a.bytes.length; at += 1) if (a.bytes[at] !== b.bytes[at]) return false;
  return true;
};
const picturesOf = ({ outcome }: Tried): PictureResult[] => outcome.results.flatMap((one) => (one.kind === 'picture' ? [one] : []));
/** What was said against it, each in a line. */
const against = ({ looks, open, told }: Tried, counted: CountedAs): string[] => [
  ...told, ...looks.flatMap(({ doubts }) => (doubts ?? []).map((doubt) => `${toldDoubt(doubt, counted)} ${doubt.why}`.trim())), ...(open ? [open] : []),
];

export class WayBack {
  private readonly facts = new WeakMap<ProgramBoxResult, KeptFacts>();
  private readonly laid = new Map<KeptPicture, { readonly of: PictureResult; readonly name: string }>();
  constructor(private readonly desk: Desk) {}

  /** Where a picture lay, for when it is laid back. */
  remember(result: ProgramBoxResult, facts: KeptFacts): void { this.facts.set(result, facts); }
  /** The name under which a picture that was laid back had been handed in. */
  fileOf(kept: string): string | undefined { const one = this.desk.pictures.get(kept); return one && this.laid.get(one)?.of.name; }
  /** Whether these are what stands, as it was laid back. */
  isWhatStands(pictures: readonly unknown[], stands: Tried): boolean {
    const all = picturesOf(stands).map((one) => one.bytes);
    return pictures.length > 0 && pictures.every((one) => { const back = this.laid.get(one as KeptPicture); return back !== undefined && all.includes(back.of.bytes); });
  }

  /** Lays back what stands, without what the later one holds just the same; and says how to go on from there. */
  words(tried: readonly Tried[], stands: Tried, later: Tried, isCalledWorse: boolean): string {
    const n = tried.indexOf(stands) + 1, now = picturesOf(later), gone = picturesOf(stands).filter((one) => !now.some((other) => other.name === one.name && isSamePicture(one, other)));
    if (!gone.length) return '';
    const names = gone.map((one) => {
      const name = `handed${n.toString()}${gone.length > 1 ? `-${one.name.replace(/\.[^.]+$/u, '')}` : ''}`.slice(0, 60), held = this.desk.pictures.get(name);
      if (held && this.laid.get(held)?.of.bytes === one.bytes) return name;
      this.laid.set(this.desk.lay(name, { width: one.width, height: one.height, data: new Uint8ClampedArray(one.bytes.buffer as ArrayBuffer, one.bytes.byteOffset, one.bytes.byteLength) }, { facts: this.facts.get(one) ?? { left: 0, top: 0 }, ...(one.laid ? { laid: one.laid } : {}), isSeen: true }), { of: one, name });
      return name;
    });
    const listed = `${names.slice(0, MOST_NAMED).map((name) => `\`${name}\``).join(', ')}${names.length > MOST_NAMED ? ' …' : ''}`, first = `\`${names[0]!}\``, known = against(stands, this.desk.counted), them = names.length > 1 ? 'They lie' : 'It lies';
    return [
      `${isCalledWorse ? 'What you handed in before is the better one' : 'Less was found against what you handed in before'}, so that goes out if nothing better comes. ${them} here again as ${listed}.${known.length ? ` Against that there was:\n${known.slice(0, MOST_TOLD).map((one) => `- ${one}`).join('\n')}` : ' Nobody found a fault in it.'}`,
      isCalledWorse ? `Go on from \`await kept('${names[0]!}')\` and not from this state, and mend only what one sees there at 100 %, in another way than now.` : `Look which of the two is really better, ${first} or this one, and go on from that one: mend only what one sees there at 100 %.`,
      ...(tried.length - n >= TRIES ? [`If you know no better way, call finish with ${first}${names.length > 1 ? ' and the others' : ''} as it is: that ends the work.`] : []),
    ].join('\n');
  }
}
