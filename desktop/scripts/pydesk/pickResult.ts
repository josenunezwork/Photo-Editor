/**
 * Which of two doubtful results for one wish a person would rather have. Code cannot tell: what its checks say of two results picks the better one hardly
 * more often than a coin does. So a model looks at both beside each other, twice, and each comes first once. Whoever picks better takes the place of
 * `lookAtBoth`: the ladder knows only `PickResult`.
 */
import { mkdir } from 'node:fs/promises';
import { basename } from 'node:path';

import type { OneGoAsk } from './oneGo';
import { isRecord } from './frames';
import { openResultEye, type AskModel, type Said } from './resultEye';

export interface Contender { /** For its files at the desk. */ readonly name: string; readonly files: readonly string[]; readonly goals: readonly string[]; readonly code: string }
export interface PickAsk extends Pick<OneGoAsk, 'env' | 'photos' | 'signal' | 'tools' | 'wish'> { /** New, and of this look alone. */ readonly folder: string; readonly store: string; readonly earlier: Contender; readonly later: Contender; readonly ask: AskModel }
/** `same`: no difference that counts. `split`: the looks did not agree, or one of them said nothing. */
export interface Picked { readonly better: 'earlier' | 'later' | 'same' | 'split'; readonly why: string }
export type PickResult = (asked: PickAsk) => Promise<Picked>;

const PAGE = `Two results were made for the same wish from the same given photos, each by a program. Somebody doubts both of them. You say which one the strict owner of a small shop would rather be handed, if it has to be one of the two. You made neither.
First the given photos, then each result: whole, and its changed places enlarged, often beside the photo. The photos say what belongs there.
Look first whether the thing that is for sale is whole in each: a part that is gone weighs more than a rim, a shade or a color that is a little off. Then whether what was wished is there. Then what strikes the eye as broken or pasted on. Taste does not count.
Code measured the facts. Each of them is true, and there are faults that it does not see: that it says nothing of a result does not mean that nothing is wrong there.
Answer with one JSON object and nothing else: {"one": "the worst of result 1, a few words", "two": "the worst of result 2, a few words", "why": "what decides, one sentence, without the numbers of the results", "better": 1|2|0}. 0: no difference that counts.`;

interface Shown { readonly said: readonly Said[]; readonly facts: readonly string[] }
const factsSaid = (nth: number, { facts }: Shown): string => `Facts of result ${nth}:\n${facts.map((fact) => `- ${fact}`).join('\n')}`;

export const lookAtBoth: PickResult = async ({ ask, earlier, env, folder, later, photos, signal, store, tools, wish }) => {
  await mkdir(folder, { recursive: true });
  const eye = await openResultEye({ folder, photos, store, tools, ...(env ? { env } : {}) }, ask, photos.map((path) => basename(path)));
  try {
    const shownOf = async (one: Contender): Promise<Shown> => {
      const { facts, findings, shown } = await eye.measure(wish, { ...one, stages: [] });
      return { said: shown.map((part) => (typeof part === 'string' ? part.replace(/^Finished picture/u, 'picture') : part)), facts: [...facts.map((fact) => fact.replace(/^result (?=\d)/u, 'picture ')), ...findings.map(({ share = 1, why }) => `code measured: ${why}${share < 1 ? ` That is about ${Math.max(1, Math.round(100 * share))} % of the thing.` : ''}`)] };
    };
    // One after the other: they run in one Python.
    const first = await shownOf(earlier), second = await shownOf(later), given = eye.photos.flatMap(({ name, says, view }): Said[] => [`Given: ${name} (${says}):`, { jpeg: view }]);
    const look = async (isLaterFirst: boolean): Promise<Picked | null> => {
      const [one, two] = isLaterFirst ? [second, first] : [first, second];
      const { text } = await ask({ to: 'writer', about: 'compare', page: PAGE, said: [...given, 'RESULT 1:', ...one.said, 'RESULT 2:', ...two.said, `${factsSaid(1, one)}\n\n${factsSaid(2, two)}\n\nThe wish: ${JSON.stringify(wish)}`] }, signal);
      let said: unknown = null;
      try { said = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch { /* No answer. */ }
      if (!isRecord(said) || (said.better !== 0 && said.better !== 1 && said.better !== 2)) return null;
      return { better: said.better === 0 ? 'same' : (said.better === 1) === isLaterFirst ? 'later' : 'earlier', why: typeof said.why === 'string' ? said.why.trim().slice(0, 300) : '' };
    };
    const looks = await Promise.allSettled([look(false), look(true)]);
    signal.throwIfAborted();
    const [a, b] = looks.map((one) => (one.status === 'fulfilled' ? one.value : null));
    if (!a && !b) return { better: 'split', why: 'Nobody could compare them.' };
    return a && b && a.better === b.better ? a : { better: 'split', why: a && b ? 'Two looks at both did not agree.' : 'Only one of two looks at both gave an answer.' };
  } finally { await eye.close(); }
};
