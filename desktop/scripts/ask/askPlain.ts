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
const hex = (code: number, many: number): string => code.toString(16).padStart(many, '0'), webName = (part: string): string => encodeURIComponent(part).replace(/[!'()*]/gu, (sign) => `%${hex(sign.charCodeAt(0), 2)}`);
/** A name as Python prints it: as it is, in a web address (three ways), by `ascii()`, in JSON, and as bytes. */
const SPELLED: readonly ((name: string) => string)[] = [
  (name) => name, encodeURIComponent, webName, (name) => webName(name).replaceAll('%20', '+'),
  (name) => name.replace(/[^\u0000-\u007f]/gu, (sign) => { const code = sign.codePointAt(0)!; return code < 0x100 ? `\\x${hex(code, 2)}` : code < 0x1_0000 ? `\\u${hex(code, 4)}` : `\\U${hex(code, 8)}`; }),
  (name) => name.replace(/[^\u0000-\u007f]/g, (unit) => `\\u${hex(unit.charCodeAt(0), 4)}`), (name) => name.replace(/[^\u0000-\u007f]+/gu, (signs) => [...Buffer.from(signs)].map((byte) => `\\x${hex(byte, 2)}`).join('')),
];
/** Between two names of a path: a stroke; what `p.parts` prints; a new line. */
const BETWEEN = [String.raw`(?:/|%2F)`, String.raw`['"], ?b?['"]`, String.raw`[ \t]*\n[ \t]*`] as const, LETTER = String.raw`[\p{L}\p{N}_%\\-]`, AFTER = String.raw`(?!${LETTER}|\.[\p{L}\p{N}])`;
/** One name of a path in all its spellings. */
const spelled = (name: string): string => `(?:${[...new Set((['NFC', 'NFD'] as const).flatMap((form) => [name, name.replace(/['"\\]/gu, String.raw`\$&`)].flatMap((one) => SPELLED.map((spell) => literal(spell(one.normalize(form)))))))].join('|')})`;
/** What finds this path, in capitals or not, with or without what stands before its name number `from`. */
function waysOf(path: string, from: number): readonly { readonly between: string; readonly way: string }[] {
  const names = path.split('/').filter(Boolean).map(spelled), first = Math.max(0, Math.min(from, names.length - 2));
  return BETWEEN.map((between) => ({ between, way: String.raw`(?:/|%2F|(?<!${LETTER}))${names.slice(0, first).reduce((before, name) => `(?:${before}${name}${between})?`, '')}${names.slice(first).join(between)}` }));
}
const aboveOf = (path: string): readonly string[] => (path.split('/').length > 3 ? [dirname(path), ...aboveOf(dirname(path))] : []), isAbove = (folder: string, path: string): boolean => path === folder || path.startsWith(`${folder}/`);

/** Long prints are cut in the middle, and that can be in the middle of a path: then a line begins with the end of `folder`. */
function withoutTail(line: string, folder: string, name: string): string {
  const whole = `${folder}/`, tail = `${basename(folder)}/`;
  for (let end = Math.min(whole.length, line.length); end > tail.length; end -= 1) if (line.slice(end - tail.length, end) === tail && whole.endsWith(line.slice(0, end))) return name + line.slice(end);
  return line;
}
/**
 * For what a program printed and what this side says of it. `folders`: those whose places a program can know. They and the folders above them are found by the whole of their real path and
 * by nothing that only looks like one: of what lies in them the way from there is left, what else lies in the person's home begins with `~`, and the folders of the system stay, for code
 * has to name them. It knows the usual ways to print a path. A program can always find another one, so nobody may be promised that none gets through.
 */
export function withoutPlaces(text: string, folders: readonly string[]): string {
  const homes = [homedir(), real(homedir())], tmps = [tmpdir(), real(tmpdir())], reals = folders.map(real);
  const placesOf = (own: readonly string[]): readonly string[] => [...own, ...own.flatMap(aboveOf)].filter((one) => one.split('/').length > 2 && !SYSTEM.test(one) && !/^\/(?:private\/)?(?:var|tmp)$/u.test(one) && ![...homes, ...tmps].some((other) => isAbove(one, other))).sort((a, b) => b.length - a.length);
  // A program sees the real path. That of a link to it can have the same end, and would cut out the middle.
  const known = [...new Set([...placesOf(reals), ...placesOf(folders)])];
  let said = text;
  for (const [all, name] of [[known, ''], [homes, '~/']] as const) for (const one of all) if (said.includes(`${basename(one)}/`)) said = said.split('\n').map((line) => withoutTail(line, one, name)).join('\n');
  // The folder of a run is known by its own two names, whatever stands before them.
  for (const isWhole of [true, false]) for (const one of known) for (const { between, way } of waysOf(one, isWhole ? 0 : one.endsWith('/.ask/python') ? Infinity : 1)) said = said.replace(new RegExp(`${way}(?:(${between})|${AFTER})`, 'giu'), (_, more?: string) => (more === undefined ? 'a folder' : ''));
  for (const [all, name] of [[tmps, 'tmp'], [homes, '~']] as const) for (const one of all.filter((path) => path.split('/').length > 2)) for (const { between, way } of waysOf(one, 0)) said = said.replace(new RegExp(`${way}(?=${between}|${AFTER})`, 'giu'), name);
  // A name without an ending may be any word.
  const mac = hostname();
  return /.\../u.test(mac) ? said.replace(new RegExp(String.raw`(?<![\w.-])${literal(mac)}(?![\w-]|\.\w)`, 'gu'), 'this-mac.local') : said;
}
/** A path that somebody wrote, where it is one of this Mac. */
export const namesPlace = (words: string): boolean => /(?:^|[\s"'\u201c\u2018([{<>=:,;|])(?:file:\/\/)?(?:~|\/(?:Users|Volumes|private|home|tmp|var))\/\S/u.test(words);

/** What is in the words that go to a model and is not this side's: it goes as it is. `answers`: all that the model wrote so far; `texts`: the files of words. */
export interface Own { readonly answers: readonly string[]; readonly folders: readonly string[]; readonly texts: readonly { readonly name: string; readonly text: string }[]; readonly wish: string }
const STAGE = /^# ?stage\s*:/iu;
type Stretch = readonly [from: number, to: number];
function* all(words: string, lead: string): Generator<number> { for (let at = words.indexOf(lead); at >= 0; at = words.indexOf(lead, at + 1)) yield at + lead.length; }
function ownIn(words: string, { answers, texts, wish }: Own): readonly Stretch[] {
  const found: Stretch[] = [], keep = (at: number, text: string): void => { let many = 0; while (many < text.length && words[at + many] === text[many]) many += 1; if (many) found.push([at, at + many]); };
  for (const [lead, text] of [['The wish:\n', wish], ['The wish: ', JSON.stringify(wish)]] as const) for (const at of all(words, lead)) if (words.startsWith(text, at)) keep(at, text);
  for (const { name, text } of texts) for (const at of all(words, `Given: ${name}, in ../given`)) { const from = words.indexOf(':\n', at); if (from >= 0) keep(from + 2, text); }
  // Code that is sent back is the code that ran: of stages of several answers, and with changes laid in. A program can print such a block, too: then a line of it is none that the model wrote.
  const written = new Set(answers.flatMap((one) => one.split('\n').map((line) => line.trimEnd()))), isWritten = (line: string): boolean => line.trim() === '' || written.has(line.trimEnd());
  for (const block of words.matchAll(/```python\n([\s\S]*?)\n```/gu)) {
    const lines = block[1]!.split('\n');
    if (!lines.every((line) => isWritten(line) || STAGE.test(line))) continue;
    let at = block.index + '```python\n'.length, from = at;
    // The name that this side gave a stage is not the model's.
    for (const line of lines) { if (!isWritten(line)) { found.push([from, at]); from = at + line.length; } at += line.length + 1; }
    found.push([from, at]);
  }
  return found.sort(([a], [b]) => a - b);
}
/** All words that go to a model for a program go through here. Tabs stay, for tables and code have them. */
export function forModel(words: string, own: Own): string {
  const plain = (text: string): string => withoutPlaces(seen(text, MOST_LINE_SENT), own.folders);
  let said = '', at = 0;
  for (const [from, to] of ownIn(words, own)) { if (to <= at) continue; said += plain(words.slice(at, Math.max(at, from))) + words.slice(Math.max(at, from), to); at = to; }
  return withoutKeys(said + plain(words.slice(at)));
}
