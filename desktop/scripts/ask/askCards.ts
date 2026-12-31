/**
 * `cards`: a layered file, a list and the folder of a finished run come to a card for every row, in every size, its words still words. Only a photo that
 * is good or that a person accepted goes into one. The programs are this file's own and run in the closed box; no model is asked. First the box is asked
 * once which layer takes which column and how large the words stand in each size; then each row is a program of its own, so a run that was stopped goes on.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';

import { ProgramBoxError, type ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';
import { countNoun } from '@/lib/shell/copyFormat';

import { batchDigest } from '../../../scripts/catalogue/batchJournal';
import { shellQuote } from '../../../scripts/catalogue/storage';
import { pictureFor, readCardList, type CardList, type Found, type Row } from './askCardList';
import { openOut, saveResults, type Given } from './askFiles';
import type { AskBox, BoxJob, Counts, Hands, KeptIn, PhotoRow } from './askHands';
import { HIDDEN, openRecord, printOf, readRun, type AskRecord } from './askRecord';
import { tellRows } from './askRows';
import { readPhotos } from './askRun';
import { readJson, write } from './askSetFiles';
import { Sentence, type Asked } from './askWords';

/** Words whose letters come out smaller than this share of what they are in the layered file, laid out in that size, are to look at. The kit sets none below 0.6. */
const SMALL = 0.8;
/** Rows by whose cells the columns are told apart. */
const SAMPLE = 60;
/** So many of the longest words of a column, longer than those in the file, are known when a size is laid out: all cards of a list then get the same room, whichever is made first. */
const LONGEST = 3;
const NO_PICTURE = 'no picture of this name.png';

interface Pair { readonly layer: string; readonly column: string; readonly kind: 'words' | 'photo' | 'color' }
/** A number for each text layer, by its path; of a file that was made, how high its letters are. */
type Letters = Readonly<Record<string, number>>;
/** What the box said of the layered file, the list and the sizes. */
interface Looked { readonly pairs: readonly Pair[]; readonly unused: readonly string[]; /** By size, like 1080x1080. */ readonly letters: Readonly<Record<string, Letters>>; /** How many letters each text layer of the file has. */ readonly long: Letters; /** What was said of the file itself, and so of every card. */ readonly said: string }
interface Made { readonly names: readonly string[]; readonly wrong: readonly string[]; readonly said: string; readonly letters: Readonly<Record<string, Letters>> }

const LETTERS = 'const lettersIn = (doc) => Object.fromEntries(doc.all().filter((one) => one.kind === "text" && one.shown).map((one) => [one.path, one.fontSize]));';
/** Which column goes to which layer is the kit's own answer to a list. None of its photos is handed in, so nothing is made. */
const lookProgram = (card: string, rows: readonly Row[], sizes: readonly string[]): string => `${LETTERS}
const card = ${JSON.stringify(card)}, doc = await openFile(card), letters = { [doc.width + 'x' + doc.height]: lettersIn(doc) }, paths = {};
for (const one of doc.all()) (paths[one.name] ??= []).push(one.path);
${sizes.length ? `for (const name of (await layers(card).sizes(...${JSON.stringify(sizes)}).save('laid.psd')).names) { const one = await openFile(name); letters[one.width + 'x' + one.height] = lettersIn(one); }` : ''}
const { said } = await layers(card).each(${JSON.stringify(rows)}).save('{number}.jpg');
answer({ say: 'Looked.', value: { said, letters, paths, long: Object.fromEntries(doc.all().filter((one) => one.text !== null).map((one) => [one.path, one.text.length])) } });`;
/** `put`: the card itself first; the others hold the longest words of the list and no photo, so they give the layout its room and are not made. */
const cardProgram = (card: string, name: string, put: readonly Readonly<Record<string, string | null>>[], sizes: readonly string[]): string => `${LETTERS}
const put = ${JSON.stringify(put)}, called = (n) => (n === 1 ? ${JSON.stringify(name)} : 'room ' + n), letters = {};
const { names, said, wrong } = await layers(${JSON.stringify(card)}).each(put.map((_, n) => ({ n: String(n) })), (_, n) => put[n - 1])${sizes.length ? `.sizes(...${JSON.stringify(sizes)})` : ''}.say('§').save((_, n) => called(n) + '.psd', (_, n) => called(n) + '.jpg');
for (const name of names) if (name.endsWith('.psd')) letters[name] = lettersIn(await openFile(name));
answer({ say: 'Made.', value: { names, said, wrong, letters } });`;

const reasonOf = (error: ProgramBoxError): string => (error.detail || 'The box did not get it done.').replace(/^Error:\s*/u, '').replace(/^Nothing was saved, for /u, 'A card in ').split('\n')[0]!;
/** This Mac failed, and not the card. */
const isMac = ({ code }: ProgramBoxError): boolean => ['crashed', 'reply', 'busy', 'unavailable'].includes(code);
/** What a wrong thing is about, and why: `mug-1080x1080 (why)`. */
const partsOf = (wrong: string): { readonly of: string; readonly why: string } => { const at = wrong.indexOf(' ('); return { of: wrong.slice(0, at), why: wrong.slice(at + 2, -1) }; };

/** Read out of the one sentence in which the kit says which column went where. */
function lookedIn({ answer }: ProgramBoxOutcome, columns: readonly string[]): Looked {
  const { letters, long, paths, said } = answer!.value as Pick<Made, 'letters' | 'said'> & { readonly long: Letters; readonly paths: Readonly<Record<string, readonly string[]>> };
  const pairs = [...said.matchAll(/“([^”]+)” ← “([^”]+)”(?: \((photo|color)\))?/gu)].filter(([, , column]) => columns.includes(column!)).map(([, layer = '', column = '', kind]): Pair => {
    const [path, ...more] = paths[layer] ?? [];
    if (path === undefined || more.length) throw new Sentence(`Several layers of this file are called “${layer}”: ${[path, ...more].join(', ')}. Give the one that takes “${column}” a name of its own.`);
    return { layer: path, column, kind: kind === 'photo' || kind === 'color' ? kind : 'words' };
  });
  if (!pairs.some(({ kind }) => kind === 'photo')) throw new Sentence(`No column of the list names a photo for a layer of this file. Call a column like its layer, as “Photo”, and write the names of the photos in it. Columns: ${columns.join(', ')}. Layers: ${Object.keys(paths).join(', ')}.`);
  const own = said.split(/(?<=\.) /u).filter((one) => /^(?:Drawn here|In \d+x\d+) /u.test(one)).join(' ');
  return { pairs, unused: columns.filter((column) => !pairs.some((pair) => pair.column === column)), letters, long, said: own };
}

/** What speaks against a card that was made, or why it was not. */
function judged({ letters, names, said, wrong }: Made, name: string, looked: Looked): { readonly state: PhotoRow['state']; readonly why: string } {
  const sizeOf = (one: string): string => one.replace(/\.psd$/u, '').slice(name.length + 1), mine = wrong.map(partsOf).filter(({ of }) => of === name || (of.startsWith(`${name}-`) && /^\d+x\d+$/u.test(sizeOf(of))) || /^\d+x\d+$/u.test(of)), by = new Map<string, string[]>(), [only = ''] = Object.keys(looked.letters);
  for (const { of, why } of mine) by.set(why, [...by.get(why) ?? [], of === name ? '' : /^\d+x\d+$/u.test(of) ? of : sizeOf(of)]);
  const not = [...by].map(([why, sizes]) => (names.length ? `Not made in ${sizes.join(' and ')}: ${why}.` : `${why.charAt(0).toUpperCase()}${why.slice(1)}.`));
  if (!names.length) return { state: 'left', why: not.join(' ') || 'Nothing was made of it.' };
  const small = Object.entries(letters).flatMap(([file, all]) => { const size = sizeOf(file) || only; return Object.entries(all).flatMap(([layer, now]) => { const usual = looked.letters[size]?.[layer]; return usual !== undefined && now < usual * SMALL ? [`In ${size} the words of “${layer}” are long for their place: their letters are ${Math.round(now / usual * 100).toString()} % of their size in the layered file.`] : []; }); });
  // What the kit adds behind what it made: each of these sentences is about this card, or about the file.
  let rest = said.replace('§', '').replace(`Left out: ${wrong.filter((one) => !/^\d+x\d+ \(/u.test(one)).slice(0, 20).join('; ')}.`, '');
  for (const { of, why } of wrong.map(partsOf)) rest = rest.replace(`Not made in ${of}: ${why}.`, '');
  for (const one of looked.said ? looked.said.split(/(?<=\.) /u) : []) rest = rest.replace(one, '');
  rest = rest.replace('To look at: ', '').replaceAll(`${name}-`, 'In ').replaceAll(`${name}: `, '').replaceAll(/\s+/gu, ' ').trim();
  const why = [...not, ...small, rest].filter(Boolean).join(' ');
  return { state: why ? 'check' : 'good', why };
}

const isColor = (cell: string): boolean => /^#?(?:[0-9a-f]{3}|[0-9a-f]{6})$/iu.test(cell);
export async function askCards(asked: Extract<Asked, { is: 'cards' }>, { here, openBox, signal, told }: Hands): Promise<Counts> {
  const path = resolve(here, asked.card), card = basename(path), from = resolve(here, asked.photos), list = readCardList(resolve(here, asked.list)), { names, rows } = list;
  if (!existsSync(path)) throw new Sentence(`There is nothing at ${path}. After “cards” comes the layered file.`);
  if (!/\.ps[db]$/iu.test(card)) throw new Sentence(`${card} is no layered file. Give a Photoshop file, .psd or .psb, whose layers are named after the columns of the list.`);
  const { run } = readRun(from), bytes = new Uint8Array(readFileSync(path)), print = printOf(path), { sizes } = asked;
  if (run.asked.word === 'cards') throw new Sentence(`${from} holds cards. After --photos comes the folder of the run that made the photos for them.`);
  const out = openOut(resolve(here, asked.out), { folder: from, isWhole: true }), record = await openRecord(out, from, names, { word: 'cards', what: card, knobs: { card: print, sizes }, front: 3 }, 'code');
  try {
    const kept: KeptIn = { names: [card], read: (name) => (name === card ? { bytes } : null) }, photosOf = (all: readonly string[]): BoxJob => { const given: Given = { folder: from, names: all, left: [] }; return { given, photos: readPhotos(given), signal }; };
    const opened: { box: Promise<AskBox> | null } = { box: null }, inBox = async (program: string, job: BoxJob): Promise<ProgramBoxOutcome> => (await (opened.box ??= openBox())).run(program, job, undefined, kept, { front: 3 }), desk = mkdtempSync(join(tmpdir(), 'ask-cards-'));
    try {
      const looked = await lookAt({ card, list, print, sizes, file: join(out, HIDDEN, 'card.json'), run: (program) => inBox(program, { given: { folder: from, names: run.photos.map(({ name }) => name), left: [] }, photos: new Map(), signal }), photos: run.photos.map(({ name }) => name) });
      if (looked.unused.length) told.say(`Of the list no layer takes ${looked.unused.map((one) => `“${one}”`).join(', ')}. A column goes to the layer that is called like it.`);
      if (looked.said) told.say(looked.said);
      const photoColumns = looked.pairs.filter(({ kind }) => kind === 'photo'), longest = looked.pairs.filter(({ kind }) => kind === 'words').map(({ column, layer }) => ({ layer, words: [...new Set(rows.map((row) => row[column]!))].filter((one) => one.length > (looked.long[layer] ?? 0)).sort((a, b) => b.length - a.length || (a < b ? -1 : 1)).slice(0, LONGEST) }));
      const room = sizes.length ? Array.from({ length: LONGEST }, (_, n) => Object.fromEntries([...longest.flatMap(({ layer, words }) => (words[n] === undefined ? [] : [[layer, words[n]] as const])), [photoColumns[0]!.layer, NO_PICTURE] as const])) : [];
      let isNew = false;
      for (const [n, row] of rows.entries()) {
        if (signal.aborted) break;
        const name = names[n]!, found = photoColumns.map(({ column }) => pictureFor(row[column]!, run.photos, from)), files = found.flatMap((one) => ('file' in one ? [one.file] : [])), one: Omit<PhotoRow, 'files' | 'state' | 'why'> = { is: 'card', name, by: 'cards', cents: 0, print: batchDigest([row, room, found, files.map((file) => printOf(join(from, file)))]), ...(files[0] === undefined ? {} : { of: files[0] }) };
        if (await record.made(name, one.print)) continue;
        isNew = true;
        const none = whyNot(row, found, looked);
        if (none) { await record.add({ ...one, state: 'left', why: `${none}${before(record, name)}`, files: [] }); continue; }
        const put = Object.fromEntries(looked.pairs.map(({ column, kind, layer }) => [layer, kind === 'photo' ? files[photoColumns.findIndex((pair) => pair.layer === layer)]! : kind === 'color' ? `#${row[column]!.replace('#', '')}` : row[column]! || null]));
        try {
          const { answer, results } = await inBox(cardProgram(card, name, [put, ...room], sizes), photosOf([...new Set(files)])), made = answer!.value as Made, { state, why } = judged(made, name, looked);
          if (signal.aborted) break;
          await record.add({ ...one, state, why, files: (await saveResults(results, from, out, join(desk, n.toString()))).map((saved) => saved.name) });
        } catch (error) {
          if (signal.aborted) break;
          if (error instanceof Sentence) { await record.add({ ...one, state: 'left', why: error.message, files: [] }); continue; }
          if (!(error instanceof ProgramBoxError)) throw error;
          await record.add({ ...one, state: 'left', why: reasonOf(error), files: [] }, !isMac(error));
        }
      }
      const all = record.rows();
      if (signal.aborted) throw new Sentence(`Stopped. ${all.length.toString()} of ${countNoun(rows.length, 'card')} are done. The same command goes on, and nothing is made twice.`);
      if (!isNew) told.say('These very cards were made before, and they are still there: nothing is made twice.');
      const counts = tellRows(all, told, 'cards', shellQuote(asked.out), { looked: 'code' }), waits = run.photos.filter(({ state }) => state === 'check').length;
      if (waits) told.say(`${countNoun(waits, 'photo')} of that run ${waits === 1 ? 'waits' : 'wait'} for a person to look: npm run ask -- review --out ${shellQuote(asked.photos)} Then type this again, and the cards of the accepted ones are made.`);
      return counts;
    } finally { rmSync(desk, { recursive: true, force: true }); if (opened.box) (await opened.box.catch(() => null))?.close(); }
  } finally { await record.close(); }
}

/** Kept in the output folder: the same file, list and sizes are not looked at twice. */
async function lookAt({ card, file, list: { columns, rows }, photos, print, run, sizes }: { readonly card: string; readonly file: string; readonly list: CardList; readonly photos: readonly string[]; readonly print: string; readonly run: (program: string) => Promise<ProgramBoxOutcome>; readonly sizes: readonly string[] }): Promise<Looked> {
  const key = batchDigest([print, sizes, columns, rows.slice(0, SAMPLE), photos]), kept = readJson<{ readonly key: string; readonly looked: Looked }>(file);
  if (kept?.key === key) return kept.looked;
  try {
    const looked = lookedIn(await run(lookProgram(card, rows.slice(0, SAMPLE), sizes)), columns);
    write(file, JSON.stringify({ key, looked }));
    return looked;
  } catch (error) { throw error instanceof ProgramBoxError && error.code !== 'cancelled' ? new Sentence(`No card was made. ${reasonOf(error)}`) : error; }
}
/** Why no card is made of a row; '' where one can be. */
function whyNot(row: Row, found: readonly Found[], { pairs }: Looked): string {
  const none = found.find((one) => 'why' in one), color = pairs.find(({ column, kind }) => kind === 'color' && !isColor(row[column]!));
  return none ? none.why : color ? `The list has no color for “${color.layer}”: write it like #2f6b46.` : '';
}
/** A card that was made before its photo or its row changed is not taken away: nothing that lies there ever is. */
function before(record: AskRecord, name: string): string {
  const files = record.rows().find((row) => row.name === name)?.files ?? [];
  return files.length ? ` What was made for it before still lies there and is not to be used: ${files.join(', ')}.` : '';
}
