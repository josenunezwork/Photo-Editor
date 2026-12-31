/**
 * A plan of a set (programBox/kit/setPlan.ts) carried out by the host: each photo alone through its own program, a few samples first,
 * then one question, then the rest side by side. What is made is kept under the print of photo and program, so that a plan that was
 * stopped goes on where it was, and makes and asks nothing twice. Nobody but code looks at what comes out, and the end says so.
 */
import { hashOf } from '@/lib/automation/askRoad/passes';
import { photosIn, programFor, type SetPlan } from '@/lib/automation/programBox/kit/setPlan';
import { countNoun } from '@/lib/shell/copyFormat';

import { eachPhoto, madeKey, type EachHands } from './eachPhoto';
import { places } from './sideBySide';
import type { RowState } from './types';

/** `alone`: nothing was made of it, and the photo is as it was. `why` is for the person, and empty when it is good. */
export interface PlanRow { readonly name: string; readonly state: RowState; readonly why: string; readonly kept: string | null }
export interface PlanEnd { readonly rows: readonly PlanRow[]; /** False when the person said no after the samples: the other photos are as they were. */ readonly isWhole: boolean; readonly say: string }

/** A few first, then one question, then the rest. `make` keeps its own record, so that what it has made it does not make again. */
export interface SamplesFirst<Shown> {
  readonly samples: readonly string[];
  readonly rest: readonly string[];
  readonly make: (names: readonly string[]) => Promise<void>;
  /** The samples as the person is shown them. */
  readonly shown: () => readonly Shown[] | Promise<readonly Shown[]>;
  /** Asked once, when the samples are there. */
  readonly yes: (samples: readonly Shown[]) => Promise<boolean>;
  /** A yes to these very samples of this very plan, kept: what goes on after a stop does not ask again. A no is never kept. */
  readonly agreed?: { readonly get: (key: string) => Promise<boolean>; readonly put: (key: string) => Promise<void> };
  /** Tells these samples of this plan apart from any other. */
  readonly key: () => Promise<string>;
}
/** False when the person said no: then nothing of the rest was made. */
export async function samplesFirst<Shown>({ agreed, key, make, rest, samples, shown, yes }: SamplesFirst<Shown>): Promise<boolean> {
  await make(samples);
  if (!rest.length) return true;
  const own = agreed && await key();
  if (!(own !== undefined && await agreed!.get(own)) && !await yes(await shown())) return false;
  if (own !== undefined) await agreed!.put(own);
  await make(rest);
  return true;
}

export interface PlanHands extends Omit<EachHands, 'left' | 'stands'>, Pick<SamplesFirst<PlanRow>, 'agreed' | 'yes'> {
  /** The photos that show most of what can go wrong (`samplesOf`, factsTable.ts): made before anybody is asked. */
  readonly samples: readonly string[];
  /** What code says against a result held against its photo, '' for nothing. */
  readonly held?: (name: string, kept: string) => Promise<string>;
  readonly onMade?: (row: PlanRow, done: number, of: number) => void;
}

const NOT_ASKED = 'not made: you stopped after the samples', NOTHING = 'nothing came of it';
const sentence = (words: string): string => `${words.slice(0, 1).toUpperCase()}${words.slice(1)}`;

export async function runPlan(plan: SetPlan, hands: PlanHands): Promise<PlanEnd> {
  const names = photosIn(plan), programs = new Map(names.map((name) => [name, programFor(plan, name)])), none = new Map<string, string>(), doubts = new Map<string, string>();
  const { left, make, stands } = eachPhoto(hands), inTurn = places(hands.atOnce), ofPlan = [...new Set(hands.samples)].filter((name) => programs.has(name)), /** Nobody is asked about nothing. */ samples = ofPlan.length ? ofPlan : names.slice(0, 1), rest = names.filter((name) => !samples.includes(name));
  let done = 0, isWhole = true;
  const rowOf = (name: string): PlanRow => {
    const now = stands.get(name), why = now ? [now.doubt, doubts.get(name)].filter(Boolean).join('; ') : left.get(name) ?? none.get(name) ?? (isWhole ? NOTHING : NOT_ASKED);
    return { name, state: !now ? 'alone' : why ? 'check' : 'good', why: sentence(why), kept: now?.one.made.kept ?? null };
  };
  isWhole = await samplesFirst({
    samples, rest, yes: hands.yes, shown: () => samples.map(rowOf), ...(hands.agreed ? { agreed: hands.agreed } : {}),
    key: async () => hashOf('samples', JSON.stringify(plan), ...await Promise.all(samples.map(async (name) => madeKey(await hands.print(name, programs.get(name)!).catch(() => ''), programs.get(name)!)))),
    make: async (some) => {
      const told: Promise<void>[] = [], tell = async (name: string): Promise<void> => {
        const now = stands.get(name);
        if (now && hands.held) doubts.set(name, await hands.held(name, now.one.made.kept));
        hands.onMade?.(rowOf(name), done += 1, names.length);
      };
      await make((name) => ({ program: programs.get(name)!, note: '' }), some, (name, why) => { none.set(name, why); }, (name) => { const one = inTurn(() => tell(name)); one.catch(() => undefined); told.push(one); });
      await Promise.all(told);
    },
  });
  const rows = names.map(rowOf), count = (state: RowState): number => rows.filter((one) => one.state === state).length, good = count('good'), check = count('check'), alone = count('alone');
  return {
    rows, isWhole,
    say: [
      `${good.toString()} of ${countNoun(rows.length, 'photo')} ${good === 1 ? 'is' : 'are'} done.`, check ? `Please look at ${countNoun(check, 'photo')}.` : '',
      alone ? `${countNoun(alone, 'photo')} ${alone === 1 ? 'was' : 'were'} left as ${alone === 1 ? 'it was' : 'they were'}${isWhole ? '' : ', as you stopped after the samples'}.` : '',
      'Code alone checked them: nobody has looked at them.',
    ].filter(Boolean).join(' '),
  };
}
