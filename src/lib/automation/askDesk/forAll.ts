/** One program for many photos, written at the desk: whoever leads there sees two of them large and all of them small, and tries the program on the two as it will run on each. */
import type { Pixels } from '@/lib/automation/askChain/types';
import type { Front } from '@/lib/automation/programBox/programBox';

import type { DeskReply } from './desk';
import { unfenced, type DeskTask } from './takeDesk';
import type { Tool } from './talk';

/** What one program made of one photo, run for that photo alone. */
export type OneMade = { readonly picture: Pixels; /** What the program says of its own work; null when it says nothing. */ readonly isSure: boolean | null; readonly why: string; readonly printed: string } | { readonly picture: null; readonly why: string; /** Its writer can mend it. */ readonly isProgram: boolean };
export interface ForAll { readonly program: string; readonly note: string; /** The one that the program is written in; without a word 3. */ readonly front?: Front }

const FOR_ALL: Tool = {
  name: 'forAll', description: 'Runs the one program for the whole set over each of your two photos by itself, just as it will run on every other one. Shows what came out of each, or its mistake. The program that ran through here last is the one the set gets.',
  input_schema: { type: 'object', properties: { program: { type: 'string', description: 'The body of an async function that does one photo from start to end: whole, the first time.' }, mends: { type: 'array', items: { type: 'object', properties: { old: { type: 'string', description: 'A piece of the program that was given last, letter for letter, that stands there once.' }, new: { type: 'string' } }, required: ['old', 'new'] }, description: 'In place of `program`, from the second time on: only what changes in the program that was given last. An empty list runs it as it is.' }, note: { type: 'string', description: 'At most 200 words for whoever mends single photos afterwards: what the program does, what is the same for all, what tends to go wrong on photos like these, how it looks, and what helped.' } }, required: [] },
};
/** Goes behind the page of the desk. */
export const FOR_ALL_PAGE = `

---

# This wish goes for a whole set of photos

You get two of them, as unlike as the set has them; a sheet shows all of them small. Nobody writes a program for the others: you hand in **one program that does ONE photo**, and it runs on each by itself.
- Try with one or two short \`run\`s only what you cannot know before: does \`cutOut\` find the thing on both, what does a measure say. Then write the program ONCE, straight into \`forAll\`: it runs on both photos, shows you what came out and tells every mistake, just as \`run\` does. Never write it first as a text or a function in \`run\` to try it there: then it is written twice, and that is half of what a set costs. Look at what comes out, and call \`forAll\` again with \`mends\` alone until both are right. \`finish\` hands over what the last \`forAll\` made, so do not mend a picture by itself: mend the program.
- A program for \`forAll\` is alone with its photo. There is no \`keep\` and no \`kept\` from before, and no \`found\` or \`find\`: nothing is found ahead for a set, so it finds its thing with \`cutOut\` or \`maskOf\`: \`const photo = await readPicture(files.photos[0])\` … \`savePicture(out, 'out.png')\` and at the end \`answer({say: 'done', did: 'done', value: {sure: true, why: ''}})\`; \`did\` is that word, what was done stands in \`say\`.
- It MEASURES on each photo what differs from one to the next: where the thing is, how large, its colors, its light, how strong its grain is. It carries no place, no box and no number that is true of one photo only, also not read off your two. What shall be the SAME for all, such as the color of the ground, the new color, the kind of shadow, the margins and the size of the picture, stands fixed at its top.
- Think of the photos on the sheet that are least like your two: another shape, a dark or a pale thing, another ground, a part cut off by the edge of the photo. Where the first way refuses or its measure says it went wrong, the program takes a second one: \`try\` and \`catch\` around a command, then another command or your own mask. It has a minute.
- It looks at its own work by measure and says so in \`value\`: \`sure: false\` with \`why\`, what may be wrong and where, when a mask is too small or too large for the thing, touches the edge, falls into pieces, when old color or old ground is left, or when it had to take the second way. A wrong picture that is called sure goes into the shop unseen; a good one that is called unsure costs one look.
- What the wish says must go or change, the program takes care of on EVERY photo of the sheet, also what your two do not show: a clear stand, a prop, a hand. Where it cannot, it says \`sure: false\`. To leave it to the note is not to do it.
- Do not run long on your two: once both are good through \`forAll\`, finish.`;

/** The same for a program of front 4: it says what it cannot do with `refuse`, for there is no value to hand back. */
export const FOR_ALL_PAGE_4 = FOR_ALL_PAGE
  .replace('does `cutOut` find the thing on both', 'does `photo.find` find the thing on both')
  .replace(/^- A program for `forAll` is alone[^\n]*$/mu, "- A program for `forAll` is alone with its photo. There is no `kept` from before, and no `found`: nothing is found ahead for a set, so it finds its thing itself, in the whole photo: `photo.find('the jar', (await photo.facts).box)`. What its line makes is saved by itself, one picture; `say('…')` says what was done.")
  .replace('`try` and `catch` around a command, then another command or your own mask', '`try` and `catch` around the `await` of a line, then another line or your own mask')
  .replace(/^- It looks at its own work by measure[^\n]*$/mu, '- It looks at its own work by measure, and ends with `refuse(words)`, what is wrong and where, when a mask is too small or too large for the thing, touches the edge, falls into pieces, or when old color or old ground is left. A wrong picture that is handed over goes into the shop unseen; a refused one costs one look.')
  .replace('Where it cannot, it says `sure: false`.', 'Where it cannot, it refuses.');

const wordsOf = (name: string, one: OneMade, front: Front): string => (one.picture ? `${name}: a picture of ${one.picture.width.toString()} × ${one.picture.height.toString()}, kept as ${resultOf(name)}. ${front === 4 ? '' : `It says ${one.isSure === null ? 'nothing of how sure it is: give `value: {sure, why}` in `answer`' : one.isSure ? 'it is sure' : `it is not sure: ${one.why}`}.`}${one.printed ? `\nIt printed:\n${one.printed.slice(0, 1500)}` : ''}` : `${name}: nothing came out. ${one.why}`);
const resultOf = (name: string): string => `result-${name.replace(/\.[^.]+$/u, '')}`;

/** The program with its mends, or what is wrong with them. */
export function mended(program: string, mends: readonly unknown[]): { readonly program: string } | { readonly wrong: string } {
  let now = program;
  for (const [n, one] of mends.entries()) {
    const { new: next, old } = (one ?? {}) as Readonly<Record<string, unknown>>;
    if (typeof old !== 'string' || !old || typeof next !== 'string') return { wrong: `Mend ${(n + 1).toString()} needs \`old\` and \`new\`.` };
    const at = now.indexOf(old);
    if (at < 0 || now.includes(old, at + 1)) return { wrong: `The \`old\` of mend ${(n + 1).toString()} stands ${at < 0 ? 'nowhere' : 'more than once'} in the program that was given last. None of the mends was made.` };
    now = `${now.slice(0, at)}${next}${now.slice(at + old.length)}`;
  }
  return { program: now };
}

/** The tool, and what the last program that did all of its photos was. */
export function forAllTool(names: readonly string[], run: (program: string, name: string) => Promise<OneMade>, sheet: { readonly pixels: Pixels; readonly shows: string }, /** Told of each program that did them all, for whoever goes on after a stop. */ onRuns: (one: ForAll) => void = () => undefined, /** What a run that was broken off had come to. */ begun: ForAll | null = null, /** The one of the page beside it. */ front: Front = 3): { readonly beside: NonNullable<DeskTask['beside']>; readonly last: () => ForAll | null } {
  let last: ForAll | null = null, given = begun?.program ?? '', noted = begun?.note ?? '';
  const reply = (words: string): DeskReply => ({ words, pictures: [], isError: true });
  return {
    last: () => last,
    beside: {
      tools: [FOR_ALL], first: [sheet],
      call: async (call, desk) => {
        const { input, name } = call;
        if (name === 'finish') {
          const { open, pictures, say } = (input ?? {}) as Readonly<Record<string, unknown>>;
          // Without pictures it says that it cannot be done.
          if (!last) return Array.isArray(pictures) && pictures.length ? reply('Not handed over: the set needs its program first. Give it to `forAll`.') : call;
          return { ...call, input: { say, open, pictures: names.map((one) => ({ kept: resultOf(one), as: `${one.replace(/\.[^.]+$/u, '')}.png` })) } };
        }
        if (name !== 'forAll') return call;
        const { mends, note, program: whole } = (input ?? {}) as Readonly<Record<string, unknown>>, isWritten = typeof whole === 'string' && whole.trim() !== '';
        if (!isWritten && !(given && Array.isArray(mends))) return reply(given ? 'forAll needs `mends`, or a whole program.' : 'forAll needs a program.');
        const next = isWritten ? { program: unfenced(whole) } : mended(given, mends as unknown[]);
        // Over the app's own door old steps are told shortened: whoever leads may not see it any more.
        if ('wrong' in next) return reply(`${next.wrong} It stands so:\n\`\`\`js\n${given}\n\`\`\``);
        const { program } = next;
        given = program;
        if (typeof note === 'string' && note.trim()) noted = note.trim();
        // Each waits for looks and cuts of its own while the box takes the other.
        const made = await Promise.all(names.map((one) => run(program, one)));
        for (const [n, one] of made.entries()) if (one.picture) { desk.lay(resultOf(names[n]!), one.picture); desk.cameOf(resultOf(names[n]!), program); }
        const words = made.map((one, n) => wordsOf(names[n]!, one, front)).join('\n\n'), isWhole = made.every(({ picture }) => picture !== null);
        if (isWhole) { last = { program, note: noted, ...(front === 3 ? {} : { front }) }; onRuns(last); }
        const views = names.flatMap((one, n) => (made[n]!.picture ? [{ of: resultOf(one) }] : [])), shown = views.length ? await desk.look(views) : { words: '', pictures: [] };
        return { words: `${words}${isWhole ? '' : `\n\nThe set does not get this program: it has to do both.${last ? ' The one before stands.' : ''}`}${shown.words ? `\n${shown.words}` : ''}`, pictures: shown.pictures, ...(isWhole ? {} : { isError: true as const }) };
      },
    },
  };
}
