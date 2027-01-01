/**
 * One wish done by two programs that are written side by side and know nothing of each other. Then a look at both results, asked in both orders, says which is
 * the better one: that one is handed over, and the other is kept beside it for a person to see. What the look is shown is made by desktop/python/two_results.py.
 */
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { totalmem } from 'node:os';
import { basename, extname, join } from 'node:path';

import { durationText } from '@/lib/shell/timeFormat';

import { callDigest, pictureDigest } from './deskStore';
import type { DeskAnswer, DeskPicture, DeskTools } from './deskToolsPort';
import { isRecord } from './frames';
import { goInOneGo, type GoRecord, type OneGoAsk, type OneGoEnd } from './oneGo';
import { openPyDesk } from './pyDesk';
import type { Said } from './resultEye';

export interface TwoTriesAsk extends OneGoAsk { /** Without a word, only where this Mac has the memory for two programs at once; else one after the other. */ readonly isSideBySide?: boolean; /** A clock, for tests. */ readonly now?: () => number }
export interface OneTry { /** Of this try alone, with all that `goInOneGo` leaves in it. */ readonly folder: string; readonly end: OneGoEnd; readonly record: Readonly<GoRecord> }
export interface TwoTries extends OneTry {
  /** The try that was not kept; null where it made nothing. */
  readonly other: { readonly folder: string; readonly files: readonly string[] } | null;
  /** For the person: which was kept and why, and how much longer two took than one. */
  readonly said: readonly string[];
  /** `more`: over what one try alone took, the middle of both. `choice`: laying both side by side and looking at them. */
  readonly ms: { readonly all: number; readonly more: number; readonly choice: number };
}
type Which = 0 | 1;
/** One look at both. `faults`: how heavy those are that it counted in each. */
interface Look { readonly better: Which; readonly faults: readonly [number, number]; readonly why: string }

const NAMES = ['first', 'second'] as const, MEMORY_FOR_TWO = 32 * 2 ** 30, MOST_TEXT = 3000, WEIGHTS: Readonly<Record<string, number>> = { small: 1, wrong: 3 };
const PAGE = `Two programs, each on its own, made a result for the same wish from the same given photos. You made neither. You say which of the two the owner of a small shop should get, who is strict and wants to use it today.

Take the wish apart into its parts: every thing, number, color, place, size, shape, format and manner that it names. Grade each part for both results:
"right": done as asked, and it looks like a real photograph or a clean print made of real photographs.
"small": a fault that one sees only when searching.
"wrong": the owner would see it at a normal look and send it back, or the part is missing.
One "wrong" makes a result useless, two "small" do as well; with one "small" it can still be used.

These are faults: a thing cut off, bitten, frayed, or with a rim or rests of its old ground. A patch, a smear, a ghost or a broken line where something was taken away. Color left behind, spilled or flat. A shadow that is a hard bar, lies loose from its thing, or is missing beside others that have one. Boxes, seams or several grounds where one was meant. Words that are wrong, cut, hard to read, or badly broken over their lines. Things or words too near the edge, uneven sizes, gaps or heights in a row. Another form than asked: one file where several were wanted, a flat picture where layers were wanted.
These are none: what the given photo shows already. Taste, such as the type chosen or a richer layout, where both do what was asked. What follows from the wish: where a cast is taken away, the ground gets another color too.

You see both results whole, then places enlarged: the same place of the same thing in the given photo, in result 1 and in result 2. Code chose the places where the two differ most, not where one is wrong. The given photo tells what should be there. Look at every place, then at the whole again.

Answer with one JSON object and nothing else:
{"parts": [{"part": "a few words", "one": "what is seen in result 1, a few words", "grade_one": "right"|"small"|"wrong", "two": "what is seen in result 2", "grade_two": "right"|"small"|"wrong"}], "why": "what decides, one sentence", "better": 1|2, "by": "much"|"little"}
"better" is 1 or 2, also where they are close.`;

/** Both tries and the look after them want the same cut-outs, often at the same moment: each is made once. */
function madeOnce(tools: DeskTools): DeskTools {
  const made = new Map<string, Promise<DeskAnswer>>();
  const once = <Asked extends object>(tool: string, make: (photo: DeskPicture, asked: Asked, signal: AbortSignal) => Promise<DeskAnswer>) => async (photo: DeskPicture, asked: Asked, signal: AbortSignal): Promise<DeskAnswer> => {
    const { data, height, width } = photo, print = callDigest({ tools: tools.name, tool, args: asked, pictures: [pictureDigest(width, height, new Uint8Array(data.buffer, data.byteOffset, data.byteLength))] });
    // A call that was stopped together with the other try's cell is made anew for this one.
    const before = await made.get(print)?.catch(() => null);
    signal.throwIfAborted();
    if (before) return before;
    const answer = make(photo, asked, signal);
    made.set(print, answer);
    return answer;
  };
  return { ...tools, find: once('find', tools.find), cutout: once('cutout', tools.cutout), close: () => undefined };
}

/** The numbers say only in which order one look was shown the two. */
const withNames = (why: string, better: number): string => why.replace(/\bresult ([12])\b/giu, (word, nth: string) => { const [first = '', ...rest] = Number(nth) === better ? 'the one kept' : 'the other one'; return `${word.startsWith('R') ? first.toUpperCase() : first}${rest.join('')}`; });

function lookIn(text: string, first: Which): Look | null {
  let said: unknown;
  try { said = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch { return null; }
  if (!isRecord(said) || (said.better !== 1 && said.better !== 2)) return null;
  const parts = Array.isArray(said.parts) ? said.parts.filter(isRecord) : [], heavy = (grade: 'grade_one' | 'grade_two'): number => parts.reduce((sum, part) => sum + (WEIGHTS[String(part[grade])] ?? 0), 0);
  const [one, two] = [heavy('grade_one'), heavy('grade_two')];
  return { better: said.better === 1 ? first : first === 0 ? 1 : 0, faults: first === 0 ? [one, two] : [two, one], why: typeof said.why === 'string' ? withNames(said.why.trim(), said.better) : '' };
}
/** The one that every look takes; where they do not agree, the one with fewer faults in all looks together. Null where that tells nothing. */
function betterOf(looks: readonly Look[]): Which | null {
  const [one] = looks;
  if (!one || looks.every(({ better }) => better === one.better)) return one?.better ?? null;
  const first = looks.reduce((sum, { faults }) => sum + faults[0], 0), second = looks.reduce((sum, { faults }) => sum + faults[1], 0);
  return first === second ? null : first < second ? 0 : 1;
}

interface Shown { readonly facts: readonly string[]; readonly views: readonly { readonly title: string; readonly jpeg: string }[] }
interface Beside { /** One look in each order; only those that came to an answer. */ readonly lookAt: (results: readonly [readonly string[], readonly string[]], signal: AbortSignal) => Promise<readonly Look[]>; readonly close: () => Promise<void> }
/** A desk of its own, in which no program of a model runs. The photos are read, and their things cut out, while the programs are still being written. */
async function openBeside({ ask, env, folder, photos, texts = [], tools, wish }: OneGoAsk): Promise<Beside> {
  const desk = await openPyDesk({ folder, photos, tools, ...(env ? { env } : {}) }), names = JSON.stringify(photos.map((path) => basename(path)));
  const show = async (call: string): Promise<Shown> => {
    const { printed, views, why } = await desk.run(`import two_results\ntwo_results.${call}`, { ms: 120_000 });
    if (why !== null) throw new Error(`The two results could not be laid side by side. ${why}`);
    const said: unknown = JSON.parse(printed.trim().split('\n').at(-1)!), of = (key: 'facts' | 'views'): readonly string[] => (isRecord(said) && Array.isArray(said[key]) ? said[key].map(String) : []);
    return { facts: of('facts'), views: of('views').flatMap((title, n) => (views[n] ? [{ title, jpeg: join(folder, 'views', views[n].file) }] : [])) };
  };
  const lay = (files: readonly string[], name: string): Promise<readonly string[]> => Promise.all(files.map(async (from, n) => { const to = `${name}-${n + 1}${extname(from).toLowerCase()}`; await copyFile(from, join(folder, 'given', to)); return to; }));
  const given = show(`given(${names})`), words = Promise.all(texts.map(async (path) => `Given file ${basename(path)}:\n${(await readFile(path, 'utf8')).slice(0, MOST_TEXT)}`));
  for (const one of [given, words]) one.catch(() => undefined);
  return {
    lookAt: async ([one, two], signal) => {
      const opening = [...(await given).views.flatMap(({ jpeg, title }): Said[] => [`Given photo ${title}:`, { jpeg }]), ...await words];
      const first = JSON.stringify(await lay(one, NAMES[0])), second = JSON.stringify(await lay(two, NAMES[1]));
      // One after the other: they run in one Python.
      const sides = [await show(`result(${first}, ${names})`), await show(`result(${second}, ${names})`)] as const;
      const places = [await show(`places(${first}, ${second}, ${names})`), await show(`places(${first}, ${second}, ${names}, is_turned=True)`)] as const;
      const askFrom = async (start: Which): Promise<Look | null> => {
        const inOrder = start === 0 ? sides : [sides[1], sides[0]];
        const { text } = await ask({ to: 'writer', about: 'compare', page: PAGE, said: [
          ...opening,
          ...inOrder.flatMap(({ views }, n) => views.flatMap(({ jpeg, title }): Said[] => [`RESULT ${n + 1}, ${title}:`, { jpeg }])),
          ...places[start].views.flatMap(({ jpeg, title }, n): Said[] => [`Enlarged place ${n + 1}, at ${title}:`, { jpeg }]),
          `Facts counted by code, certain:\n${inOrder.flatMap(({ facts }, n) => [`RESULT ${n + 1}:`, ...facts.map((fact) => `- ${fact}`)]).join('\n')}`,
          `The wish:\n${wish}`,
        ] }, signal);
        return lookIn(text, start);
      };
      const looks = await Promise.allSettled([askFrom(0), askFrom(1)]);
      signal.throwIfAborted();
      return looks.flatMap((look) => (look.status === 'fulfilled' && look.value ? [look.value] : []));
    },
    close: () => desk.close(),
  };
}

/** Takes what `goInOneGo` takes, and gives for the better try what that gives. `folder` holds both tries, each in a folder of its own. */
export async function goTwice({ isSideBySide = totalmem() >= MEMORY_FOR_TWO, now = Date.now, onStep = () => undefined, tools: own, ...asked }: TwoTriesAsk): Promise<TwoTries> {
  const { folder, signal } = asked, tools = madeOnce(own), from = now(), at = (name: string): string => join(folder, name), took: [number, number] = [0, 0];
  const goOnce = async (n: Which): Promise<OneTry> => {
    const mine = at(NAMES[n]), start = now();
    try { return { folder: mine, ...await goInOneGo({ ...asked, tools, folder: mine, onStep: (step) => { onStep(`Try ${n + 1}: ${step}`); } }) }; } finally { took[n] = now() - start; }
  };
  const goBoth = async (): Promise<readonly [PromiseSettledResult<OneTry>, PromiseSettledResult<OneTry>]> => {
    if (isSideBySide) return Promise.allSettled([goOnce(0), goOnce(1)]);
    const [first] = await Promise.allSettled([goOnce(0)]);
    signal.throwIfAborted();
    return [first, ...await Promise.allSettled([goOnce(1)])];
  };
  for (const name of [...NAMES, 'beside']) await mkdir(at(name), { recursive: true });
  const opening = openBeside({ ...asked, tools, folder: at('beside') });
  opening.catch(() => undefined);
  try {
    const ran = await goBoth(), tries = ran.map((one) => (one.status === 'fulfilled' ? one.value : null)), [one, two] = tries.map((ended) => (ended?.end.files.length ? ended : null)), done = now();
    signal.throwIfAborted();
    if (ran[0].status === 'rejected' && ran[1].status === 'rejected') throw ran[0].reason;
    let looks: readonly Look[] = [], trouble: string | null = null, kept: Which = 0, why = 'Neither made anything.';
    if (one && two) {
      onStep('Both tries have a result. The two are laid side by side, and the better one is kept.');
      try { looks = await (await opening).lookAt([one.end.files, two.end.files], signal); } catch (error) { signal.throwIfAborted(); trouble = error instanceof Error ? error.message : String(error); }
      const better = betterOf(looks);
      // Where nothing tells them apart, the one that nothing was found against.
      kept = better ?? (one.end.end !== 'done' && two.end.end === 'done' ? 1 : 0);
      why = better === null ? looks.length ? 'Neither is plainly the better one.' : 'Nobody could compare them.' : looks.find((look) => look.better === better)?.why ?? '';
    } else {
      // A question says more to the person than a try that only broke off.
      kept = one ? 0 : two || !tries[0] || (tries[0].end.question === null && tries[1]?.end.question) ? 1 : 0;
      const lost = tries[kept === 0 ? 1 : 0]?.end.question;
      if (one ?? two) why = lost ? `The other one asked: ${lost}` : 'The other one came to nothing.';
    }
    const mine = tries[kept]!, other = [one, two][kept === 0 ? 1 : 0], all = now() - from, ended = took.filter((_, n) => tries[n]), ms = { all, more: all - ended.reduce((sum, each) => sum + each, 0) / ended.length, choice: now() - done };
    await writeFile(at('two-tries.json'), `${JSON.stringify({ is: 'creative-gates-two-tries', version: 1, kept: NAMES[kept], why, looks, trouble, ends: tries.map((each) => each?.end.end ?? 'broke off'), ms: { ...ms, tries: took } }, null, 1)}\n`);
    return { ...mine, other: other ? { folder: other.folder, files: other.end.files } : null, ms, said: [`Two tries were made${one ?? two ? `, and the ${NAMES[kept]} is kept` : ''}. ${why}`.trim(), `Together they took ${durationText(all)}, ${durationText(ms.more)} more than one alone.`] };
  } finally {
    await opening.then((beside) => beside.close(), () => undefined);
    own.close();
  }
}
