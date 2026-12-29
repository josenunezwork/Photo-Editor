/** What a program made, compared with what was given by program and not by the writer's word: sentences, and one sheet of small pictures. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ProgramBoxOutcome, ProgramBoxResult } from '@/lib/automation/generalImage/capability/programBox';

import { blankPicture, cut, resize, type Box, type Picture } from '../../src/codeBox/kit/pictures';
import { groupsOf, MANY, MOST_SEEN, movesInWords, namesOf, numberedSheets, numbersFor, smallOf, spread, type Numbered } from './manyFiles';
import { asPicture, beginningOf, drawn, filesIn, isPicture, openHere, readGiven, sheetOf, smaller, sourceOf } from './wishFolder';

export interface CameOut { readonly words: string; readonly pictures: readonly Picture[] }

const MOST_SHOWN = 6, MOST_LINES = 24, UNSEEN = 2;
/** Of many results so many are told and shown one by one; a sheet that a program made to look at is shown as large as this. */
const ONE_BY_ONE = 3, SHEETS_TO_LOOK_AT = 6, LOOK = 1000, ON_THE_SHEET = 40;
/** Light squares where a picture is clear, as everywhere in the app. */
function onSquares(picture: Picture): Picture {
  const out = blankPicture(picture.width, picture.height);
  for (let at = 0; at < out.data.length; at += 4) {
    const x = at / 4 % picture.width, y = Math.floor(at / 4 / picture.width), ground = (Math.floor(x / 10) + Math.floor(y / 10)) % 2 ? 214 : 240, a = picture.data[at + 3]! / 255;
    for (let channel = 0; channel < 3; channel += 1) out.data[at + channel] = picture.data[at + channel]! * a + ground * (1 - a);
    out.data[at + 3] = 255;
  }
  return out;
}

/** Said when little of a picture is painted: small in the sheet, an empty one looks like a finished one. */
function clearShare({ data }: Picture): string {
  let clear = 0;
  for (let at = 3; at < data.length; at += 4) if (data[at]! < 8) clear += 1;
  const share = clear / (data.length / 4);
  return share > 0.6 ? `, ${Math.floor(share * 100).toString()} % of it is clear and empty` : '';
}

interface Difference { readonly words: string; /** Where, when it is a small part of the picture. */ readonly part: Box | null }
function difference(before: Picture, after: Picture): Difference {
  const { height, width } = after, size = `${width.toString()}x${height.toString()}`;
  if (before.width !== width || before.height !== height) return { words: `${size}, before ${before.width.toString()}x${before.height.toString()}`, part: null };
  let left = width, top = height, right = 0, bottom = 0, count = 0, most = 0;
  for (let at = 0; at < after.data.length; at += 4) {
    let by = 0;
    for (let channel = 0; channel < 4; channel += 1) by = Math.max(by, Math.abs(before.data[at + channel]! - after.data[at + channel]!));
    most = Math.max(most, by);
    if (by <= UNSEEN) continue;
    const x = at / 4 % width, y = Math.floor(at / 4 / width);
    count += 1; left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
  }
  if (!count) return { words: `${size}, the picture ${most ? `looks the same (no value differs by more than ${most.toString()} of 255)` : 'is the same, pixel for pixel'}`, part: null };
  const share = count / width / height * 100, room = Math.max(16, Math.round(Math.max(right - left, bottom - top) * 0.6));
  const part = { left: Math.max(0, left - room), top: Math.max(0, top - room), right: Math.min(width, right + room), bottom: Math.min(height, bottom + room) };
  return {
    words: `${size}, ${share < 0.1 ? 'less than 0.1' : share.toFixed(1)} % of the pixels changed, by up to ${most.toString()} of 255, all inside left ${left.toString()}, top ${top.toString()}, right ${right.toString()}, bottom ${bottom.toString()}`,
    part: (part.right - part.left) * (part.bottom - part.top) < width * height * 0.3 ? part : null,
  };
}

/** Lines of two layer lists that are only in one of them. */
function layersThatDiffer(before: string, after: string): string {
  const left = before.split('\n'), fresh: string[] = [];
  for (const line of after.split('\n')) { const at = left.indexOf(line); if (at < 0) fresh.push(`+ ${line}`); else left.splice(at, 1); }
  const lines = [...left.map((line) => `- ${line}`), ...fresh];
  return lines.length ? `\n${lines.slice(0, MOST_LINES).join('\n')}${lines.length > MOST_LINES ? `\n(${(lines.length - MOST_LINES).toString()} more lines; doc.list gives all)` : ''}` : ' no layer changed';
}

const SHOW = { show: ['place', 'text', 'fonts', 'color', 'look', 'effects'] } as const;
async function pictureOf(result: ProgramBoxResult, folder: string, source: string | null): Promise<{ words: string; before: Picture | null; after: Picture | null }> {
  if (result.kind === 'picture') {
    const given = source === null ? null : readGiven(folder, source);
    return { words: '', before: given && 'data' in given ? asPicture(given.width, given.height, given.data) : null, after: asPicture(result.width, result.height, result.bytes) };
  }
  const now = await openHere('result.psd', () => result.bytes), old = source === null ? null : await openHere(source, () => readFileSync(join(folder, source))), after = drawn(now);
  return { words: `${old ? ` layers before (-) and now (+):${layersThatDiffer(old.list(SHOW), now.list(SHOW))}` : ` layers:\n${now.list(SHOW)}`}${after ? '' : '\nIt cannot be drawn here.'}`, before: old && drawn(old), after };
}

/** Many results: those of the same size, or with the same change, as a group; the odd ones whole; and a sheet of them, small. */
async function inGroups(results: readonly ProgramBoxResult[], folder: string, given: readonly string[]): Promise<{ rows: string[]; pictures: Picture[] }> {
  const all: { readonly name: string; readonly key: string; readonly words: string; readonly picture: Picture }[] = [];
  for (const result of results) {
    if (result.kind !== 'picture' && result.kind !== 'photoshop') continue;
    const { after, words } = await pictureOf(result, folder, result.kind === 'photoshop' ? sourceOf(result.name, given) : null), size = after ? `${after.width.toString()}x${after.height.toString()}${clearShare(after) ? ', mostly clear and empty' : ''}` : 'cannot be drawn here';
    const ending = `, ${result.name.split('.').at(-1)!.toLowerCase()}`;
    all.push({ name: result.name, key: `${size}${ending}${words.replace(/\d+/gu, '#')}`, words: `${size}${ending}${words}`, picture: after ? smallOf(onSquares(smallOf(after))) : blankPicture(1, 1) });
  }
  const shown = spread(all, ON_THE_SHEET), number = new Map(shown.map((one, index) => [one, index + 1]));
  const rows = groupsOf(all, ({ key }) => key).map(([, some]) => (some.length === 1 ? `${some[0]!.name}: ${some[0]!.words}` : `${some.length.toString()} more alike, each ${some[0]!.words}\n  They are: ${namesOf(some.map(({ name }) => name), 400)}`));
  return {
    // Every group is named; of very many odd ones only the first are told whole.
    rows: [...rows.slice(0, MANY), ...(rows.length > MANY ? [`${(rows.length - MANY).toString()} more results, each with a change of its own; look at them with a program that prints what you doubt.`] : []), `On the last sheet, ${shown.length < all.length ? `${shown.length.toString()} of these ${all.length.toString()}, from the darkest to the lightest` : 'these'}: ${shown.map((one) => `${number.get(one)!.toString()} ${one.name}`).join(', ')}.`],
    pictures: numberedSheets(shown.map((one) => ({ number: number.get(one)!, picture: one.picture })), sheetOf),
  };
}

/** Many pictures sorted into folders: a sheet for each folder, with the numbers they had, so that one in the wrong place stands out. */
async function foldersSeen(results: readonly ProgramBoxResult[], folder: string, given: readonly string[]): Promise<{ name: string; picture: Picture }[]> {
  const moves = results.flatMap((one) => (one.kind === 'move' && one.name.includes('/') ? [{ from: one.from, to: one.name.split('/').slice(0, -1).join('/') }] : []));
  if (moves.length <= MANY || moves.length > MOST_SEEN) return [];
  const sheets: { name: string; picture: Picture }[] = [];
  for (const [name, some] of groupsOf(moves, ({ to }) => to)) {
    const cells: Numbered[] = [], { of } = numbersFor(given, isPicture);
    for (const { from } of some) {
      const photo = readGiven(folder, from);
      if (photo && 'data' in photo) cells.push({ number: of.get(from)!, picture: smallOf(asPicture(photo.width, photo.height, photo.data)) });
    }
    sheets.push(...numberedSheets(cells, sheetOf).map((picture) => ({ name, picture })));
  }
  return sheets;
}

export async function whatCameOut(folder: string, { answer, printed, results }: ProgramBoxOutcome): Promise<CameOut> {
  const given = filesIn(folder), rows: string[] = [], shown: Picture[][] = [], alone = results.filter(({ kind }) => kind === 'picture' || kind === 'photoshop').length === 1, edge = alone ? 560 : 300;
  const made = results.filter(({ kind }) => kind === 'picture' || kind === 'photoshop'), isLook = !answer && made.length > 0 && made.length <= SHEETS_TO_LOOK_AT && made.every((one) => one.kind === 'picture' && sourceOf(one.name, given) === null);
  /** Pictures the program saved only to look at them. */
  const looks: Picture[] = [], many = new Set<ProgramBoxResult>(made.length > MANY ? made.slice(ONE_BY_ONE) : []);
  rows.push(...movesInWords(results.flatMap((one) => (one.kind === 'move' ? [one] : []))));
  for (const result of results) {
    if (result.kind === 'move' || many.has(result)) continue;
    if (isLook && result.kind === 'picture') {
      looks.push(onSquares(smaller(asPicture(result.width, result.height, result.bytes), LOOK)));
      rows.push(`${result.name}: ${result.width.toString()}x${result.height.toString()}, shown${Math.max(result.width, result.height) > LOOK ? ` at ${LOOK.toString()} pixels` : ' as large as it is'}.`);
      continue;
    }
    if (result.kind === 'file') { rows.push(`${result.name}, new:\n${/\.(?:csv|txt|json|md)$/iu.test(result.name) ? beginningOf(new TextDecoder().decode(result.bytes)) : `${result.bytes.length.toString()} bytes, not shown here`}`); continue; }
    if (result.kind === 'layer') { rows.push(`A new layer “${result.name}” in the open picture.`); continue; }
    const source = sourceOf(result.name, given), { after, before, words } = await pictureOf(result, folder, source), change = before && after ? difference(before, after) : null;
    const size = after ? `${after.width.toString()}x${after.height.toString()}` : '', empty = after ? clearShare(after) : '';
    let seen = '';
    if (after && shown.length < MOST_SHOWN) {
      const close = (picture: Picture): Picture => { const box = cut(picture, change!.part), by = Math.min(4, edge / Math.max(box.width, box.height)); return onSquares(resize(box, { width: Math.max(1, Math.round(box.width * by)) })); };
      shown.push([...(before ? [onSquares(smaller(before, edge))] : []), onSquares(smaller(after, edge)), ...(change?.part ? [close(before!), close(after)] : [])]);
      seen = ` On the sheet: ${before ? 'before, now' : 'now'}${change?.part ? ', then the changed part of both, close' : ''}.`;
    }
    rows.push(`${result.name}, new${source ? `, from ${source}` : ''}: ${change ? change.words : size}${empty}.${seen}${words}`);
  }
  const sorted = await foldersSeen(results, folder, given);
  if (sorted.length) rows.push(`The last ${sorted.length === 1 ? 'picture shows' : `${sorted.length.toString()} pictures show`} the folders as they are now, a sheet or more for each (${sorted.map(({ name }) => name).join(', ')}): does each picture belong with the others of its folder?`);
  const others = many.size ? await inGroups([...many], folder, given) : null;
  rows.push(...others?.rows ?? []);
  const touched = new Set(results.flatMap((one) => (one.kind === 'move' ? [one.from] : one.kind === 'layer' ? [] : [sourceOf(one.name, given)]))), left = given.filter((name) => !touched.has(name));
  if (results.length && left.length) rows.push(`Nothing new was made of (${left.length.toString()}): ${namesOf(left, 200)}.`);
  const across = Math.max(...shown.map(({ length }) => length), 0), wide = alone ? 2 : across > 2 ? 4 : Math.max(1, across), blank = blankPicture(1, 1);
  // Several results: each begins a row of its own, unless all of them are single pictures.
  const cells = alone || across === 1 ? shown.flat() : shown.flatMap((row) => [...row, ...Array.from({ length: wide - row.length }, () => blank)]);
  return {
    words: [
      answer ? `It ran to its end. It answered ${JSON.stringify(answer)}.` : 'It ended without `answer`, so nothing it made is kept.',
      printed ? `It printed:\n${printed}` : '',
      results.length ? `What came out, compared by program with what was given${shown.length && !others ? `, one after the other on the sheet${shown.length < results.length ? ` (the first ${shown.length.toString()} pictures; for others, look with a program that saves a small sheet of them and gives no answer)` : ''}` : ''}:\n${rows.join('\n')}` : 'It made no file and changed nothing.',
    ].filter(Boolean).join('\n'),
    pictures: [...looks, ...(cells.length ? [sheetOf(cells, edge, across === 1 && !alone ? 4 : wide)] : []), ...others?.pictures ?? [], ...sorted.map(({ picture }) => picture)],
  };
}
