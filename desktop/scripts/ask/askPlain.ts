/** What a program wrote (its prints, its note, the names of its files) before it reaches a terminal or a model: only what can be seen, and no place of this Mac. */
import { realpathSync } from 'node:fs';
import { homedir, hostname, tmpdir } from 'node:os';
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

const SYSTEM = /^\/(?:System|Library|usr|opt|bin)\//u, real = (path: string): string => { try { return realpathSync.native(path); } catch { return path; } }, literal = (text: string): string => text.replace(/[$()*+.?[\\\]^{|}]/gu, String.raw`\$&`);
/** As a program can print it: in both ways of writing letters, in a web address, and in JSON. The longest first, and none that is no more than a folder of the system. */
const formsOf = (paths: readonly string[]): readonly string[] => [...new Set(paths.flatMap((one) => [one, real(one)]).flatMap((one) => [one.normalize('NFC'), one.normalize('NFD')]).flatMap((one) => [one, one.split('/').map(encodeURIComponent).join('/'), one.replace(/[^\u0000-\u007f]/g, (sign) => `\\u${sign.charCodeAt(0).toString(16).padStart(4, '0')}`)]))].filter((one) => one.split('/').length > 2 && !SYSTEM.test(one)).sort((a, b) => b.length - a.length);
const aboveOf = (path: string): readonly string[] => (path.split('/').length > 3 ? [dirname(path), ...aboveOf(dirname(path))] : []);

/** Long prints are cut in the middle, and that can be in the middle of a path: then a line begins with the end of `folder`. */
function withoutTail(line: string, folder: string): string {
  const whole = `${folder}/`, tail = `${basename(folder)}/`;
  for (let end = Math.min(whole.length, line.length); end > tail.length; end -= 1) if (line.slice(end - tail.length, end) === tail && whole.endsWith(line.slice(0, end))) return line.slice(end);
  return line;
}
/**
 * For what a program printed and what this side says of it. `folders`: those whose places a program can know. Each is found by the whole of its real path and by nothing that only looks
 * like one: of what lies in them the way from there is left, what else lies in the person's home begins with `~`, and the folders of the system stay, for code has to name them.
 */
export function withoutPlaces(text: string, folders: readonly string[]): string {
  const known = formsOf(folders), homes = formsOf([homedir()]), AFTER = String.raw`(?![\w/-]|\.\w)`;
  let said = text;
  for (const one of [...known, ...homes]) if (said.includes(`${basename(one)}/`)) said = said.split('\n').map((line) => withoutTail(line, one)).join('\n');
  for (const one of known) said = said.replaceAll(`${one}/`, '');
  for (const one of formsOf([...folders, ...folders.flatMap((folder) => [folder, real(folder)]).flatMap(aboveOf)]).filter((folder) => !homes.some((home) => home === folder || home.startsWith(`${folder}/`)))) said = said.replace(new RegExp(literal(one) + AFTER, 'gu'), 'a folder');
  for (const [all, name] of [[formsOf([tmpdir()]), 'tmp'], [homes, '~']] as const) for (const one of all) said = said.replace(new RegExp(String.raw`${literal(one)}(?=/|${AFTER})`, 'gu'), name);
  // A name without an ending may be any word.
  const mac = hostname();
  return /.\../u.test(mac) ? said.replace(new RegExp(String.raw`(?<![\w.-])${literal(mac)}(?![\w-]|\.\w)`, 'gu'), 'this-mac.local') : said;
}
/** A path that somebody typed, where it is one of this Mac. */
export const namesPlace = (words: string): boolean => /(?:^|[\s"'\u201c\u2018(=:,])(?:file:\/\/)?(?:~|\/(?:Users|Volumes|private|home|tmp|var))\/\S/u.test(words);

/** What is in the words that go to a model and is not this side's: it goes as it is. `answers`: all that the model wrote so far; `texts`: the files of words. */
export interface Own { readonly answers: readonly string[]; readonly folders: readonly string[]; readonly texts: readonly { readonly name: string; readonly text: string }[]; readonly wish: string }
type Stretch = readonly [from: number, to: number];
function* all(words: string, lead: string): Generator<number> { for (let at = words.indexOf(lead); at >= 0; at = words.indexOf(lead, at + 1)) yield at + lead.length; }
function ownIn(words: string, { answers, texts, wish }: Own): readonly Stretch[] {
  const found: Stretch[] = [], keep = (at: number, text: string): void => { let many = 0; while (many < text.length && words[at + many] === text[many]) many += 1; if (many) found.push([at, at + many]); };
  for (const [lead, text] of [['The wish:\n', wish], ['The wish: ', JSON.stringify(wish)]] as const) for (const at of all(words, lead)) if (words.startsWith(text, at)) keep(at, text);
  for (const { name, text } of texts) for (const at of all(words, `Given: ${name}, in ../given`)) { const from = words.indexOf(':\n', at); if (from >= 0) keep(from + 2, text); }
  // Code that is sent back is the code that ran. A program can print such a block, too: then it is none that the model wrote.
  for (const block of words.matchAll(/```python\n([\s\S]*?)\n```/gu)) { const code = block[1]!, at = block.index + '```python\n'.length; if (answers.some((one) => one.includes(code) || one.includes(code.replace(/^.*\n/u, '')))) found.push([at, at + code.length]); }
  return found.sort(([a], [b]) => a - b);
}
/** All words that go to a model for a program go through here. Tabs stay, for tables and code have them. */
export function forModel(words: string, own: Own): string {
  const plain = (text: string): string => withoutPlaces(seen(text, MOST_LINE_SENT), own.folders);
  let said = '', at = 0;
  for (const [from, to] of ownIn(words, own)) { if (to <= at) continue; said += plain(words.slice(at, Math.max(at, from))) + words.slice(Math.max(at, from), to); at = to; }
  return said + plain(words.slice(at));
}
