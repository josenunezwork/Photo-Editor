/**
 * A thread of the app's main side in which a question for Claude is checked before it may go: whatever a program printed, and however long that takes to read, it
 * holds up nothing else there, and the thread can be ended in the middle (desktop/src/deskQuestionCheck.ts). desktop/scripts/buildDeskHost.mjs lays it beside the host.
 */
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parentPort } from 'node:worker_threads';

import { deskGuide } from '../../desktop/scripts/pydesk/deskGuide';
import { LOOK_PAGES } from '../../desktop/scripts/pydesk/deskPages';
import { readyQuestion, type AskedFor, type ReadyQuestion } from './deskQuestion';
import type { SentQuestion } from './hostWire';

/** `handed`: the folder with what the person handed in, where the lists lie. */
export interface ToCheck { readonly question: SentQuestion; readonly asked: Omit<AskedFor, 'lists'>; readonly texts: readonly string[]; readonly handed: string }
export type Checked = { readonly ready: ReadyQuestion } | { readonly refused: readonly string[] } | { readonly broken: string };

/** Made here anew and not taken from the host: a page that is not the app's own, letter by letter, does not go. */
let guide: Promise<string> | null = null;
const listIn = (folder: string, name: string): { readonly name: string; readonly words: string } => { const path = join(folder, name); if (!lstatSync(path).isFile()) throw new Error('A list is no file.'); return { name, words: readFileSync(path, 'utf8') }; };
async function check({ asked, handed, question, texts }: ToCheck): Promise<Checked> {
  const instructions = LOOK_PAGES.includes(question.page) ? LOOK_PAGES : [await (guide ??= deskGuide())], ready = readyQuestion(question, { ...asked, lists: texts.map((name) => listIn(handed, name)) }, instructions);
  return 'refused' in ready ? ready : { ready };
}
parentPort!.on('message', (one: ToCheck) => { void check(one).catch((error: unknown): Checked => ({ broken: error instanceof Error ? error.message : String(error) })).then((said) => { parentPort!.postMessage(said); }); });
