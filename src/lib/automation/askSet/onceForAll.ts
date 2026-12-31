/**
 * Any wish for many photos, worked out once: the desk writes one program from the two photos that are least alike, it runs on each by
 * itself with the photo tools, code measures what came out, and one look over sheets of pairs says which are not right. Only those go
 * to the desk, one by one. What is known is kept at every photo, so that a run that was stopped goes on where it was.
 */
import { NoAnswer, type ModelAsk, type Pixels } from '@/lib/automation/askChain/types';
import { FOR_ALL_PAGE, forAllTool, type ForAll, type OneMade } from '@/lib/automation/askDesk/forAll';
import { faultsIn } from '@/lib/automation/askDesk/handOver';
import { takeDesk, type DeskTask } from '@/lib/automation/askDesk/takeDesk';
import { hashOf, newMemory, runInPasses, type Memory } from '@/lib/automation/askRoad/passes';
import { ProgramBoxError, type Front, type ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';
import type { ProgramBoxTools } from '@/lib/automation/programBox/programBoxRun';
import { seenEdge } from '@/lib/automation/programBox/seenUnit';
import { isRecord } from '@/lib/guards';
import { countNoun } from '@/lib/shell/copyFormat';

import { byGroups, FEWEST_IN_GROUPS } from './byGroups';
import { foundAhead } from './foundAhead';
import { howEven } from './measure';
import { SetError, type SetEnd } from './runSet';
import { oldGroundIn } from './oldGround';
import { pairsSheet, photosSheet } from './sheets';
import { places } from './sideBySide';
import { PhotoGone, type RunOne, type SetEvent, type SetJob, type SetPorts, type SetRow } from './types';
import { oddOnesIn, unlikeOf } from './unlike';
import { NOBODY_LOOKED, whyNot } from './words';

/** Goes up when a program would come out otherwise for the same photo: then nothing that was kept counts. */
const MADE_BY = 3;
/** `SMALL`: the writer of a group's line reads places off these copies (byGroups.ts), so it is the edge that a photo is seen at. */
const SMALL = seenEdge(3), LARGE = 1000, ON_SHEET = 2, ON_GLANCE = 8, /** On the sheet for the writer; of more a spread of them. */ MOST_SHOWN = 64;
/** So many that come back are first done by a mended program, and only what is still wrong then goes to the desk one by one. */
const SEVERAL = 4;
/** What one piece of the work may take: the writing, the program mended for those that came back, and one photo that is still not right. */
export const ONCE_LIMITS = { write: { usd: 1, ms: 20 * 60_000, steps: 40 }, again: { usd: 0.5, ms: 10 * 60_000, steps: 20 }, mend: { usd: 0.3, ms: 8 * 60_000, steps: 18 }, /** One of a group, where the others are done: what is not better by then is named, for its later turns were dear and rarely helped. */ inGroup: { usd: 0.12, ms: 4 * 60_000, steps: 12 } } as const;
/**
 * One photo that came back goes to the small model first, which costs a twentieth: it has what the program made and the fault, in words, and the large
 * one looks at what it hands in and takes over where it is stuck. Before, the large one mended and the strongest took over, who reads the whole talk
 * anew: four photos were $3.88 of the $6.83 of a set of 20, thirteen questions to the strongest $2.24 of all.
 */
const MENDER = { model: 'small', stronger: 'large' } as const satisfies Pick<DeskTask, 'model' | 'stronger'>;

type DeskWork = Pick<DeskTask, 'agree' | 'clear' | 'cutOut' | 'eyes' | 'imagine' | 'model' | 'page' | 'ports' | 'stronger' | 'talk'>;
export interface OnceHands extends Pick<SetPorts, 'record'> {
  /** Tells the bytes of this photo apart from those of any other. */
  readonly print: (name: string) => Promise<string>;
  /** A whole photo, and what was kept of it. Both throw `PhotoGone` where it cannot be read. */
  readonly load: (name: string) => Promise<Pixels>;
  readonly kept: (kept: string) => Promise<Pixels>;
  readonly small: SetPorts['small'];
  readonly keep: (name: string, hash: string, picture: Pixels) => Promise<string>;
  /** The program of the set, kept as soon as it does both of its photos; `isDone` once it was handed over. */
  readonly program: { readonly get: (key: string) => Promise<(ForAll & { readonly isDone: boolean }) | null>; readonly put: (key: string, one: ForAll & { readonly isDone: boolean }) => Promise<void> };
  readonly work: DeskWork;
  /** The guide for lines (program/chainPage.ts). With it a set is worked out group by group (byGroups.ts); one that was begun the way of before goes on that way. */
  readonly lines?: string;
  /** The front that `lines` is written for; without a word it is 3. */
  readonly front?: Front;
  /** Runs a program over these files alone; `desk` where it runs at the desk; `front`: the one of the guide it was written from. */
  readonly run: (program: string, names: readonly string[], tools: ProgramBoxTools, desk: Parameters<DeskTask['run']>[2] | null, front?: Front) => Promise<ProgramBoxOutcome>;
  /** Photos worked on at once, and desks. */
  readonly atOnce: { readonly photos: number; readonly desks: number };
  readonly onTurn?: (line: string) => void;
}

const GLANCE_PAGE = `You are the last pair of eyes before a small shop puts its photos up. One program did the same work on every photo of a set. Each sheet shows pairs with their number: left the shop's photo, right the finished picture.
First read off the wish everything it names: what must go, what must change and into what, what must stay. Then go through ALL pairs one by one and hold the right picture against the left, for exactly these.
- What must go: find on the left all that belongs to it, also where it is clear, pale, thin or half hidden: whatever carries, holds, props or touches the thing from below, behind or the side, with its edges, its foot and what shines through it. Then look at the same places on the right. Any part of it that is still there sends the photo back, however small or clear, and so does a hole or a flat cut where it was.
- What must change: is all of it changed, up to its outline, and nothing beside it?
- A new ground shows through every opening too: go through each hole, handle, loop and gap between two parts, also a narrow one, and hold its color against the ground outside. Old ground in there, gray or white, sends the photo back.
- What must stay: is anything of the thing missing, bitten off, filled in or painted over? Is anything changed that the wish does not name? Does it look like the others of its set?
Send back what a strict owner would send back. What the photo itself shows and the wish does not name is no fault, and neither is a taste. A program may be unsure of some and say why: see for yourself whether it is so.
Answer with one JSON object alone, with one entry for EVERY pair: {"pairs": [{"n": 1, "was": "in at most 8 words what of the named is on the left, and where", "now": "in at most 8 words what is in that place on the right", "openings": "in at most 8 words each opening and gap, and the color seen through it on the right", "back": "in at most 15 words what is wrong and where, or empty when it is right"}]}`;

const oldGroundWords = ({ x, y }: { readonly x: number; readonly y: number }): string => `measured: a flat patch with the color of the OLD ground is still there, ${x.toString()} % from the left and ${y.toString()} % from the top of the right picture. Look there: a gap or an opening, or a part of the thing?`;
const madeBy = async (print: string, program: string): Promise<string> => hashOf(`once ${MADE_BY.toString()}`, print, program);
const inParts = <T>(all: readonly T[], most: number): T[][] => Array.from({ length: Math.ceil(all.length / most) }, (_, n) => all.slice(n * most, (n + 1) * most));
/** What is said of each pair, '' where it is right. A pair that is not spoken of is not in it: nobody has looked there. */
export function verdictsIn(text: string, count: number): Map<number, string> {
  const from = text.indexOf('{'), to = text.lastIndexOf('}');
  try {
    const said: unknown = JSON.parse(text.slice(Math.max(from, 0), to + 1));
    if (!isRecord(said) || !Array.isArray(said.pairs)) return new Map();
    return new Map(said.pairs.flatMap((one: unknown): [number, string][] => { const n = isRecord(one) ? Number(one.n) : NaN; return isRecord(one) && typeof one.back === 'string' && Number.isInteger(n) && n >= 1 && n <= count ? [[n, one.back.trim().slice(0, 160)]] : []; }));
  } catch { return new Map(); }
}

/** For a person, on a small tile: the first of it, in whole sentences. */
export const inShort = (doubts: readonly string[], most = 180): string => {
  const all = doubts.flatMap((one) => one.trim().split(/(?<=[.!?])\s+/u)).filter(Boolean), [first = ''] = all;
  let said = first.length > most ? `${first.slice(0, most).replace(/\s+\S*$/u, '')} …` : first;
  for (const one of all.slice(1)) { if (said.length + one.length + 1 > most) break; said = `${said} ${one}`; }
  return said;
};

type MadeOne = Extract<RunOne, { made: object }>;
/** What stands for one photo: its picture, and what its program or a script says against it. */
interface Stands { readonly one: MadeOne; readonly doubt: string; /** The program it was made by. */ readonly set: ForAll }

export async function onceForAll({ files, lists, words }: SetJob, hands: OnceHands, signal: AbortSignal, tell: (event: SetEvent) => void = () => undefined): Promise<SetEnd> {
  const goesOn = (): void => { if (signal.aborted) throw new SetError('cancelled', 'Stopped.'); };
  const { atOnce, record, work } = hands, listed = lists.join('\n'), left = new Map<string, string>(), stands = new Map<string, Stands>(), again = new Map<string, string>();
  let isSpent = false;
  const isOverPrice = (error: unknown): boolean => error instanceof SetError && error.code === 'limit' && (isSpent = true);
  const orGone = async <T>(work: () => Promise<T>): Promise<T | null> => { try { return await work(); } catch (error) { if (!(error instanceof PhotoGone)) throw error; left.set(error.photo, whyNot('unread')); stands.delete(error.photo); return null; } };

  /** One program, alone with one photo. */
  const runAlone = async (program: string, name: string, memory: Memory, short: Partial<Pick<Parameters<typeof runInPasses>[1], 'endsAtCut' | 'ports'>> = {}, front?: Front): Promise<{ readonly made: OneMade; readonly faults: readonly string[]; readonly isMac?: true }> => {
    goesOn();
    const own = await hands.load(name), photo = (one: string): Promise<Pixels | null> => Promise.resolve(one === name ? own : null);
    try {
      const outcome = await runInPasses(program, { ...work, ...short, wish: words, photo, memory, signal, run: (text, tools) => hands.run(text, [name], tools, null, front) }), { answer, printed, results } = outcome;
      goesOn();
      const pictures = results.flatMap((one) => (one.kind === 'picture' ? [one] : [])), [one] = pictures;
      if (answer?.did === 'refuse' || answer?.did === 'ask') return { made: { picture: null, why: answer.say || 'It refused this photo.', isProgram: true }, faults: [] };
      if (!one || pictures.length > 1) return { made: { picture: null, why: one ? 'It saved more than one picture: one photo gives one.' : `It saved no picture.${printed ? ` It printed: ${printed.slice(0, 600)}` : ''}`, isProgram: true }, faults: [] };
      const { faults } = await faultsIn({ ...outcome, results: [one] }, { wish: words, files: [name], photo, lists: listed, memory, compare: work.eyes ? (...all) => work.eyes!.compare(all, signal) : undefined }), never = faults.find((fault) => fault.never);
      if (never) return { made: { picture: null, why: never.why, isProgram: true }, faults: [] };
      const says = answer && isRecord(answer.value) ? answer.value : {};
      return {
        made: { picture: { width: one.width, height: one.height, data: new Uint8ClampedArray(one.bytes.buffer, one.bytes.byteOffset, one.bytes.byteLength) as Uint8ClampedArray<ArrayBuffer> }, isSure: typeof says.sure === 'boolean' ? says.sure : null, why: typeof says.why === 'string' ? says.why.slice(0, 300) : '', printed },
        faults: faults.map(({ why }) => why),
      };
    } catch (error) {
      if (signal.aborted || !(error instanceof ProgramBoxError) || error.code === 'cancelled') { goesOn(); throw error; }
      return { made: { picture: null, why: `It stopped${error.line ? ` in line ${error.line.toString()}` : ''}: ${error.detail || error.code}`, isProgram: true }, faults: [], ...(['crashed', 'reply', 'busy', 'unavailable'].includes(error.code) ? { isMac: true as const } : {}) };
    }
  };

  // Free, from small copies: which photos are alike, and which two its writer sees.
  let looked = 0;
  const inTurn = places(4), smalls = (await Promise.all(files.map((name) => inTurn(async () => { goesOn(); const small = await orGone(() => hands.small({ name }, SMALL)); if (hands.lines === undefined) tell({ kind: 'cut', done: looked += 1, of: files.length }); return small ? [{ name, small }] : []; })))).flat();
  if (!smalls.length) throw new SetError('none-fit', `None of ${countNoun(files.length, 'photo')} could be read.`);
  const smallOf = new Map(smalls.map(({ name, small }) => [name, small])), prints = new Map((await Promise.all(smalls.map(async ({ name }) => [name, await orGone(() => hands.print(name))] as const))).flatMap(([name, print]) => (print === null ? [] : [[name, print] as const])));
  const there = smalls.filter(({ name }) => prints.has(name)), { groups, two } = unlikeOf(there), number = new Map(there.map(({ name }, n) => [name, n + 1]));
  tell({ kind: 'sorted', fit: there.length, alone: left.size });
  goesOn();

  /** The desk writes one program from two photos, or mends the one it is given. What was begun before under this key goes on. */
  const write = async (key: string, two: readonly string[], limits: DeskTask['limits'], sheet: { readonly pixels: Pixels; readonly shows: string }, from: { readonly set: ForAll; readonly words: string } | null = null): Promise<ForAll> => {
    const begun = await hands.program.get(key), memories = new Map(two.map((name) => [name, newMemory()]));
    if (begun?.isDone) return begun;
    const given: ForAll | null = begun ?? from?.set ?? null, { beside, last } = forAllTool(two, async (program, name) => (await runAlone(program, name, memories.get(name)!)).made, sheet, (one) => { hands.program.put(key, { ...one, isDone: false }).catch(() => undefined); }, given);
    // The two are open all the while: every program reads them.
    const open = new Map<string, Promise<Pixels>>(), photo = (name: string): Promise<Pixels | null> => { if (!two.includes(name)) return Promise.resolve(null); const one = open.get(name) ?? hands.load(name); open.set(name, one); return one; };
    const handed = given && `${from?.words ?? ''}${begun ? 'This was begun before and broken off, and this program did both of your photos already.' : ''} Call \`forAll\` with \`mends: []\` first: that runs it as it is. Look, and only mend it.\n\`\`\`js\n${given.program}\n\`\`\`\nIts note: ${given.note}`;
    let one: ForAll | null = null;
    try {
      const end = await takeDesk({ ...work, wish: words, files: two, lists: listed, photo, memory: newMemory(), signal, limits, page: `${work.page}${FOR_ALL_PAGE}`, run: (program, tools, desk, front?: Front) => hands.run(program, two, tools, desk, front), onTurn: hands.onTurn, beside, ...(handed ? { handed } : {}) });
      one = last();
      if (!one) throw new SetError('no-program', end.outcome.answer?.say || 'It did not come to a program that does these photos. Nothing has changed. Say it in other words, then try again.');
    } catch (error) {
      one = last();
      // The writing was paid: what did both photos is used, whatever ended the talk.
      if (!one || signal.aborted || !(isOverPrice(error) || error instanceof NoAnswer)) { goesOn(); throw error; }
    }
    await hands.program.put(key, { ...one, isDone: true });
    return one;
  };
  const inHand = places(atOnce.photos);
  /** Each photo's program over it by itself. `none` hears what it could not do. */
  const make = async (setOf: (name: string) => ForAll, names: readonly string[], none: (name: string, why: string) => void, onDone: (name: string) => void, short: Parameters<typeof runAlone>[3] = {}, front?: Front): Promise<void> => {
    let busy = 0;
    await Promise.all(names.map((name) => inHand(async () => {
      goesOn();
      const set = setOf(name), key = await madeBy(prints.get(name)!, set.program), before = await record.get(key);
      if (before?.made) stands.set(name, { one: before, doubt: before.say, set });
      else await orGone(async () => {
        let run = await runAlone(set.program, name, newMemory(), short, front);
        if (run.isMac) run = await runAlone(set.program, name, newMemory(), short, front);
        const { faults, made } = run;
        if (run.isMac) { busy += 1; if (!stands.has(name)) left.set(name, whyNot('busy')); if (busy * 2 > names.length) throw new SetError('too-busy', 'This Mac is too busy right now. Start it again later: nothing is asked or made twice.'); return; }
        if (!made.picture) { none(name, made.why); return; }
        const say = [made.isSure === false ? made.why || 'its program is not sure of it' : '', ...faults].filter(Boolean).join('; '), one: MadeOne = { made: { name, facts: null, kept: await hands.keep(name, key.slice(0, 8), made.picture) }, say };
        stands.set(name, { one, doubt: say, set });
        await record.put(key, one);
      });
      onDone(name);
    })));
    goesOn();
  };

  /** Who has seen a result: what it says against it, '' for nothing. */
  const verdicts = new Map<string, string>();
  const glance = async (some: readonly string[], odd: ReadonlyMap<string, string>): Promise<void> => {
    const pairs = (await Promise.all(some.map(async (name) => ({ name, pair: await orGone(async () => [smallOf.get(name)!, await hands.small({ kept: stands.get(name)!.one.made.kept }, SMALL)] as const) })))).flatMap(({ name, pair }) => (pair ? [{ name, pair }] : []));
    if (!pairs.length) return;
    const unsure = pairs.flatMap(({ name, pair: [photo, result] }, n) => { const old = oldGroundIn(photo, result), why = [old ? oldGroundWords(old) : '', odd.get(name), stands.get(name)!.doubt].filter(Boolean).join('; '); return why ? [`${(n + 1).toString()}: ${why.slice(0, 400)}`] : []; });
    const ask: ModelAsk = { for: 'steer', model: 'large', page: GLANCE_PAGE, words: `The shop had asked: “${words}”\n${countNoun(Math.ceil(pairs.length / ON_SHEET), 'sheet')}, ${countNoun(pairs.length, 'pair')} in all, numbered through.${unsure.length ? `\nNot sure of itself, or odd by measure:\n${unsure.join('\n')}` : ''}`, pictures: inParts(pairs, ON_SHEET).map((all, n) => pairsSheet(all.map(({ pair }) => pair), n * ON_SHEET)) };
    let seen = new Map<number, string>();
    for (let tries = 0; tries < 2 && seen.size < pairs.length; tries += 1) try { goesOn(); const now = verdictsIn((await work.ports.ask(tries ? { ...ask, words: `${ask.words}\nThe JSON alone, no word before or after it, with an entry for each of the ${countNoun(pairs.length, 'pair')}.` } : ask, signal)).text, pairs.length); if (now.size > seen.size) seen = now; } catch (error) { goesOn(); if (isOverPrice(error)) break; if (!(error instanceof NoAnswer)) throw error; }
    for (const [n, why] of seen) verdicts.set(pairs[n - 1]!.name, why);
  };
  const oddNow = async (): Promise<Map<string, string>> => oddOnesIn((await Promise.all([...stands].map(async ([name, { one }]) => { const small = await orGone(() => hands.small({ kept: one.made.kept }, SMALL)); return small ? [{ name, own: smallOf.get(name)!, small }] : []; }))).flat());
  /** `last`: the program that did this photo, or was to do it. */
  const mend = async (name: string, why: string, last: ForAll, limits: DeskTask['limits'] = ONCE_LIMITS.mend): Promise<void> => {
    goesOn();
    tell({ kind: 'again', name, why });
    const own = stands.get(name)?.set ?? last, key = await madeBy(prints.get(name)!, `${own.program}\n${why}`), before = await record.get(key);
    if (before?.made) { stands.set(name, { one: before, doubt: before.say, set: own }); verdicts.set(name, before.say); return; }
    if (isSpent) return;
    await orGone(async () => {
      const given = await hands.load(name), first = stands.get(name), was = first ? await hands.kept(first.one.made.kept) : null;
      const end = await takeDesk({
        ...work, ...MENDER, wish: words, files: [name], lists: listed, photo: (one) => Promise.resolve(one === name ? given : null), memory: newMemory(), signal, limits, run: (program, tools, desk, front?: Front) => hands.run(program, [name], tools, desk, front), onTurn: hands.onTurn && ((line) => { hands.onTurn!(`${name} ${line}`); }),
        ...(was ? { beside: { lies: [{ name: 'result', pixels: was }] } } : {}),
        handed: `This photo is one of a set of ${files.length.toString()}, and one program did them all. ${was ? `What it made of this one lies here as \`result\`. Whoever looked over the set sent it back: ${why}. Look there first, enlarged; mend that alone, in few steps, and keep all that is right.` : `It made nothing of this one: ${why}`} It must look like the others of its set: the same colors, ground, shadow, margins and size as the program gives them. You have this one alone on purpose, and somebody else holds it beside the others: \`open\` names only a place in this picture that the owner should look at, in one short plain sentence, and is empty when there is none. A \`run\` here may use its parts, with \`keep\` for \`savePicture\` and without \`answer\`.\nIts note: ${own.note}\n\`\`\`js\n${own.program}\n\`\`\``,
      }).catch((error: unknown) => { goesOn(); if (isOverPrice(error) || error instanceof NoAnswer) return null; throw error; }), one = end?.outcome.results.find((made) => made.kind === 'picture');
      if (!end || one?.kind !== 'picture') return;
      const doubts = [...end.looks.flatMap(({ doubts: all }) => (all === null ? [NOBODY_LOOKED] : all.map(({ why: seen }) => seen))), ...end.doubts], say = inShort(doubts), kept: MadeOne = { made: { name, facts: null, kept: await hands.keep(name, key.slice(0, 8), { width: one.width, height: one.height, data: new Uint8ClampedArray(one.bytes.buffer, one.bytes.byteOffset, one.bytes.byteLength) as Uint8ClampedArray<ArrayBuffer> }) }, say };
      stands.set(name, { one: kept, doubt: say, set: own });
      verdicts.set(name, say);
      await record.put(key, kept);
    });
  };
  const desks = places(atOnce.desks), names = there.map(({ name }) => name);
  let done = 0;
  const onMade = (name: string): void => { if (counted.has(name)) return; counted.add(name); tell({ kind: 'made', name, done: done += 1, of: names.length }); }, counted = new Set<string>();

  /** Group by group, each with a line of its own (byGroups.ts). Null when nothing came of it. */
  const inGroups = async (page: string): Promise<{ readonly program: string; readonly three: readonly string[] } | null> => {
    const key = await hashOf(`groups ${MADE_BY.toString()}`, words, listed, ...[...prints.values()].sort()), ahead = foundAhead(work.ports.cutout, async () => await work.ports.isSharp?.() === true), seenKey = async (name: string): Promise<string> => hashOf('seen', prints.get(name)!, stands.get(name)!.set.program), load = (name: string): Promise<Pixels | null> => orGone(() => hands.load(name));
    let looked = 0;
    const end = await byGroups({
      words, photos: there, page, load,
      plan: { get: async () => { const one = await hands.program.get(key); return one?.isDone ? one.program : null; }, put: (plan) => hands.program.put(key, { program: plan, note: 'groups', isDone: true }) },
      find: async (photo) => { goesOn(); try { const cover = await work.ports.cutout(photo, signal) as Uint8Array | undefined; return cover?.length === photo.width * photo.height ? cover : null; } catch (error) { goesOn(); if (error instanceof NoAnswer) return null; throw error; } },
      ask: async (model, { page: how, pictures, words: said }) => { try { goesOn(); return isSpent ? null : (await work.ports.ask({ for: 'steer', model, page: how, words: said, pictures }, signal)).text; } catch (error) { goesOn(); if (isOverPrice(error) || error instanceof NoAnswer) return null; throw error; } },
      ahead: (name, box, whole) => { ahead.begin(name, () => load(name), box, whole, signal); },
      make: (setOf, some, none, onDone) => make(setOf, some, none, (name) => { ahead.end(name); onMade(name); onDone(name); }, { endsAtCut: true, ports: { ...work.ports, cutout: ahead.cutout } }, hands.front),
      result: async (name) => { const one = stands.get(name), small = one && await orGone(() => hands.small({ kept: one.one.made.kept }, SMALL)); return small ? { small, doubt: one.doubt } : null; },
      pair: async (name) => { const one = stands.get(name); return one ? await orGone(async () => [await hands.small({ name }, LARGE), await hands.small({ kept: one.one.made.kept }, LARGE)] as const) : null; },
      judged: {
        get: async (name) => { const one = await record.get(await seenKey(name)); if (!one?.made) return null; verdicts.set(name, one.say); return one.say; },
        put: async (name, why) => { verdicts.set(name, why); await record.put(await seenKey(name), { ...stands.get(name)!.one, say: why }); },
      },
      mend: (name, why, set) => { ahead.end(name); again.set(name, why); return desks(() => mend(name, why, set, ONCE_LIMITS.inGroup)); },
      leave: (name) => { ahead.end(name); left.set(name, whyNot('unasked')); onMade(name); },
      onLooked: () => { tell({ kind: 'cut', done: looked += 1, of: names.length }); }, onPlanned: (tried) => { tell({ kind: 'wrote', three: tried }); },
    });
    return end && { program: end.program, three: end.tried };
  };
  /** One program for all of them, written at the desk from the two that are least alike, and mended once for those that come back. */
  const asOneSet = async (asOne: string): Promise<{ readonly program: string; readonly three: readonly string[] }> => {
    const by = Math.max(1, there.length / MOST_SHOWN), shown = Array.from({ length: Math.min(there.length, MOST_SHOWN) }, (_, n) => Math.floor(n * by)), numbersOf = (all: readonly string[]): string => all.map((name) => number.get(name)!.toString()).join(', ');
    const set = await write(asOne, two, ONCE_LIMITS.write, {
      pixels: photosSheet(shown.map((n) => there[n]!.small), shown.map((n) => n + 1)),
      shows: `The sheet shows ${shown.length < there.length ? `${shown.length.toString()} of ` : ''}${countNoun(there.length, 'photo')}, each with its number. Yours are ${two.map((name) => `${number.get(name)!.toString()} (${name})`).join(' and ')}.${groups.length > 1 ? ` By their looks they fall into ${groups.length.toString()} groups: ${groups.map(numbersOf).join(' | ')}.` : ' They are all much alike.'}`,
    });
    tell({ kind: 'wrote', three: two });
    await make(() => set, names, (name, why) => { again.set(name, why); }, onMade);

    // Photos that are alike stand on one sheet: there one that is not like the others shows.
    const odd = await oddNow();
    await Promise.all(inParts(groups.flat().filter((name) => stands.has(name)), ON_GLANCE).map((some) => glance(some, odd)));
    for (const [name, why] of verdicts) if (why) again.set(name, why);

    // Many that come back have few causes: the program is mended once for them, and it need not do the others any more.
    if (again.size >= SEVERAL && !isSpent) {
      const back = there.filter(({ name }) => again.has(name)), names = back.map(({ name }) => name), { two: pair } = unlikeOf(back), said = back.map(({ name }) => `${number.get(name)!.toString()}: ${again.get(name)!}`), before = new Map(stands);
      for (const name of names) tell({ kind: 'again', name, why: again.get(name)! });
      const mended = await write(await hashOf('once again', set.program, ...back.flatMap(({ name }) => [prints.get(name)!, again.get(name)!])), pair, ONCE_LIMITS.again, {
        pixels: photosSheet(back.slice(0, MOST_SHOWN).map(({ small }) => small), names.map((name) => number.get(name)!)),
        shows: `The sheet shows the photos of the set that came back, each with its number. Yours are ${pair.map((name) => `${number.get(name)!.toString()} (${name})`).join(' and ')}.`,
      }, { set, words: `This program did all ${there.length.toString()} photos of the set. Whoever looked over the results sent these back:\n${said.join('\n')}\nMend the program for these alone: it runs only over them now, and the others stay as they are. The colors, ground, shadow, margins and size at its top stay as they are.\n` })
        .catch((error: unknown) => { goesOn(); if (isOverPrice(error) || error instanceof NoAnswer || (error instanceof SetError && error.code === 'no-program')) return null; throw error; });
      if (mended && mended.program !== set.program) {
        await make(() => mended, names, () => undefined, () => undefined);
        const anew = names.filter((name) => stands.get(name) !== before.get(name)), odd = await oddNow();
        for (const name of anew) verdicts.delete(name);
        await Promise.all(inParts(anew, ON_GLANCE).map((some) => glance(some, odd)));
        for (const name of anew) { const why = verdicts.get(name); if (why) again.set(name, why); else again.delete(name); }
      }
    }

    await Promise.all([...again].map(([name, why]) => desks(() => mend(name, why, set))));
    return { program: set.program, three: two };
  };
  const asOne = await hashOf(`once ${MADE_BY.toString()}`, words, listed, ...[...prints.values()].sort()), { program, three } = (hands.lines !== undefined && names.length >= FEWEST_IN_GROUPS && !await hands.program.get(asOne) ? await inGroups(hands.lines) : null) ?? await asOneSet(asOne);
  goesOn();

  const oddAtEnd = await oddNow(), rows = files.map((name): SetRow => {
    const now = stands.get(name), row = { name, before: null, after: null, own: null };
    if (!now) return { ...row, state: 'alone', why: left.get(name) ?? again.get(name) ?? whyNot('look'), kept: null };
    const said = verdicts.has(name) ? verdicts.get(name)! || (oddAtEnd.get(name) ?? '') : NOBODY_LOOKED, why = `${said.slice(0, 1).toUpperCase()}${said.slice(1)}`;
    return { ...row, state: why ? 'check' : 'good', why, kept: now.one.made.kept };
  });
  const none = howEven([]), count = (state: SetRow['state']): number => rows.filter((one) => one.state === state).length, good = count('good'), check = count('check'), alone = count('alone');
  return { program, three, rows, before: none, after: none, say: [`${good.toString()} of ${countNoun(rows.length, 'photo')} ${good === 1 ? 'is' : 'are'} done.`, check ? `Please look at ${countNoun(check, 'photo')}.` : '', alone ? `${countNoun(alone, 'photo')} ${alone === 1 ? 'was' : 'were'} left as ${alone === 1 ? 'it was' : 'they were'}.` : '', isSpent ? 'The most this set may cost was reached, so not all of it was looked at or mended.' : ''].filter(Boolean).join(' ') };
}
