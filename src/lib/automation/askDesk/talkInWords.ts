/**
 * The conversation at the desk over a door that takes one question at a time, as the app's own does (`chain/ask`: a page, words and up
 * to twelve pictures, one answer in words). What was said is told again each time, shortened, and a tool is called by a line of JSON.
 * So the app opens no other way out of the device for it, and nothing keeps running between two steps.
 */
import type { ChainPorts, Pixels } from '@/lib/automation/askChain/types';
import { isRecord } from '@/lib/guards';

import { callsIn, textIn, type Block, type Said, type Talk, type Turn } from './talk';

/**
 * Pictures that go with one question; those of the first turn, the given photos, always do. And how many of the last programs are told
 * whole. Old ones go several at once: the provider reads anew from the first place that is not as it was (askChain/inOrder.ts).
 */
const MOST = 12, FIRST = 4, PICTURES_GO = 4, WHOLE_PROGRAMS = 6, PROGRAMS_GO = 3, SHORT = 280;
/** So many of `count` are gone, always in lumps. */
const gone = (count: number, most: number, lump: number): number => Math.min(count, Math.ceil(Math.max(0, count - most) / lump) * lump);
const HOW = `**How you call a tool here.** What stands last is the newest: answer with your next step. Think briefly, then end your answer with exactly one call: one line of JSON, and after it, for \`run\`, the program in a js block. Nothing else calls a tool.
{"tool": "run", "look": [{"of": "result", "at": [0, 0, 400, 400]}]}
\`\`\`js
const photo = await readPicture('mug.jpg');
\`\`\`
or {"tool": "look", "views": [{"of": "mug.jpg", "at": [100, 80, 600, 500], "line": "mask"}, {"of": "result", "against": "mug.jpg"}]}
or {"tool": "finish", "pictures": [{"kept": "result", "as": "mug.png"}], "say": "what was done", "open": "what is not right"}
or {"tool": "ask", "question": "one question"}`;

/** The first call in an answer, as if it had come as one; what cannot be read stays words, and the desk asks again. */
export function blocksIn(text: string, id: string): readonly Block[] {
  const from = /\{\s*"tool"\s*:/u.exec(text)?.index;
  if (from === undefined) return [{ type: 'text', text }];
  let depth = 0, isQuoted = false, end = from;
  for (; end < text.length; end += 1) {
    const one = text[end]!;
    if (isQuoted) { if (one === '\\') end += 1; else if (one === '"') isQuoted = false; } else if (one === '"') isQuoted = true; else if (one === '{') depth += 1; else if (one === '}' && (depth -= 1) === 0) break;
  }
  try {
    const said: unknown = JSON.parse(text.slice(from, end + 1));
    if (!isRecord(said) || typeof said.tool !== 'string') return [{ type: 'text', text }];
    const { tool, ...input } = said, program = /```(?:js|javascript)?\s*\n([^]*?)(?:\n```|$)/u.exec(text.slice(end + 1))?.[1];
    return [...(text.slice(0, from).trim() ? [{ type: 'text', text: text.slice(0, from).trim() }] : []), { type: 'tool_use', id, name: tool, input: tool === 'run' && program !== undefined ? { ...input, program } : input }];
  } catch { return [{ type: 'text', text }]; }
}

/** All that was said so far, in one text with its pictures numbered. */
export function inWords(turns: readonly Turn[]): { readonly words: string; readonly pictures: readonly Pixels[] } {
  const all: { readonly pixels: Pixels; readonly isFirst: boolean }[] = [];
  const said = (parts: readonly Said[], n: number): (string | number)[] => parts.map((one) => (one.is === 'words' ? one.text : all.push({ pixels: one.pixels, isFirst: n === 0 }) - 1));
  const programs = turns.flatMap((turn, n) => (turn.by === 'model' && callsIn(turn.blocks).some(({ name }) => name === 'run') ? [n] : [])), whole = programs.slice(gone(programs.length, WHOLE_PROGRAMS, PROGRAMS_GO)), lines: (string | number)[] = [];
  for (const [n, turn] of turns.entries()) {
    if (turn.by === 'model') {
      lines.push(`\n## You\n${textIn(turn.blocks).slice(0, 1500)}`);
      for (const { input, name } of callsIn(turn.blocks)) {
        const { program, ...rest } = isRecord(input) ? input : {}, text = typeof program === 'string' ? program : '';
        lines.push(JSON.stringify({ tool: name, ...rest }), ...(text ? [`\`\`\`js\n${whole.includes(n) || text.length <= SHORT ? text : `${text.slice(0, SHORT)}\n// … ${(text.length - SHORT).toString()} more characters`}\n\`\`\``] : []));
      }
    } else lines.push(n === 0 ? '## What is asked' : '\n## The desk', ...turn.replies.flatMap((one) => said(one.said, n)), ...said(turn.said, n));
  }
  const first = all.flatMap(({ isFirst }, k) => (isFirst ? [k] : [])).slice(0, FIRST), rest = all.map((_, k) => k).filter((k) => !first.includes(k)), kept = [...first, ...rest.slice(gone(rest.length, MOST - first.length, PICTURES_GO))];
  return { pictures: kept.map((k) => all[k]!.pixels), words: lines.map((one) => (typeof one === 'string' ? one : kept.includes(one) ? `[picture ${(kept.indexOf(one) + 1).toString()}]` : '(This view was taken out to make room. Look again if you need it.)')).join('\n').trim() };
}

export function talkInWords(ask: ChainPorts['ask']): Talk {
  let count = 0;
  return async ({ model, page, tools, turns }, signal) => {
    const { pictures, words } = inWords(turns), { ms, text, usd } = await ask({ for: 'desk', model, page: tools.length ? `${page.trim()}\n\n---\n\n${HOW}` : page, words, pictures }, signal);
    return { blocks: tools.length ? blocksIn(text, `call-${(count += 1).toString()}`) : [{ type: 'text', text }], usd, ms, isCut: false };
  };
}
