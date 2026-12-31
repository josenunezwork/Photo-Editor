/**
 * The conversation at the desk over a door that takes one question at a time, as the app's own does (`chain/ask`: a page, words and
 * pictures, one answer in words). What was said is told again each time, letter for letter, and a tool is called by a line of JSON.
 * So the app opens no other way out of the device for it, and nothing keeps running between two steps.
 */
import { MOST_DESK_PICTURES, MOST_DESK_WORDS, type ChainPorts, type Pixels } from '@/lib/automation/askChain/types';
import type { Front } from '@/lib/automation/programBox/programBox';
import { isRecord } from '@/lib/guards';

import { callsIn, TAKEN_OUT, textIn, type Block, type Said, type Talk, type Tool, type Turn } from './talk';

/**
 * Pictures that go with one question: those of the first turn, the given photos, always do; and so many new ones come with one answer.
 * Which old ones leave is decided in one place (talk.ts, `withoutOld`), and stays under this.
 */
const MOST = MOST_DESK_PICTURES, FIRST = 12, NEW = 8;
const HOW = `**How you call a tool here.** What stands last is the newest: answer with your next step. Up to six views fit into one call. Think briefly, then end your answer with exactly one call: one line of JSON, and after it, for \`run\`, the program in a js block. Nothing else calls a tool.
{"tool": "run", "done": "The jar is green now."}
\`\`\`js
return found[1].color('#2f6b46');
\`\`\`
\`done\` when this program does all of the wish: it is checked and handed over in the same step. Without it you go on. Changed lines alone, of the program before: {"tool": "run", "lines": [3, 3], "done": "…"} and those lines in the js block.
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
const OWN_BLOCK = /```(?:json)?\s*$/u;
/** A program that was written before its call, or with none: thrown away, a long outline has to be written once more, 12 to 25 seconds. */
const WRITTEN = /```(?:js|javascript|ts|typescript)[ \t]*\n((?:(?!```)[^])*)\n```[^`]*(?:```(?:json)?\s*)?$/iu;
/** The first call in an answer, as if it had come as one; what cannot be read stays words, and the desk asks again. */
export function blocksIn(text: string, id: string): readonly Block[] {
  const own = OWN_LINE.exec(text), from = own ? own.index + own[0].length : CALL.exec(text)?.index;
  if (from === undefined) {
    const alone = WRITTEN.exec(text), words = alone ? text.slice(0, alone.index).trim() : text;
    return [...(words ? [{ type: 'text' as const, text: words }] : []), ...(alone ? [{ type: 'tool_use' as const, id, name: 'run', input: { program: alone[1]! } }] : [])];
  }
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
    // A call in a block of its own: the fence that closes it is not the beginning of the program.
    const { tool, ...input } = said, before = text.slice(0, from), after = text.slice(end + 1), rest = OWN_BLOCK.test(before) ? after.replace(/^\s*```/u, '') : after, behind = /```[a-z]*\s*\n([^]*?)(?:\n```|$)/iu.exec(rest)?.[1];
    const early = tool === 'run' && behind === undefined && typeof input.program !== 'string' ? WRITTEN.exec(before) : null, program = behind ?? early?.[1], words = (early ? before.slice(0, early.index) : before.replace(OWN_BLOCK, '')).trim();
    return [...(words ? [{ type: 'text' as const, text: words }] : []), { type: 'tool_use', id, name: tool, input: program !== undefined && (tool === 'run' || (!KNOWN.includes(tool) && typeof input.program !== 'string' && !(Array.isArray(input.mends) && input.mends.length))) ? { ...input, program } : input }];
  } catch { return [{ type: 'text', text }]; }
}

/** The engine takes no longer question (`MOST_DESK_WORDS`). Before that old words were shortened already (talk.ts); this is for one that is long all the same. */
const MOST_WORDS = MOST_DESK_WORDS - 4000;
/** So many steps are told whole, and so many letters of what an older one said, called, and heard. */
const WAYS = [{ whole: Infinity, old: Infinity }, { whole: 3, old: 280 }, { whole: 1, old: 160 }, { whole: 1, old: 60 }] as const;
/** What the model says beside a call; and of the files' lists, told with the wish: the wish stands last, so the middle goes. */
const MOST_SAID = 1500, MOST_FIRST = 24_000, FIRST_END = 8000;
const firstText = (text: string): string => (text.length <= MOST_FIRST ? text : `${text.slice(0, MOST_FIRST - FIRST_END)}\n… ${(text.length - MOST_FIRST).toString()} more letters stand in the files: read them there with a program …\n${text.slice(-FIRST_END)}`);
const shortened = (text: string, most: number, rest: string): string => (text.length <= most ? text : `${text.slice(0, most)}${rest.replace('#', (text.length - most).toString())}`);

/** All that was said so far, in one text with its pictures numbered. The first turn, with the wish, and the newest one are always told whole. */
export function inWords(turns: readonly Turn[]): { readonly words: string; readonly pictures: readonly Pixels[] } {
  const all: { readonly pixels: Pixels; readonly isFirst: boolean }[] = [];
  const steps = turns.flatMap((turn, n) => (turn.by === 'model' ? [n] : []));
  const linesWith = ({ old, whole }: (typeof WAYS)[number]): (string | number)[] => {
    all.length = 0;
    // The newest step is always whole, however many go.
    const since = steps[Math.max(0, steps.length - whole)] ?? 0, lines: (string | number)[] = [], mostOf = (n: number, most: number): number => (n >= since ? most : Math.min(old, most));
    const said = (parts: readonly Said[], n: number): (string | number)[] => parts.map((one) => (one.is === 'words' ? n === 0 ? firstText(one.text) : shortened(one.text, mostOf(n, Infinity), ' … # more letters were printed here.') : all.push({ pixels: one.pixels, isFirst: n === 0 }) - 1));
    for (const [n, turn] of turns.entries()) {
      if (turn.by === 'model') {
        lines.push(`\n## You\n${textIn(turn.blocks).slice(0, mostOf(n, MOST_SAID))}`);
        for (const { input, name } of callsIn(turn.blocks)) {
          const { program, ...rest } = isRecord(input) ? input : {}, text = typeof program === 'string' ? program : '';
          lines.push(shortened(JSON.stringify({ tool: name, ...rest }), mostOf(n, Infinity), ' …'), ...(text ? [`\`\`\`js\n${shortened(text, mostOf(n, Infinity), '\n// … # more letters')}\n\`\`\``] : []));
        }
      // A remark about the time stands before the views: a question that ends in a picture is found again whole (askChain/inOrder.ts).
      } else lines.push(n === 0 ? FIRST_WORDS : '\n## The desk', ...(n === 0 ? [] : said(turn.said, n)), ...turn.replies.flatMap((one) => said(one.said, n)), ...(n === 0 ? said(turn.said, n) : []));
    }
    return lines;
  };
  let lines: (string | number)[] = [];
  for (const way of WAYS) { lines = linesWith(way); if (lines.reduce<number>((sum, one) => sum + (typeof one === 'string' ? one.length + 1 : 20), 0) <= MOST_WORDS) break; }
  const first = all.flatMap(({ isFirst }, k) => (isFirst ? [k] : [])).slice(0, FIRST), rest = all.map((_, k) => k).filter((k) => !first.includes(k)), room = MOST - first.length, kept = [...first, ...rest.slice(-room)];
  return { pictures: kept.map((k) => all[k]!.pixels), words: lines.map((one) => (typeof one === 'string' ? one : kept.includes(one) ? `[picture ${(kept.indexOf(one) + 1).toString()}]` : TAKEN_OUT)).join('\n').trim() };
}

const pageHere = (page: string, front: Front): string => `${page.trim()}\n\n---\n\n${front === 4 ? HOW.replace('.color(', '.recolor(') : HOW}`;
/** What stands in the first question, for the person who wants to read it before. */
export const firstQuestion = (page: string, wish: string, front: Front = 3): string => `${pageHere(page, front)}\n\n${FIRST_WORDS}\n${wish}`;

export function talkInWords(ask: ChainPorts['ask'], front: Front = 3): Talk {
  let count = 0;
  return Object.assign(async ({ model, page, tools, turns }: Parameters<Talk>[0], signal: AbortSignal): ReturnType<Talk> => {
    const { pictures, words: all } = inWords(turns), words = tools.length ? all : all.slice(FIRST_WORDS.length).trim();
    try {
      const { ms, text, usd } = await ask({ for: 'desk', ...(tools.length ? {} : { isLook: true as const }), model, page: tools.length ? `${pageHere(page, front)}${alsoHow(tools)}` : page, words, pictures }, signal);
      return { blocks: tools.length ? blocksIn(text, `call-${(count += 1).toString()}`) : [{ type: 'text', text }], usd, ms, isCut: false };
    } catch (error) {
      // Too long an answer is no failure of the line: who gave it hears that it was cut.
      if (!isRecord(error) || error.isCut !== true) throw error;
      return { blocks: [], usd: typeof error.usd === 'number' ? error.usd : 0, ms: 0, isCut: true };
    }
  }, { mostShown: NEW });
}
