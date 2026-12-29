/** What a program made, compared with what was given by program and not by the writer's word: sentences, and one sheet of small pictures. */
import { readFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';

import type { ProgramBoxOutcome, ProgramBoxResult } from '@/lib/automation/generalImage/capability/programBox';

import { blankPicture, cut, resize, type Box, type Picture } from '../../src/codeBox/kit/pictures';
import { isSameBytes, signsInFile, signsInWords, type Signs } from '../../src/codeBox/kit/signs';
import { asPicture, beginningOf, drawn, filesIn, openHere, readGiven, sheetOf, smaller } from './wishFolder';

export interface CameOut { readonly words: string; readonly picture: Picture | null }

const MOST_SHOWN = 6, MOST_LINES = 24, UNSEEN = 2;
const stemOf = (name: string): string => basename(name, extname(name)).toLowerCase();
const isPhotoshop = (name: string): boolean => /\.ps[db]$/iu.test(name);

/** The given file a result comes from: the one whose name stands in its name, or the only one there is. */
export function sourceOf(result: string, given: readonly string[]): string | null {
  const like = given.filter((name) => isPhotoshop(name) === isPhotoshop(result)), words = ` ${stemOf(result).replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  const named = like.filter((name) => words.includes(` ${stemOf(name).replace(/[^\p{L}\p{N}]+/gu, ' ')} `));
  return named.length === 1 ? named[0]! : like.length === 1 ? like[0]! : null;
}

/** Light squares where a picture is clear, as everywhere in the app. */
export function onSquares(picture: Picture): Picture {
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

export interface Difference { readonly isSame: boolean; readonly words: string; /** Where, when it is a small part of the picture. */ readonly part: Box | null }
export function difference(before: Picture, after: Picture): Difference {
  const { height, width } = after, size = `${width.toString()}x${height.toString()}`;
  if (before.width !== width || before.height !== height) return { isSame: false, words: `${size}, before ${before.width.toString()}x${before.height.toString()}`, part: null };
  let left = width, top = height, right = 0, bottom = 0, count = 0, most = 0;
  for (let at = 0; at < after.data.length; at += 4) {
    let by = 0;
    for (let channel = 0; channel < 4; channel += 1) by = Math.max(by, Math.abs(before.data[at + channel]! - after.data[at + channel]!));
    most = Math.max(most, by);
    if (by <= UNSEEN) continue;
    const x = at / 4 % width, y = Math.floor(at / 4 / width);
    count += 1; left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
  }
  if (!count) return { isSame: true, words: `${size}, the picture ${most ? `looks the same (no value differs by more than ${most.toString()} of 255)` : 'is the same, pixel for pixel'}`, part: null };
  const share = count / width / height * 100, room = Math.max(16, Math.round(Math.max(right - left, bottom - top) * 0.6));
  const part = { left: Math.max(0, left - room), top: Math.max(0, top - room), right: Math.min(width, right + room), bottom: Math.min(height, bottom + room) };
  return {
    isSame: false,
    words: `${size}, ${share < 0.1 ? 'less than 0.1' : share.toFixed(1)} % of the pixels changed, by up to ${most.toString()} of 255, all inside left ${left.toString()}, top ${top.toString()}, right ${right.toString()}, bottom ${bottom.toString()}`,
    part: (part.right - part.left) * (part.bottom - part.top) < width * height * 0.3 ? part : null,
  };
}

/** Lines of two layer lists that are only in one of them. */
function layersThatDiffer(before: string, after: string): string {
  const left = before.split('\n'), fresh: string[] = [];
  for (const line of after.split('\n')) { const at = left.indexOf(line); if (at < 0) fresh.push(`+ ${line}`); else left.splice(at, 1); }
  const lines = [...left.map((line) => `- ${line}`), ...fresh];
  return lines.length ? `\n${lines.slice(0, MOST_LINES).join('\n')}${lines.length > MOST_LINES ? `\n(${(lines.length - MOST_LINES).toString()} more lines; doc.list gives all)` : ''}` : before === after ? ' no layer changed' : ` the same layers in another order, now:\n${after.split('\n').slice(0, MOST_LINES).join('\n')}`;
}

const SHOW = { show: ['place', 'text', 'fonts', 'color', 'look', 'effects'] } as const;
export async function pictureOf(result: ProgramBoxResult, folder: string, source: string | null): Promise<{ words: string; before: Picture | null; after: Picture | null; signs?: string[] }> {
  if (result.kind === 'picture') {
    const given = source === null ? null : readGiven(folder, source);
    return { words: '', before: given && 'data' in given ? asPicture(given.width, given.height, given.data) : null, after: asPicture(result.width, result.height, result.bytes) };
  }
  const now = await openHere('result.psd', () => result.bytes), old = source === null ? null : await openHere(source, () => readFileSync(join(folder, source))), after = drawn(now);
  return { words: `${old ? ` layers before (-) and now (+):${layersThatDiffer(old.list(SHOW), now.list(SHOW))}` : ` layers:\n${now.list(SHOW)}`}${after ? '' : '\nIt cannot be drawn here.'}`, before: old && drawn(old), after, signs: signsInFile(result.name, old, now) };
}

export async function whatCameOut(folder: string, { answer, printed, results }: ProgramBoxOutcome): Promise<CameOut> {
  const given = filesIn(folder), rows: string[] = [], same: Signs['same'][number][] = [], inFiles: string[] = [], shown: Picture[][] = [], alone = results.filter(({ kind }) => kind === 'picture' || kind === 'photoshop').length === 1, edge = alone ? 560 : 300;
  for (const result of results) {
    if (result.kind === 'move') { rows.push(`${result.from} is called ${result.name} now.`); continue; }
    if (result.kind === 'file') { rows.push(`${result.name}, new:\n${/\.(?:csv|txt|json|md)$/iu.test(result.name) ? beginningOf(new TextDecoder().decode(result.bytes)) : `${result.bytes.length.toString()} bytes, not shown here`}`); continue; }
    if (result.kind === 'layer') { rows.push(`A new layer “${result.name}” in the open picture.`); continue; }
    const source = sourceOf(result.name, given), { after, before, signs = [], words } = await pictureOf(result, folder, source), change = before && after ? difference(before, after) : null;
    // A Photoshop file nobody changed is written back byte for byte, whatever its new name; a picture has no bytes yet.
    const from = result.kind === 'photoshop' ? given.find((name) => isPhotoshop(name) && isSameBytes(result.bytes, readFileSync(join(folder, name)))) : change?.isSame && extname(source!).toLowerCase() === extname(result.name).toLowerCase() ? source : null;
    if (from) same.push({ name: result.name, from });
    inFiles.push(...signs);
    const size = after ? `${after.width.toString()}x${after.height.toString()}` : '', empty = after ? clearShare(after) : '';
    let seen = '';
    if (after && shown.length < MOST_SHOWN) {
      const close = (picture: Picture): Picture => { const box = cut(picture, change!.part), by = Math.min(4, edge / Math.max(box.width, box.height)); return onSquares(resize(box, { width: Math.max(1, Math.round(box.width * by)) })); };
      shown.push([...(before ? [onSquares(smaller(before, edge))] : []), onSquares(smaller(after, edge)), ...(change?.part ? [close(before!), close(after)] : [])]);
      seen = ` On the sheet: ${before ? 'before, now' : 'now'}${change?.part ? ', then the changed part of both, close' : ''}.`;
    }
    rows.push(`${result.name}, new${source ? `, from ${source}` : ''}: ${change ? change.words : size}${empty}.${seen}${words}`);
  }
  const touched = new Set(results.flatMap((one) => (one.kind === 'move' ? [one.from] : one.kind === 'layer' ? [] : [sourceOf(one.name, given)]))), left = given.filter((name) => !touched.has(name));
  if (results.length && left.length) rows.push(`Nothing new was made of: ${left.join(', ')}.`);
  const made = results.filter(({ kind }) => kind === 'picture' || kind === 'photoshop').length;
  if (same.length || inFiles.length) rows.push(signsInWords({ same, made, inFiles }));
  const across = Math.max(...shown.map(({ length }) => length), 0), wide = alone ? 2 : across > 2 ? 4 : Math.max(1, across), blank = blankPicture(1, 1);
  // Several results: each begins a row of its own, unless all of them are single pictures.
  const cells = alone || across === 1 ? shown.flat() : shown.flatMap((row) => [...row, ...Array.from({ length: wide - row.length }, () => blank)]);
  return {
    words: [
      answer ? `It ran to its end. It answered ${JSON.stringify(answer)}.` : 'It ended without `answer`, so nothing it made is kept.',
      printed ? `It printed:\n${printed}` : '',
      results.length ? `What came out, compared by program with what was given${shown.length ? `, one after the other on the sheet${shown.length < results.length ? ` (the first ${shown.length.toString()} pictures; for others, look with a program that saves a small sheet of them and gives no answer)` : ''}` : ''}:\n${rows.join('\n')}` : 'It made no file and changed nothing.',
    ].filter(Boolean).join('\n'),
    picture: cells.length ? sheetOf(cells, edge, across === 1 && !alone ? 4 : wide) : null,
  };
}
