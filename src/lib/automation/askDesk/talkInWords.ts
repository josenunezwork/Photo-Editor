/**
 * The conversation at the desk over a door that takes one question at a time, as the app's own does (`chain/ask`: a page, words and up
 * to twelve pictures, one answer in words). What was said is told again each time, shortened, and a tool is called by a line of JSON.
 * So the app opens no other way out of the device for it, and nothing keeps running between two steps.
 */
import type { ChainPorts, Pixels } from '@/lib/automation/askChain/types';
import { isRecord } from '@/lib/guards';

import { callsIn, textIn, type Block, type Said, type Talk, type Tool, type Turn } from './talk';

/**
 * Pictures that go with one question; those of the first turn, the given photos, always do. And how many of the last steps are told
 * whole, programs and what they printed. Old ones go several at once: the provider reads anew from the first place that is not as it was (askChain/inOrder.ts).
 */
const MOST = 12, FIRST = 4, PICTURES_GO = 4, WHOLE_STEPS = 7, STEPS_GO = 4, SHORT = 280;
/** So many of `count` are gone, always in lumps. */
const gone = (count: number, most: number, lump: number): number => Math.min(count, Math.ceil(Math.max(0, count - most) / lump) * lump);
const HOW = `**How you call a tool here.** What stands last is the newest: answer with your next step. Up to six views fit into one call. Think briefly, then end your answer with exactly one call: one line of JSON, and after it, for \`run\`, the program in a js block. Nothing else calls a tool.
{"tool": "run", "look": [{"of": "result", "at": [0, 0, 400, 400]}]}
\`\`\`js
const photo = await readPicture('mug.jpg');
\`\`\`
or {"tool": "look", "views": [{"of": "mug.jpg", "at": [100, 80, 600, 500], "line": "mask"}, {"of": "result", "against": "mug.jpg"}, {"of": "result", "at": [100, 80, 600, 500], "strong": true}]}
or {"tool": "finish", "pictures": [{"kept": "result", "as": "mug.png"}], "say": "what was done", "open": "what is not right"}
or {"tool": "ask", "question": "one question"}`;

const KNOWN = ['run', 'look', 'finish', 'ask'];
/** A tool of one kind of work (forAll.ts) has no example above: what it does and takes is told, and its program comes in a block, too. */
const alsoHow = (tools: readonly Tool[]): string => tools.filter(({ name }) => !KNOWN.includes(name)).map(({ description, input_schema: { properties }, name }) => {
  const all = isRecord(properties) ? Object.entries(properties) : [], hasProgram = all.some(([one]) => one === 'program');
  return `\n\nHere there is one tool more, \`${name}\`: ${description}\n{"tool": "${name}", ${all.flatMap(([one]) => (one === 'program' ? [] : [`"${one}": …`])).join(', ')}}${hasProgram ? ' and after it, for `program`, the program in a js block as for `run`' : ''}\n${all.map(([one, about]) => `- \`${one}\`: ${isRecord(about) ? JSON.stringify(about) : ''}`).join('\n')}`;
}).join('');

/** With these a talk begins; a question to somebody who only looks does not. */
export const FIRST_WORDS = '## What is asked';

const CALL = /\{\s*"tool"\s*:/u, /** One that stands on a line of its own: in the middle of a sentence it is only spoken of. */ OWN_LINE = /^[ \t`]*(?=\{[^\n]*?"tool"\s*:)/mu;
/** The first call in an answer, as if it had come as one; what cannot be read stays words, and the desk asks again. */
export function blocksIn(text: string, id: string): readonly Block[] {
  const own = OWN_LINE.exec(text), from = own ? own.index + own[0].length : CALL.exec(text)?.index;
  if (from === undefined) return [{ type: 'text', text }];
  let depth = 0, isQuoted = false, end = from, call = '';
  for (; end < text.length; end += 1) {
    const one = text[end]!;
    // A line break in what it says is none in JSON.
    call += isQuoted && one === '\n' ? '\\n' : one;
    if (isQuoted) { if (one === '\\') { end += 1; call += text[end] ?? ''; } else if (one === '"') isQuoted = false; } else if (one === '"') isQuoted = true; else if (one === '{') depth += 1; else if (one === '}' && (depth -= 1) === 0) break;
  }
  try {
    const said: unknown = JSON.parse(call);
    if (!isRecord(said) || typeof said.tool !== 'string') return [{ type: 'text', text }];
    const { tool, ...input } = said, program = /```[a-z]*\s*\n([^]*?)(?:\n```|$)/iu.exec(text.slice(end + 1))?.[1];
    return [...(text.slice(0, from).trim() ? [{ type: 'text', text: text.slice(0, from).trim() }] : []), { type: 'tool_use', id, name: tool, input: program !== undefined && (tool === 'run' || (!KNOWN.includes(tool) && typeof input.program !== 'string' && !(Array.isArray(input.mends) && input.mends.length))) ? { ...input, program } : input }];
  } catch { return [{ type: 'text', text }]; }
}

/** The engine takes a question of 60,000 letters; what is told of old steps gets shorter before that. */
const MOST_WORDS = 56_000;
/** So many steps are told whole, and so many letters of what an older one said, called, and heard. The last ways are for long talks. */
const WAYS = [{ whole: WHOLE_STEPS, old: SHORT }, { whole: 3, old: SHORT }, { whole: 1, old: SHORT }, { whole: 1, old: 160 }, { whole: 1, old: 60 }] as const;
/** What the model says beside a call; and of the files' lists, told with the wish: the wish stands last, so the middle goes. */
const MOST_SAID = 1500, MOST_FIRST = 24_000, FIRST_END = 8000;
const firstText = (text: string): string => (text.length <= MOST_FIRST ? text : `${text.slice(0, MOST_FIRST - FIRST_END)}\n… ${(text.length - MOST_FIRST).toString()} more letters stand in the files: read them there with a program …\n${text.slice(-FIRST_END)}`);
const shortened = (text: string, most: number, rest: string): string => (text.length <= most ? text : `${text.slice(0, most)}${rest.replace('#', (text.length - most).toString())}`);

/** All that was said so far, in one text with its pictures numbered. The first turn, with the wish, and the newest one are always told whole. */
export function inWords(turns: readonly Turn[]): { readonly words: string; readonly pictures: readonly Pixels[] } {
  const all: { readonly pixels: Pixels; readonly isFirst: boolean; readonly isNewest: boolean }[] = [];
  const steps = turns.flatMap((turn, n) => (turn.by === 'model' ? [n] : []));
  const linesWith = ({ old, whole }: (typeof WAYS)[number]): (string | number)[] => {
    all.length = 0;
    // The newest step is always whole, however many go.
    const since = steps[Math.min(gone(steps.length, whole, STEPS_GO), steps.length - 1)] ?? 0, lines: (string | number)[] = [], mostOf = (n: number, most: number): number => (n >= since ? most : Math.min(old, most));
    const said = (parts: readonly Said[], n: number): (string | number)[] => parts.map((one) => (one.is === 'words' ? n === 0 ? firstText(one.text) : shortened(one.text, mostOf(n, Infinity), ' … # more letters were printed here.') : all.push({ pixels: one.pixels, isFirst: n === 0, isNewest: n === turns.length - 1 }) - 1));
    for (const [n, turn] of turns.entries()) {
      if (turn.by === 'model') {
        lines.push(`\n## You\n${textIn(turn.blocks).slice(0, mostOf(n, MOST_SAID))}`);
        for (const { input, name } of callsIn(turn.blocks)) {
          const { program, ...rest } = isRecord(input) ? input : {}, text = typeof program === 'string' ? program : '';
          lines.push(shortened(JSON.stringify({ tool: name, ...rest }), mostOf(n, Infinity), ' …'), ...(text ? [`\`\`\`js\n${shortened(text, mostOf(n, Infinity), '\n// … # more letters')}\n\`\`\``] : []));
        }
      } else lines.push(n === 0 ? FIRST_WORDS : '\n## The desk', ...turn.replies.flatMap((one) => said(one.said, n)), ...said(turn.said, n));
    }
    return lines;
  };
  let lines: (string | number)[] = [];
  for (const way of WAYS) { lines = linesWith(way); if (lines.reduce<number>((sum, one) => sum + (typeof one === 'string' ? one.length + 1 : 20), 0) <= MOST_WORDS) break; }
  const first = all.flatMap(({ isFirst }, k) => (isFirst ? [k] : [])).slice(0, FIRST), rest = all.map((_, k) => k).filter((k) => !first.includes(k)), room = MOST - first.length, newest = Math.min(room, all.filter(({ isFirst, isNewest }) => isNewest && !isFirst).length);
  // Nobody has seen the newest ones yet: they never go.
  const kept = [...first, ...rest.slice(Math.max(rest.length - room, Math.min(gone(rest.length, room, PICTURES_GO), rest.length - newest)))];
  return { pictures: kept.map((k) => all[k]!.pixels), words: lines.map((one) => (typeof one === 'string' ? one : kept.includes(one) ? `[picture ${(kept.indexOf(one) + 1).toString()}]` : '(This view was taken out to make room. Look again if you need it.)')).join('\n').trim() };
}

const pageHere = (page: string): string => `${page.trim()}\n\n---\n\n${HOW}`;
/** What stands in the first question, for the person who wants to read it before. */
export const firstQuestion = (page: string, wish: string): string => `${pageHere(page)}\n\n${FIRST_WORDS}\n${wish}`;

export function talkInWords(ask: ChainPorts['ask']): Talk {
  let count = 0;
  return Object.assign(async ({ model, page, tools, turns }: Parameters<Talk>[0], signal: AbortSignal): ReturnType<Talk> => {
    const { pictures, words: all } = inWords(turns), words = tools.length ? all : all.slice(FIRST_WORDS.length).trim();
    try {
      const { ms, text, usd } = await ask({ for: 'desk', model, page: tools.length ? `${pageHere(page)}${alsoHow(tools)}` : page, words, pictures }, signal);
      return { blocks: tools.length ? blocksIn(text, `call-${(count += 1).toString()}`) : [{ type: 'text', text }], usd, ms, isCut: false };
    } catch (error) {
      // Too long an answer is no failure of the line: who gave it hears that it was cut.
      if (!isRecord(error) || error.isCut !== true) throw error;
      return { blocks: [], usd: typeof error.usd === 'number' ? error.usd : 0, ms: 0, isCut: true };
    }
  }, { mostShown: MOST - FIRST });
}
