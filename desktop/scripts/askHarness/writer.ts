/** Asks a writer for a program, and counts what it read and wrote. */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { SeenPicture } from '@/lib/automation/program/programTask';

export interface Answered { readonly text: string; readonly usage: Record<string, unknown> | null }
export interface Counted { readonly text: string; readonly tokensIn: number; readonly tokensOut: number; /** Counted from letters and pixels, because the writer did not say. */ readonly isEstimate: boolean; readonly ms: number }
export type Writer = (prompt: string, pictures: readonly SeenPicture[], seconds: number, folder: string) => Promise<Answered>;

/** Letters for each token, in plain English and code; a picture's pixels for each token. Rough: only for writers that do not count themselves. */
const LETTERS = 3.7, PIXELS = 750;

/** Any shell command: for a model the app has no door to. It may answer in JSON with its own count, as `--output-format json` of most does. */
export const commandWriter = (command: string): Writer => async (prompt, pictures, seconds, folder) => {
  const paths = pictures.map((_, index) => join(folder, `picture-${(index + 1).toString()}.jpg`));
  const out = await new Promise<string>((resolve, reject) => {
    const child = spawn('/bin/sh', ['-c', command], { cwd: folder, env: { ...process.env, ASK_PROMPT: join(folder, 'prompt.md'), ASK_PICTURE: paths[0] ?? '', ASK_PICTURES: paths.join('\n') }, stdio: ['pipe', 'pipe', 'inherit'], detached: true });
    const stop = setTimeout(() => { try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* It has ended. */ } reject(new Error(`The writer took longer than ${seconds.toString()} s.`)); }, seconds * 1000);
    let text = '';
    child.stdout.setEncoding('utf8').on('data', (piece: string) => { text += piece; });
    child.stdin.on('error', () => undefined).end(prompt);
    child.once('error', reject);
    child.once('close', (code) => { clearTimeout(stop); if (code === 0 && text.trim()) resolve(text); else reject(new Error(`The writer ended with ${String(code)} and ${text.trim() ? 'an error' : 'no answer'}.`)); });
  });
  try {
    const { content, output, result, text, usage } = JSON.parse(out) as Record<string, unknown>, words = [result, text, output, content].find((one) => typeof one === 'string');
    if (typeof words === 'string') return { text: words, usage: usage as Answered['usage'] };
  } catch { /* Plain words. */ }
  return { text: out, usage: null };
};

/** `folder` keeps what was sent and what came, under a number, never the name of the wish. */
export async function askWriter(writer: Writer, folder: string, prompt: string, pictures: readonly SeenPicture[], seconds: number): Promise<Counted> {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'prompt.md'), prompt);
  for (const [index, { jpeg }] of pictures.entries()) writeFileSync(join(folder, `picture-${(index + 1).toString()}.jpg`), jpeg);
  const started = Date.now(), { text, usage } = await writer(prompt, pictures, seconds, folder), ms = Date.now() - started;
  writeFileSync(join(folder, 'answer.txt'), text);
  const counts = Object.entries(usage ?? {}).filter((entry): entry is [string, number] => typeof entry[1] === 'number');
  const sum = (names: RegExp): number => counts.filter(([name]) => names.test(name)).reduce((all, [, count]) => all + count, 0), tokensOut = sum(/^(?:output_tokens|completion_tokens)$/u);
  if (tokensOut > 0) return { text, ms, tokensOut, tokensIn: sum(/^(?:input_tokens|prompt_tokens|cache_(?:creation|read)_input_tokens)$/u), isEstimate: false };
  return { text, ms, isEstimate: true, tokensOut: Math.round(text.length / LETTERS), tokensIn: Math.round(prompt.length / LETTERS + pictures.reduce((all, { height, width }) => all + width * height / PIXELS, 0)) };
}
