/**
 * Every answer is kept under all that was asked, before anybody uses it. So a job that was killed goes on by doing it
 * again from the start, for nothing up to where it was; and nothing is asked or paid twice.
 */
import { sha256Bytes } from '@/lib/automation/core/digest';

import type { ChainPorts, ModelAnswer, ModelAsk } from './types';

export interface AnswerMemory { get(key: string): Promise<ModelAnswer | null>; put(key: string, answer: ModelAnswer, ask: ModelAsk): Promise<void> }

export async function keyOf({ for: what, model, page, pictures, words }: ModelAsk): Promise<string> {
  const head = new TextEncoder().encode(JSON.stringify([what, model, page, words, pictures.map(({ height, width }) => [width, height])])), all = new Uint8Array(pictures.reduce((sum, { data }) => sum + data.length, head.length));
  all.set(head);
  let at = head.length;
  for (const { data } of pictures) { all.set(data, at); at += data.length; }
  return sha256Bytes(all);
}

/** `ask` null: only what is remembered; something new ends the run. */
export const remembered = (ask: ChainPorts['ask'] | null, memory: AnswerMemory): ChainPorts['ask'] => async (one, signal) => {
  const key = await keyOf(one), known = await memory.get(key);
  if (known) return known;
  if (!ask) throw new Error(`Not on the recording: ${one.for}.`);
  const answer = await ask(one, signal);
  await memory.put(key, answer, one);
  return answer;
};
