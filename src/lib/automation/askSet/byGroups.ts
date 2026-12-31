/**
 * Any wish for many photos, group by group: code looks at every photo, one look over a sheet of all says which need the same work, and each such
 * group gets one line that runs over its photos while the other groups run beside it. Each result is held against its photo by code and looked at,
 * two pairs to a question, as soon as it is there; only what is sent back is mended, first in the line where it is the fault of many, else photo by photo.
 */
import type { Pixels } from '@/lib/automation/askChain/types';
import type { ForAll } from '@/lib/automation/askDesk/forAll';
import { amongOthers, heldAgainst, type Held } from '@/lib/automation/projectGist/against';
import { askEye, seenBy, type Seen } from '@/lib/automation/projectGist/eye';
import { gistOf } from '@/lib/automation/projectGist/facts';
import { askCloser, askGlance, glancesIn, ON_PAGE } from '@/lib/automation/projectGist/glance';
import { groupsOf, hardness, type GistGroup } from '@/lib/automation/projectGist/groups';
import { askLine, forPhoto, lineIn, ownOf, trialOf, type Own } from '@/lib/automation/projectGist/line';

import { coverAt } from './coverAt';
import { COVER_EDGE, type Cover } from './foundAhead';
import { places } from './sideBySide';
import type { SetAsk } from './types';

/** Photos read and measured at once: the finder does one after the other in any case. */
const READ_AT_ONCE = 3;
/** Fewer than this go the way of before: their sheet would tell no more than the photos. */
export const FEWEST_IN_GROUPS = 4;
/** A group of more than this is tried on two first, so that a wrong line costs two photos and not all. */
const TRIED_FIRST = 12;
/** So many of a group that come back, and at least half of it, have their fault in the line. */
const IN_THE_LINE = 3;
/** Who does what: the small model sorts and writes, and the large one looks at what came out (measured on planted and on real faults, glance.ts). */
const WHO = { sorts: 'small', writes: 'small', looks: 'large' } as const;

/** All that a run needs to go on after a stop without a question or a mask. */
interface Plan { readonly seen: Seen; readonly lines: readonly (string | null)[]; readonly trials: readonly Pick<GistGroup, 'middle' | 'hardest' | 'hard'>[]; readonly owns: Readonly<Record<string, Own>> }
export interface GroupKit {
  readonly words: string;
  /** Every photo that can be read, small, in its order. */
  readonly photos: readonly { readonly name: string; readonly small: Pixels }[];
  /** The guide for lines. */
  readonly page: string;
  readonly plan: { readonly get: () => Promise<string | null>; readonly put: (plan: string) => Promise<void> };
  /** Null where it cannot be read any more. */
  readonly load: (name: string) => Promise<Pixels | null>;
  readonly find: (photo: Pixels) => Promise<Uint8Array | null>;
  /** Null when nobody answers now. */
  readonly ask: (model: 'large' | 'small', ask: SetAsk) => Promise<string | null>;
  /** The box of each photo is known, in its order of work, and nobody has said yet what to do with it. */
  readonly ahead: (name: string, box: Own['box'], whole: Cover | null) => void;
  /** Runs its program over each of these, each photo by itself. `none` hears what a program could not do. */
  readonly make: (setOf: (name: string) => ForAll, names: readonly string[], none: (name: string, why: string) => void, onDone: (name: string) => void) => Promise<void>;
  /** What stands for this photo now, small, and what its own run says against it; null where there is nothing. */
  readonly result: (name: string) => Promise<{ readonly small: Pixels; readonly doubt: string } | null>;
  /** Photo and result as large as a question takes. */
  readonly pair: (name: string) => Promise<readonly [photo: Pixels, result: Pixels] | null>;
  /** What was said of the result that stands, '' for nothing; null when nobody has looked. */
  readonly judged: { readonly get: (name: string) => Promise<string | null>; readonly put: (name: string, why: string) => Promise<void> };
  readonly mend: (name: string, why: string, set: ForAll) => Promise<void>;
  /** The wish asks nothing of this photo. */
  readonly leave: (name: string) => void;
  readonly onLooked: () => void;
  readonly onPlanned: (tried: readonly string[]) => void;
}

/** A plan that was kept; null where there is none, or none that can be read any more: then the set is looked at anew, and only that is paid again. */
function planIn(kept: string | null, names: readonly string[]): Plan | null {
  try {
    const plan = JSON.parse(kept ?? 'null') as Plan | null, groups = plan?.seen.groups ?? [];
    return plan && groups.length && plan.lines.length === groups.length && plan.trials.length === groups.length && groups.every(({ photos }) => photos.every((name) => names.includes(name) && plan.owns[name])) ? plan : null;
  } catch { return null; }
}

/** What of a photo the wish changes, so that code holds only the rest against it. */
const howOf = ({ matters }: Seen): Parameters<typeof heldAgainst>[4] => ({ hasNewGround: matters.includes('ground'), isMoved: matters.includes('size') || matters.includes('writing'), keepsColor: !matters.includes('color') && !matters.includes('light'), keepsRest: !matters.some((one) => one !== 'color') });

export async function byGroups(kit: GroupKit): Promise<ForAll & { readonly tried: readonly string[] } | null> {
  const { ahead, ask, judged, page, photos, words } = kit, names = photos.map(({ name }) => name), smallOf = new Map(photos.map(({ name, small }) => [name, small])), covers = new Map<string, Cover>();
  const lineFor = async (group: Seen['groups'][number], { lines: _, owns, seen, trials }: Plan, n: number, before: Parameters<typeof askLine>[8] = null): Promise<string | null> => {
    const one = askLine(words, seen, group, trials[n]!, smallOf, smallOf, new Map(Object.entries(owns)), page, before);
    for (const more of ['', '\nOnly the program, in one ```js block, with `own` for all that is of one photo.']) { const text = await ask(WHO.writes, { ...one, words: one.words + more }), line = text === null ? null : lineIn(text); if (line !== null || text === null) return line; }
    return null;
  };
  /** Code looks at each photo, one look sorts them, and each group gets its line. Null when nothing came of it: then the set goes the way of before. */
  const planned = async (): Promise<Plan | null> => {
    const inTurn = places(READ_AT_ONCE), gists = (await Promise.all(names.map((name) => inTurn(async () => {
      const photo = await kit.load(name);
      if (!photo) return [];
      const found = await kit.find(photo), whole = found && { width: photo.width, height: photo.height, alpha: found }, by = Math.min(1, COVER_EDGE / Math.max(photo.width, photo.height)), size = { width: Math.round(photo.width * by), height: Math.round(photo.height * by) };
      if (whole) covers.set(name, { ...size, alpha: coverAt(whole, size) });
      const gist = gistOf(name, photo, whole && ((small) => coverAt(whole, small)));
      kit.onLooked();
      return [gist];
    })))).flat();
    if (gists.length < FEWEST_IN_GROUPS) return null;
    const grouped = groupsOf(gists), own = gists.map(({ name }) => name), byName = new Map(gists.map((one) => [one.name, one])), owns = Object.fromEntries(gists.map((one) => [one.name, ownOf(one)]));
    for (const name of grouped.groups.flatMap((group) => group.names)) if (byName.get(name)!.facts) ahead(name, owns[name]!.box, covers.get(name) ?? null);
    const one = askEye(words, own, grouped, smallOf);
    let seen: Seen | null = null;
    for (const more of ['', '\nThe JSON object alone, with every photo in one group.']) { const text = await ask(WHO.sorts, { ...one, words: one.words + more }); if (text === null) return null; seen = seenBy(text, own, grouped); if (seen) break; }
    if (!seen) return null;
    const plan: Plan = { seen, lines: [], owns, trials: seen.groups.map((group) => trialOf(group, grouped.groups, (name) => hardness(byName.get(name)!))) }, lines = await Promise.all(seen.groups.map((group, n) => (group.work ? lineFor(group, plan, n) : null)));
    if (lines.every((line) => line === null)) return null;
    await kit.plan.put(JSON.stringify({ ...plan, lines }));
    return { ...plan, lines };
  };
  const plan = planIn(await kit.plan.get(), names) ?? await planned();
  if (!plan) return null;
  const { lines, owns, seen, trials } = plan, how = howOf(seen), held = new Map<string, Held>(), setOf = (line: string, group: Seen['groups'][number]) => (name: string): ForAll => ({ program: forPhoto(line, owns[name]!), note: `${group.work}${seen.same ? ` Alike on all: ${seen.same}` : ''}` });
  kit.onPlanned([...new Set(trials.flatMap(({ hardest, middle }, n) => (lines[n] === null ? [] : [middle, hardest])))]);

  /** The line over these photos, and what is wrong with what came out: two pairs to a question, always the same two, so that nothing is asked twice after a stop. */
  const goThrough = async (line: string, group: Seen['groups'][number], some: readonly string[]): Promise<Map<string, string>> => {
    const wrong = new Map<string, string>(), ready = new Map<string, () => void>(), waits = new Map(some.map((name) => [name, new Promise<void>((resolve) => { ready.set(name, resolve); })]));
    const look = async (pair: readonly string[]): Promise<void> => {
      await Promise.all(pair.map((name) => waits.get(name)));
      const all = (await Promise.all(pair.map(async (name) => {
        const made = wrong.has(name) ? null : await kit.result(name), before = made && await judged.get(name);
        if (before) wrong.set(name, before);
        return made && before === null ? [{ name, ...made }] : [];
      }))).flat();
      if (!all.length) return;
      const notes = all.map(({ doubt, name, small }) => { const cover = covers.get(name), one = heldAgainst(name, smallOf.get(name)!, small, cover ? (size) => coverAt(cover, size) : null, how); held.set(name, one); return [...one.faults.map(({ why }) => why), doubt].filter(Boolean).join('; '); });
      const question = askGlance(words, all.map(({ name, small }) => [smallOf.get(name)!, small]), notes);
      let said = all.map((): ReturnType<typeof glancesIn>[number] => null);
      for (const more of ['', '\nThe JSON object alone, with an entry for every number.']) { const text = await ask(WHO.looks, { ...question, words: question.words + more }); if (text === null) break; const now = glancesIn(text, all.length); said = said.map((one, n) => one ?? now[n]!); if (said.every(Boolean)) break; }
      said = await Promise.all(said.map(async (one, n) => {
        const large = one?.is === 'look' ? await kit.pair(all[n]!.name) : null, text = large && await ask(WHO.looks, askCloser(words, ...large, one!.why));
        return (text ? glancesIn(text, 1)[0] : null) ?? one;
      }));
      for (const [n, one] of said.entries()) { if (!one) continue; const { name } = all[n]!, why = one.is === 'right' ? '' : one.why || notes[n]! || 'somebody has to look at it large'; if (why) wrong.set(name, why); await judged.put(name, why); }
    };
    await Promise.all([
      kit.make(setOf(line, group), some, (name, why) => { wrong.set(name, why); }, (name) => { ready.get(name)!(); }),
      ...Array.from({ length: Math.ceil(some.length / ON_PAGE) }, (_, n) => look(some.slice(n * ON_PAGE, (n + 1) * ON_PAGE))),
    ]);
    return wrong;
  };
  /** The line told once what is wrong with it; null when it has nothing better to say. */
  const told = async (line: string, group: Seen['groups'][number], n: number, wrong: ReadonlyMap<string, string>): Promise<string | null> => {
    const number = (name: string): string => `photo ${(group.photos.indexOf(name) + 1).toString()} of the sheet`, two = (await Promise.all([...wrong.keys()].slice(0, 2).map(async (name) => ({ name, made: await kit.result(name) })))).flatMap(({ made, name }) => (made ? [{ name, small: made.small }] : []));
    const again = await lineFor(group, plan, n, { line, faults: `${[...wrong].map(([name, why]) => `${number(name)}: ${why}`).join('; ')}.${two.length ? ` The last ${two.length === 1 ? 'picture is what it made' : 'pictures are what it made'} of ${two.map(({ name }) => number(name)).join(' and ')}.` : ''}`, results: two.map(({ small }) => small) });
    return again === line ? null : again;
  };
  const mended = new Set<string>(), mendAll = (all: ReadonlyMap<string, string>, set: (name: string) => ForAll): Promise<unknown> => Promise.all([...all].map(([name, why]) => { mended.add(name); return kit.mend(name, why, set(name)); }));
  await Promise.all(seen.groups.map(async (group, n) => {
    const line = lines[n]!;
    if (!group.work) { for (const name of group.photos) kit.leave(name); return; }
    if (line === null) { await mendAll(new Map(group.photos.map((name) => [name, 'its group has no program'])), () => ({ program: '', note: group.work })); return; }
    const { hardest, middle } = trials[n]!, first = group.photos.length > TRIED_FIRST ? [...new Set([middle, hardest])] : group.photos, wrong = await goThrough(line, group, first), rest = group.photos.filter((name) => !first.includes(name));
    let last = line;
    const again = async (few: number): Promise<void> => {
      if (wrong.size < few || wrong.size * 2 < first.length) return;
      const other = await told(last, group, n, wrong);
      if (other === null) return;
      last = other;
      const now = await goThrough(last, group, [...wrong.keys()]);
      wrong.clear();
      for (const [name, why] of now) wrong.set(name, why);
    };
    await again(rest.length ? first.length : IN_THE_LINE);
    if (rest.length) { const more = await goThrough(last, group, rest); for (const [name, why] of more) wrong.set(name, why); }
    await mendAll(wrong, setOf(last, group));
  }));
  // What only all of them together show.
  const late = new Map(amongOthers([...held.values()].filter(({ name }) => !mended.has(name))).flatMap(({ faults, name }) => { const more = faults.slice(held.get(name)!.faults.length); return more.length ? [[name, more.map(({ why }) => why).join('; ')] as const] : []; }));
  await mendAll(late, (name) => { const n = seen.groups.findIndex((group) => group.photos.includes(name)); return setOf(lines[n]!, seen.groups[n]!)(name); });
  return { program: seen.groups.map(({ name }, n) => `// ${name}\n${lines[n] ?? ''}`).join('\n\n'), note: seen.same, tried: [trials[0]!.middle, trials[0]!.hardest] };
}
