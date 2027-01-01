/** What a program wrote (its prints, its note, the names of its files) before it reaches a terminal or a model: only what can be seen, and no place of this Mac. */
import { realpathSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { basename, dirname } from 'node:path';

import { withoutKeys } from './askKey';

/** A color, a move of the cursor, a cleared line. */
const ESCAPE = /(?:\u001b\[|\u009b)[0-?]*[ -/]*[@-~]/gu;
/** Control signs, signs that turn the order of letters about, and halves of a sign. Two of their kind join letters in some scripts. */
const UNSEEN = /(?![\n\t\u200c\u200d])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/gu, MOST_LINE = 4000, MOST_LINE_SENT = 7000, END = 900;
function seen(text: string, most: number): string {
  const plain = text.replace(ESCAPE, '').replace(/\r\n?/gu, '\n').replace(UNSEEN, '');
  return plain.split('\n').map((line) => (line.length <= most ? line : `${line.slice(0, most - END)} … ${(line.length - most).toString()} letters left out … ${line.slice(-END)}`)).join('\n');
}
/** All that this command writes to a terminal goes through here. What would write over a line begins a new one. */
export const forTerminal = (text: string): string => withoutKeys(seen(text, MOST_LINE).replaceAll('\t', ' '));
/** A row for a program: its values stay what they are, and no sign in it does anything to a terminal. */
export const rowText = (row: object): string => withoutKeys(JSON.stringify(row).replace(UNSEEN, (sign) => [...Array(sign.length).keys()].map((at) => `\\u${sign.charCodeAt(at).toString(16).padStart(4, '0')}`).join('')));

const SOME = 'a folder', MOST_WORDS = 6, PART = String.raw`[^\s/"'\x60<>|:;,()\[\]]+`;
const ROOT = String.raw`(?:/(?:Users|Volumes|private|var|tmp|home|opt|Library|Applications|System|usr)|~)/`;
const QUOTED = new RegExp(String.raw`(["'\x60])((?:file://)?${ROOT}[^\n]*?)\1`, 'gu'), BARE = new RegExp(String.raw`(?<![\w.~/-])(?:file://)?${ROOT}(?:${PART}(?: ${PART}){0,${MOST_WORDS.toString()}}/+)*(?:${PART})?`, 'gu');
/** Of a path the name of its file, and of a folder nothing. */
function nameIn(path: string): string {
  const parts = path.replace(/^file:\/\//u, '').split('/').filter(Boolean), last = parts.at(-1) ?? '';
  let name = last;
  if (path.startsWith('file:')) try { name = decodeURIComponent(last); } catch { /* Then it stays as it is. */ }
  return parts.length > (path.startsWith('~') ? 1 : 2) && /.\.\w{1,5}$/u.test(last) ? name : SOME;
}
const real = (path: string): string => { try { return realpathSync.native(path); } catch { return path; } }, literal = (text: string): string => text.replace(/[$()*+.?[\\\]^{|}]/gu, String.raw`\$&`);

/** Long prints are cut in the middle, and that can be in the middle of a path: then a line begins with the end of `folder`. */
function withoutTail(line: string, folder: string): string {
  const whole = `${folder}/`, tail = `${basename(folder)}/`;
  for (let end = Math.min(whole.length, line.length); end > tail.length; end -= 1) if (line.slice(end - tail.length, end) === tail && whole.endsWith(line.slice(0, end))) return line.slice(end);
  return line;
}
/** `folders`: those whose places a program can know or a sentence can name. Of what lies in them the way from there is left. */
export function withoutPlaces(text: string, folders: readonly string[]): string {
  const asWritten = (all: readonly string[]): readonly string[] => [...new Set(all.flatMap((one) => [one, real(one)]).flatMap((one) => [one, one.normalize('NFC'), one.normalize('NFD')]))].filter((one) => one.split('/').length > 2).sort((a, b) => b.length - a.length), known = asWritten(folders);
  let said = text;
  for (const one of known) {
    said = said.replaceAll(`${one}/`, '');
    if (said.includes(`${basename(one)}/`)) said = said.split('\n').map((line) => withoutTail(line, one)).join('\n');
  }
  const above = new Set([...known, ...asWritten([homedir()])].flatMap((one) => { const all: string[] = []; for (let at = one; at.split('/').length > 2; at = dirname(at)) all.push(at); return all; }));
  for (const one of [...above].sort((a, b) => b.length - a.length)) said = said.replace(new RegExp(`${literal(one)}(?![\\w/-]|\\.\\w)`, 'gu'), SOME);
  said = said.replace(QUOTED, (_, quote: string, path: string) => `${quote}${nameIn(path)}${quote}`).replace(BARE, nameIn);
  const mac = hostname();
  return /[.-]/u.test(mac) ? [mac, mac.replace(/\.local$/u, '')].reduce((left, name) => left.replaceAll(name, 'this Mac'), said) : said;
}
/** All words that go to a model for a program go through here. Tabs stay, for tables and code have them. */
export const forModel = (text: string, folders: readonly string[]): string => withoutPlaces(seen(text, MOST_LINE_SENT), folders);
