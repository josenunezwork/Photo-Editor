import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { APP_NAME, APP_SHORT_NAME, A_SHORT_NAME } from '@/lib/brand';

/** The README and the help. Not the change log, the decisions, the plans or anything generated: those keep the name of their day. */
const PAGES = ['README.md', 'AGENTS.md', 'CLAUDE.md', 'GIMP_ALGORITHMS.md', 'desktop/README.md', 'docs/*.md', 'docs/manual/*.md', 'docs/screenshots/README.md'];

/** What a page may quote but no rename may touch: code, addresses, and the names of the schemas a model is sent. */
const FIXED = /`[^`\n]*`|https?:\/\/[^\s)>\]]+|\]\([^)\n]*\)/gu;
const SCHEMA = String.raw`(?! (?:Visible Agent Command|Automation (?:Recipe|Variables|Variant Queue|Creative Brief|Job Sheet)))`;

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);

/** The article of the new name, with the capital of the old one. Both names start alike or take the same one. */
function articleFor(old: string): string {
  const article = A_SHORT_NAME.slice(0, -APP_SHORT_NAME.length);
  return old.startsWith('A') ? article.replace(/^a/u, 'A') : article;
}

/** `old` is the long name before the short one. A long name broken over two lines leaves its line end behind the new name. */
export function renamedText(text: string, old: { readonly name: string; readonly short: string }): { readonly text: string; readonly lines: number[] } {
  const lines = new Set<number>();
  const long = new RegExp(String.raw`(?<![\w/])(\b[Aa]n? )?` + escaped(old.name).replaceAll(' ', String.raw`(?: |(\n[ \t>]*))`) + String.raw`(?!\w)( ?)` + SCHEMA, 'gu');
  const short = new RegExp(String.raw`(?<![\w/])(\b[Aa]n? )?` + escaped(old.short) + String.raw`(?!\w)` + SCHEMA, 'gu');
  // Ends of lines are matched too, so the fixed parts are cut out first and put back after.
  const kept: string[] = [];
  let fence = false;
  let work = text.split('\n').map((line) => {
    const mark = /^\s*(?:```|~~~)/u.test(line);
    if (mark) fence = !fence;
    const hold = (part: string) => `\u0000${(kept.push(part) - 1).toString()}\u0000`;
    return fence || mark || /^ {4}\S/u.test(line) && /^ {4}(?:You are|Return only|If page)/u.test(line) ? hold(line) : line.replace(FIXED, hold);
  }).join('\n');
  const count = (offset: number, whole: string) => { lines.add(whole.slice(0, offset).split('\n').length); };
  const breaks = old.name.split(' ').length - 1;
  work = work.replace(long, (...args: unknown[]) => {
    const article = args[1] as string | undefined;
    const broken = (args.slice(2, 2 + breaks) as (string | undefined)[]).find(Boolean);
    count(args[breaks + 3] as number, args[breaks + 4] as string);
    return `${article ? articleFor(article) : ''}\u0001${broken ?? args[breaks + 2] as string}`;
  });
  work = work.replace(short, (_match, article: string | undefined, offset: number, whole: string) => {
    count(offset, whole);
    return `${article ? articleFor(article) : ''}${APP_SHORT_NAME}`;
  });
  work = work.replaceAll('\u0001', APP_NAME).replace(/\u0000(\d+)\u0000/gu, (_match, index: string) => kept[Number(index)]!);
  return { text: work, lines: [...lines].sort((a, b) => a - b) };
}

export function renameDocs(root: string, old: { readonly name: string; readonly short: string }, write: boolean): number {
  const files = execFileSync('git', ['ls-files', '--', ...PAGES.map(page => `:(glob)${page}`)], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
  let places = 0;
  for (const file of files) {
    const before = readFileSync(join(root, file), 'utf8');
    const { text, lines } = renamedText(before, old);
    if (!lines.length) continue;
    places += lines.length;
    for (const line of lines) console.log(`${file}:${line.toString()}: ${before.split('\n')[line - 1]!.trim().slice(0, 140)}`);
    if (write && text !== before) writeFileSync(join(root, file), text);
  }
  return places;
}
