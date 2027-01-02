/**
 * Which of two results of one wish is the better one, for the ladder and for two tries: one look at both next to each other, asked in both orders. The look has a desk of its own, in which no
 * program of a model runs; what it is shown is made there by desktop/python/two_results.py.
 */
import { copyFile, readFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';

import { NoAnswer } from '@/lib/automation/askChain/types';

import { BETTER_PAGE } from './deskPages';
import { MEASURE_MS } from './deskLimits';
import { isRecord } from './frames';
import type { OneGoAsk } from './oneGo';
import { openPyDesk } from './pyDesk';
import type { Said } from './resultEye';

/** Of two: the first or the second. */
export type Which = 0 | 1;
/** One look at both. `faults`: how heavy those are that it counted in each. */
export interface Look { readonly better: Which; readonly faults: readonly [number, number]; readonly why: string }
export interface Contender { readonly name: string; readonly files: readonly string[] }
export interface PickAsk extends Pick<OneGoAsk, 'ask' | 'env' | 'photos' | 'signal' | 'texts' | 'tools' | 'wish'> { /** New, and of this look alone. */ readonly folder: string; /** What costly calls gave before. */ readonly store?: string; readonly earlier: Contender; readonly later: Contender }
/** `split`: nothing tells them apart, or nobody answered; then whoever asked has a rule of its own. `why`: a sentence for the person. */
export interface Picked { readonly better: 'earlier' | 'later' | 'split'; readonly why: string; readonly looks?: readonly Look[] }
/** Whoever picks better takes the place of `lookAtBoth`. Throws where the two cannot be laid side by side. */
export type PickResult = (asked: PickAsk) => Promise<Picked>;

const isToolTaint = (error: unknown): boolean => error instanceof NoAnswer && 'why' in error && error.why === 'tool-attempted';
const MOST_TEXT = 3000, WEIGHTS: Readonly<Record<string, number>> = { small: 1, wrong: 3 };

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
/** The one that every look takes; where they do not agree, the one with fewer faults in all looks together. */
function betterOf(looks: readonly Look[]): Which | null {
  const [one] = looks;
  if (!one || looks.every(({ better }) => better === one.better)) return one?.better ?? null;
  const first = looks.reduce((sum, { faults }) => sum + faults[0], 0), second = looks.reduce((sum, { faults }) => sum + faults[1], 0);
  return first === second ? null : first < second ? 0 : 1;
}

interface Shown { readonly facts: readonly string[]; readonly views: readonly { readonly title: string; readonly jpeg: string }[] }
export const lookAtBoth: PickResult = async ({ ask, earlier, env, folder, later, photos, signal, store, texts = [], tools, wish }) => {
  const desk = await openPyDesk({ folder, photos, tools: { ...tools, close: () => undefined }, signal, ...(store ? { store } : {}), ...(env ? { env } : {}) }), names = JSON.stringify(photos.map((path) => basename(path)));
  const show = async (call: string): Promise<Shown> => {
    signal.throwIfAborted();
    const { printed, views, why } = await desk.run(`import two_results\ntwo_results.${call}`, { ms: MEASURE_MS });
    if (why !== null) throw new Error(`The two results could not be laid side by side. ${why}`);
    const said: unknown = JSON.parse(printed.trim().split('\n').at(-1)!), of = (key: 'facts' | 'views'): readonly string[] => (isRecord(said) && Array.isArray(said[key]) ? said[key].map(String) : []);
    return { facts: of('facts'), views: of('views').flatMap((title, n) => (views[n] ? [{ title, jpeg: join(folder, 'views', views[n].file) }] : [])) };
  };
  const lay = (files: readonly string[], name: string): Promise<readonly string[]> => Promise.all(files.map(async (from, n) => { const to = `${name}-${n + 1}${extname(from).toLowerCase()}`; await copyFile(from, join(folder, 'given', to)); return to; }));
  try {
    const given = await show(`given(${names})`), words = await Promise.all(texts.map(async (path) => `Given file ${basename(path)}:\n${(await readFile(path, 'utf8')).slice(0, MOST_TEXT)}`));
    const first = JSON.stringify(await lay(earlier.files, 'first')), second = JSON.stringify(await lay(later.files, 'second'));
    const sides = [await show(`result(${first}, ${names})`), await show(`result(${second}, ${names})`)] as const;
    const places = [await show(`places(${first}, ${second}, ${names})`), await show(`places(${first}, ${second}, ${names}, is_turned=True)`)] as const;
    const askFrom = async (start: Which): Promise<Look | null> => {
      const inOrder = start === 0 ? sides : [sides[1], sides[0]];
      const { text } = await ask({ to: 'writer', about: 'compare', page: BETTER_PAGE, said: [
        ...given.views.flatMap(({ jpeg, title }): Said[] => [`Given photo "${title}":`, { jpeg }]), ...words,
        ...inOrder.flatMap(({ views }, n) => views.flatMap(({ jpeg, title }): Said[] => [`RESULT ${n + 1}, ${title}:`, { jpeg }])),
        ...places[start].views.flatMap(({ jpeg, title }, n): Said[] => [`Enlarged place ${n + 1}, at "${title}":`, { jpeg }]),
        `Facts counted by code, certain. A name in quotes is its maker's own word and no fact.\n${inOrder.flatMap(({ facts }, n) => [`RESULT ${n + 1}:`, ...facts.map((fact) => `- ${fact}`)]).join('\n')}`,
        `The wish:\n${wish}`,
      ] }, signal);
      return lookIn(text, start);
    };
    const asked = await Promise.allSettled([askFrom(0), askFrom(1)]);
    signal.throwIfAborted();
    if (asked.some((one) => one.status === 'rejected' && isToolTaint(one.reason))) {
      return { better: 'split', looks: [], why: 'Nobody could compare them.' };
    }
    const looks = asked.flatMap((look) => (look.status === 'fulfilled' && look.value ? [look.value] : [])), better = betterOf(looks);
    return { better: better === null ? 'split' : better === 0 ? 'earlier' : 'later', looks, why: better === null ? looks.length ? 'Neither is plainly the better one.' : 'Nobody could compare them.' : looks.find((look) => look.better === better)?.why ?? '' };
  } finally { await desk.close(); }
};
