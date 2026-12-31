/**
 * A plan of a set (programBox/kit/setPlan.ts) carried out by the host: each photo alone through its own program, a few samples first,
 * then one question, then the rest side by side. What is made is kept under the print of photo and program, so that a plan that was
 * stopped goes on where it was, and makes and asks nothing twice. Nobody but code looks at what comes out, and the end says so.
 */
import { hashOf } from '@/lib/automation/askRoad/passes';
import { checkOf, needsCut, type CheckedRow, type SetRules } from '@/lib/automation/programBox/kit/photoSet';
import { photosIn, programFor, rulesFor, type SetPlan } from '@/lib/automation/programBox/kit/setPlan';
import type { Pixels } from '@/lib/automation/askChain/types';
import { countNoun } from '@/lib/shell/copyFormat';

import { eachPhoto, madeKey, type EachHands } from './eachPhoto';
import { factsOfResult, type TableHands } from './factsTable';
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
  /** For the rules of a `check` in the plan: a result as it was kept, and who finds the thing in it, null where nobody can. Without this every result is told as not checked. */
  readonly result?: { readonly keptAs: (kept: string) => Pixels | Promise<Pixels>; readonly find: TableHands['find'] | null };
  readonly onMade?: (row: PlanRow, done: number, of: number) => void;
}

/** What code says against a picture by the rules of its plan, '' for nothing. The thing is only looked for where a rule needs it, or where the edge alone does not show the ground that was asked for. */
async function heldTo(all: readonly SetRules[], name: string, picture: Pixels, find: TableHands['find'] | null): Promise<string> {
  const against = (row: CheckedRow): string[] => all.flatMap((rules) => { const { fail, unchecked = [] } = checkOf([row], rules); return [...fail.map(({ why }) => why), ...(unchecked.length ? [`not checked: ${unchecked.join(' and ')}, which code reads in a layered file alone`] : [])]; });
  const quick = all.some(needsCut) ? null : await factsOfResult(name, picture, null), hasGround = ({ colors, ground }: SetRules): boolean => { const own = { ...(ground === undefined ? {} : { ground }), ...(colors?.length ? { colors } : {}) }; return !Object.keys(own).length || checkOf([quick!], own).pass; };
  const wrong = against(quick && (!find || all.every(hasGround)) ? quick : await factsOfResult(name, picture, find));
  return [...new Set(wrong)].join('; ');
}

const NOT_CHECKED = 'not held against the rules of its check: the picture could not be measured here', ONLY_CHECKED = 'only checked, and nothing was made of it';
const NOT_ASKED = 'not made: you stopped after the samples', NOTHING = 'nothing came of it';
const sentence = (words: string): string => `${words.slice(0, 1).toUpperCase()}${words.slice(1)}`;

export async function runPlan(plan: SetPlan, hands: PlanHands): Promise<PlanEnd> {
  const names = photosIn(plan), programs = new Map(names.flatMap((name) => { const program = programFor(plan, name); return program ? [[name, program] as const] : []; })), rules = new Map(names.map((name) => [name, rulesFor(plan, name) as SetRules[]])), none = new Map<string, string>(), doubts = new Map<string, string>();
  // A rule that nobody can read is refused before anything is made.
  for (const all of new Set(plan.stages.flatMap((stage) => (stage.verb === 'check' ? [stage.rules as SetRules] : [])))) checkOf([], all);
  const toMake = names.filter((name) => programs.has(name)), onlyChecked = names.filter((name) => !programs.has(name));
  const { left, make, stands } = eachPhoto({ ...hands, tellsCuts: true }), inTurn = places(hands.atOnce), ofPlan = [...new Set(hands.samples)].filter((name) => programs.has(name)), /** Nobody is asked about nothing. */ samples = ofPlan.length ? ofPlan : toMake.slice(0, 1), rest = toMake.filter((name) => !samples.includes(name));
  let done = 0, isWhole = true;
  /** One picture that cannot be measured is told, and stops no other. */
  const against = async (name: string, picture: () => Pixels | Promise<Pixels>): Promise<string> => {
    const all = rules.get(name)!;
    if (!all.length) return '';
    if (!hands.result) return NOT_CHECKED;
    try { return await heldTo(all, name, await picture(), hands.result.find); } catch (error) { if (hands.signal.aborted) throw error; return NOT_CHECKED; }
  };
  const rowOf = (name: string): PlanRow => {
    const now = stands.get(name), why = now ? [now.doubt, doubts.get(name)].filter(Boolean).join('; ') : left.get(name) ?? none.get(name) ?? (isWhole ? NOTHING : NOT_ASKED);
    return { name, state: !now ? 'alone' : why ? 'check' : 'good', why: sentence(why), kept: now?.one.made.kept ?? null };
  };
  // What nothing is to be made of is held as it came.
  await Promise.all(onlyChecked.map((name) => inTurn(async () => { none.set(name, [ONLY_CHECKED, await against(name, () => hands.load(name))].filter(Boolean).join('; ')); hands.onMade?.(rowOf(name), done += 1, names.length); })));
  if (toMake.length) isWhole = await samplesFirst({
    samples, rest, yes: hands.yes, shown: () => samples.map(rowOf), ...(hands.agreed ? { agreed: hands.agreed } : {}),
    key: async () => hashOf('samples', JSON.stringify(plan), ...await Promise.all(samples.map(async (name) => madeKey(await hands.print(name, programs.get(name)!).catch(() => ''), programs.get(name)!)))),
    make: async (some) => {
      const told: Promise<void>[] = [], tell = async (name: string): Promise<void> => {
        const now = stands.get(name);
        if (now) doubts.set(name, await against(name, () => hands.result!.keptAs(now.one.made.kept)));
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
