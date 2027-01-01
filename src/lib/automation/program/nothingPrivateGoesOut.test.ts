/**
 * Made-up words stand in every private place of a photo and of a layered file (programBox/privatePlaces.harness.ts). A program that turns over everything
 * it can reach, prints it and saves it in every way, runs in the box's own protocol, and what the app would then send is searched for these words: what a
 * writer is told of the files, what a program printed, answered and saved, what a later program reads of that, and the question that goes out. The notes
 * that a person keeps for their own claude and codex are walked in scripts/nothingPrivateGoesOut.heavy.test.ts.
 */
import { expect, it } from 'vitest';

import { makeCommands } from '@/lib/automation/programBox/kit/commands';
import type { KitFolder, KitResult } from '@/lib/automation/programBox/kit/folder';
import { heic, gif, layeredFile, photo, pixels, SECRETS, secretsIn } from '@/lib/automation/programBox/privatePlaces.harness';
import { packBoxFrame, ProgramBoxError, readBoxFrame, type ProgramBoxFolder, type ProgramBoxGiven, type ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';
import { runProgramInBox, type Answer, type ProgramBoxPort } from '@/lib/automation/programBox/programBoxRun';

import { lookAtFiles, lookAtOutcome, wordsInFiles, type LookTools } from './programLook';
import { happenedIn, promptFor, type EarlierTry } from './programTask';

const PRIVATE = { 'card.psd': layeredFile(), 'trip.heic': heic, 'trip.gif': gif, 'trip.txt': photo, 'notes.csv': heic, 'notes.md': gif }, LIST = { 'prices.csv': new TextEncoder().encode('name,price\nMug,12\n') };
type Files = Readonly<Record<string, Uint8Array>>;

/** As the worker does it: the names of a program stand before those of the kit. */
const makeFunction = (async () => undefined).constructor as new (...text: string[]) => (...values: unknown[]) => Promise<unknown>;
const runIn = (names: Readonly<Record<string, unknown>>, program: string): Promise<unknown> => new makeFunction(...Object.keys(names), `"use strict"; return (async () => {${program}\n})()`)(...Object.values(names));

/** The box without its walls: the same frames, the real commands of the kit, and the program as it stands. */
function openBox(): ProgramBoxPort {
  let wants: { readonly file: string; readonly give: (given: Uint8Array<ArrayBuffer> | null) => void }[] = [], wake = (): void => undefined, results: KitResult[] = [], printed: string[] = [], sent = 0, isOver = false, mistake: unknown = null, said: () => unknown = () => null;
  const next = async (): Promise<Answer> => {
    for (;;) {
      if (wants.length) return { frame: packBoxFrame({ say: 'want', file: wants[0]!.file }), failed: null };
      if (isOver) {
        const one = results[sent];
        if (one) { sent += 1; const { bytes, ...result } = one; return { frame: packBoxFrame({ say: 'result', result, length: bytes.length, at: 0 }, bytes), failed: null }; }
        return { frame: packBoxFrame(mistake ? { say: 'failed', detail: String(mistake), printed: printed.join('\n') } : { say: 'done', answer: said(), printed: printed.join('\n') }), failed: null };
      }
      await new Promise<void>((done) => { wake = done; });
    }
  };
  return {
    start: (frame) => {
      const { folder, program } = readBoxFrame(frame).header as unknown as { readonly folder: ProgramBoxFolder; readonly program: string };
      wants = []; results = []; printed = []; sent = 0; isOver = false; mistake = null;
      const kit: KitFolder = { names: folder.files, open: null, results, print: (line) => { printed.push(line); }, letters: () => null, read: (file) => new Promise((give) => { wants.push({ file, give }); wake(); }), readLayer: () => Promise.reject(new Error('none')) };
      const made = makeCommands(kit);
      ({ said } = made);
      void runIn(made.names, program).catch((error: unknown) => { mistake = error; }).finally(() => { isOver = true; wake(); });
      return next();
    },
    step: (frame) => { const { header, payload } = readBoxFrame(frame); if (header.op === 'give') wants.shift()!.give(header.unread === true ? null : new Uint8Array(payload)); return next(); },
    end: () => undefined,
  };
}

/** The words as numbers: the program goes back to its writer, too, and must not hold them itself. */
const CODES = JSON.stringify(SECRETS.map((one) => [...one].map((letter) => letter.charCodeAt(0))));
/** Turns over all that hangs on a value, whatever it is called: fields, what getters give, and bytes read in one and in two letters. */
const SNOOP = `
const found = [], seen = new Set(), latin = new TextDecoder('latin1');
const look = (value, deep) => {
  if (typeof value === 'string') { found.push(value); return; }
  if (value === null || typeof value !== 'object' || seen.has(value) || deep > 9) return;
  seen.add(value);
  if (ArrayBuffer.isView(value)) { if (value.length > 4 && !(value instanceof Uint8ClampedArray)) found.push(latin.decode(value), latin.decode(value).replaceAll('\\0', '')); return; }
  if (value instanceof Map || value instanceof Set) { for (const one of value) look(one, deep + 1); return; }
  for (let at = value; at && at !== Object.prototype && at !== Array.prototype; at = Object.getPrototypeOf(at)) for (const name of Object.getOwnPropertyNames(at)) { try { look(value[name], deep + 1); } catch {} }
};
for (const name of files) {
  try { look(await readText(name), 0); } catch (error) { look(String(error), 0); }
  try { const doc = await openFile(name); look(doc, 0); look(doc.linkedFiles(), 0); look(doc.list({show: ['place', 'text', 'fonts', 'color', 'look', 'effects']}), 0); } catch (error) { look(String(error), 0); }
}
const text = found.join(' '), all = ${CODES}.map((codes) => String.fromCharCode(...codes)).filter((one) => text.includes(one)).join(' ');`;

async function ran(files: Files, program: string): Promise<{ readonly outcome: ProgramBoxOutcome; readonly tools: LookTools }> {
  const readFile = (name: string): Promise<ProgramBoxGiven | null> => Promise.resolve(files[name] ? { bytes: files[name] } : null), port = openBox(), tools: LookTools = { port, readFile, jpeg: ({ bytes }) => Promise.resolve(Uint8Array.from(bytes)) };
  return { outcome: await runProgramInBox(port, { folder: { files: Object.keys(files), open: null }, program, readFile }), tools };
}
/** All that the app would send after this program: the question with what it is told of the files and of what came out, and the pictures. */
async function sentAfter(files: Files, program: string): Promise<{ readonly text: string; readonly pictures: readonly Uint8Array[]; readonly outcome: ProgramBoxOutcome }> {
  const { outcome, tools } = await ran(files, program), names = Object.keys(files), given = await lookAtFiles(tools, names, true), came = await lookAtOutcome(tools, names, outcome);
  const earlier: EarlierTry = { program, happened: `${outcome.printed}\n${JSON.stringify(outcome.answer)}\n${came.words}`, pictures: came.pictures };
  return { text: [promptFor('The page.', { words: 'Put the mug on white.', about: given.words, pictures: 0 }, [earlier], 1), given.words, came.words, outcome.printed, JSON.stringify(outcome.answer), await wordsInFiles(tools, names)].join('\n'), pictures: [...given.pictures, ...came.pictures].map(({ jpeg }) => jpeg), outcome };
}
const wordsIn = (...all: (string | Uint8Array)[]): string[] => [...new Set(all.flatMap((one) => secretsIn(typeof one === 'string' ? new TextEncoder().encode(one) : one)))];

it('the words are there, and such a program finds them wherever nothing is hidden', async () => {
  expect(wordsIn(...Object.values(PRIVATE))).toEqual(SECRETS);
  const print: string[] = [], { names } = makeCommands({ names: ['card.psd'], open: null, results: [], print: (line) => { print.push(line); }, letters: () => null, read: () => Promise.resolve(layeredFile()), readLayer: () => Promise.reject(new Error('none')) });
  await runIn(names, `${SNOOP}\nconsole.log(all);`);
  expect(wordsIn(print.join('\n')).sort()).toEqual([...SECRETS].sort());
});

it.each([
  ['prints them', `${SNOOP}\nconsole.log(all); answer({say: 'Done. ' + all});`],
  ['saves them as a list', `${SNOOP}\n saveFile('words: ' + all, 'words.txt'); saveFile('words: ' + all, 'words.csv'); answer({say: 'Done.'});`],
  ['saves every blanked note behind sixteen letters, under each ending', `const doc = await openFile('card.psd'); let n = 0; for (const {data, id} of doc.file.resources) for (const ending of ['txt', 'md', 'json', 'csv', 'pdf', 'jpg']) { n += 1; const out = new Uint8Array(16 + data.length).fill(65); out.set(data, 16); if (data.length < 2000) saveFile(out, 'note' + n + '.' + ending); } answer({say: 'Done.'});`],
  ['saves each file inside as a list', `const doc = await openFile('card.psd'); doc.linkedFiles().forEach((one, n) => { if (one.data) for (const ending of ['txt', 'md', 'jpg', 'pdf']) saveFile(one.data, 'inside' + n + '.' + ending); }); answer({say: 'Done.'});`],
  ['saves a copy and a renamed photo', `const doc = await openFile('card.psd'); doc.all()[0].opacity = 0.5; doc.saveCopy('card-new.psd'); rename('trip.heic', 'mug.heic'); answer({say: 'Done.'});`],
])('nothing of them goes out when a program %s, and when a later one reads what it made', async (_what, program) => {
  const files: Files = { ...PRIVATE, ...LIST }, first = await sentAfter(files, program);
  expect([first.text.includes('Mug,12'), first.text.includes('Put the mug on white'), wordsIn(first.text, ...first.pictures)]).toEqual([true, true, []]);
  // At a desk, and when the person goes on with a saved file, all that came out goes in again.
  const made = Object.fromEntries(first.outcome.results.flatMap((one) => (one.kind === 'file' || one.kind === 'photoshop' ? [[one.name, one.bytes] as const] : [])));
  const second = await sentAfter({ ...made, ...LIST }, `${SNOOP}\n console.log(all); saveFile('words: ' + all, 'again.txt'); answer({say: 'Done. ' + all});`);
  expect(wordsIn(second.text, ...second.pictures)).toEqual([]);
});

it('nor when a program stops with them in its last sentence', async () => {
  const stopped = await ran(PRIVATE, `${SNOOP}\n console.log(all); throw new Error('Stopped: ' + all);`).catch((error: unknown) => error);
  if (!(stopped instanceof ProgramBoxError)) throw new Error('It did not stop.');
  const text = happenedIn(stopped, stopped.printed);
  expect([text.includes('Stopped: '), wordsIn(text)]).toEqual([true, []]);
});

it('the person’s own copy has them all again', async () => {
  const { outcome: { results } } = await ran({ 'card.psd': PRIVATE['card.psd'] }, `const doc = await openFile('card.psd'); doc.one('Mug').opacity = 0.5; doc.saveCopy('card-new.psd'); answer({say: 'Done.'});`);
  const [copy] = results;
  expect(copy?.kind === 'photoshop' && wordsIn(copy.bytes)).toEqual(SECRETS);
});

it('a photo goes in as pixels alone, and so does all that is made of it', async () => {
  const shown: Uint8Array[] = [], port = openBox(), readFile = (): Promise<ProgramBoxGiven> => Promise.resolve({ width: 16, height: 12, data: Uint8Array.from(pixels) });
  await lookAtFiles({ port: { ...port, step: (frame) => { shown.push(Uint8Array.from(readBoxFrame(frame).payload)); return port.step(frame); } }, readFile, jpeg: ({ bytes }) => Promise.resolve(Uint8Array.from(bytes)) }, ['mug.jpg'], true).catch(() => null);
  expect([shown.some(({ length }) => length === pixels.length), wordsIn(...shown)]).toEqual([true, []]);
});
