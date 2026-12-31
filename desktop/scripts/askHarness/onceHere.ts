/** One wish for a folder of photos, worked out once (askSet/onceForAll.ts), with the hands of the runner on the command line. What was made, asked or written before is found again. */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { totalmem } from 'node:os';
import { join } from 'node:path';

import { scaled } from '@/lib/automation/askChain/picture';
import type { Pixels } from '@/lib/automation/askChain/types';
import type { ForAll } from '@/lib/automation/askDesk/forAll';
import { factsTable } from '@/lib/automation/askSet/factsTable';
import { onceForAll, type OnceHands } from '@/lib/automation/askSet/onceForAll';
import type { SetEnd } from '@/lib/automation/askSet/runSet';
import { desksAtOnce } from '@/lib/automation/askSet/sideBySide';
import type { RunOne } from '@/lib/automation/askSet/types';

import { loadHandImage, saveHandImage } from '../../../scripts/hand/io';

const pixelsOf = (path: string): Pixels => { const { data, height, width } = loadHandImage(path).photo; return { width, height, data: data as Uint8ClampedArray<ArrayBuffer> }; };
const read = <T,>(path: string): T | null => { try { return JSON.parse(readFileSync(path, 'utf8')) as T; } catch { return null; } };
const save = (path: string, what: unknown): Promise<void> => { writeFileSync(`${path}.new`, JSON.stringify(what, null, 1)); renameSync(`${path}.new`, path); return Promise.resolve(); };

export interface OnceHere { readonly from: string; readonly out: string; readonly files: readonly string[]; readonly words: string; readonly work: OnceHands['work']; readonly lines?: string; /** The one that `lines` and the page of the desk are written for. */ readonly front?: OnceHands['front']; /** Programs that run beside each other. */ readonly most?: number; readonly run: OnceHands['run']; readonly signal: AbortSignal; readonly note: (line: string) => void }
export async function onceHere({ files, from, front, lines, most = desksAtOnce(totalmem()), note, out, run, signal, words, work }: OnceHere): Promise<{ readonly end: SetEnd; readonly usd: Readonly<Record<string, number>> }> {
  const made = join(out, 'made'), known = join(out, 'record'), plans = join(out, 'programs'), usd: Record<string, number> = {}, paid = (what: string, more: number): void => { usd[what] = Math.round(((usd[what] ?? 0) + more) * 10_000) / 10_000; };
  mkdirSync(made, { recursive: true }); mkdirSync(known, { recursive: true }); mkdirSync(plans, { recursive: true });
  const talk: typeof work.talk = Object.assign(async (...ask: Parameters<typeof work.talk>) => { const got = await work.talk(...ask); paid(ask[0].tools.length ? `desk ${ask[0].model}` : `eye ${ask[0].model}`, got.usd); return got; }, { mostShown: work.talk.mostShown });
  const print = (name: string): Promise<string> => Promise.resolve(createHash('sha256').update(readFileSync(join(from, name))).digest('hex').slice(0, 24)), load = (name: string): Promise<Pixels> => Promise.resolve(pixelsOf(join(from, name)));
  const end = await onceForAll({ files, lists: [], words }, {
    print, load, kept: (name) => Promise.resolve(pixelsOf(join(made, name))),
    small: (one, edge) => Promise.resolve(scaled(pixelsOf('name' in one ? join(from, one.name) : join(made, 'kept' in one ? one.kept : one.aloneIn)), edge)),
    keep: async (name, hash, { data, height, width }) => { const kept = `${name.replace(/\.[^.]*$/u, '')}.${hash}.png`; await saveHandImage(join(made, kept), width, height, data); return kept; },
    record: { get: (key) => Promise.resolve(read<RunOne>(join(known, `${key}.json`))), put: (key, one) => save(join(known, `${key}.json`), one) },
    program: { get: (key) => Promise.resolve(read<ForAll & { readonly isDone: boolean }>(join(plans, `${key}.json`))), put: (key, one) => save(join(plans, `${key}.json`), one) },
    ...(front === 4 ? { table: factsTable({ print, load, find: (photo) => work.ports.cutout(photo, signal).catch(() => null), cutter: 'here', kept: { get: () => Promise.resolve(null), put: () => Promise.resolve() } }) } : {}),
    ...(lines === undefined ? {} : { lines }), ...(front === undefined ? {} : { front }),
    work: { ...work, talk, ports: { ...work.ports, ask: async (one, stop) => { const got = await work.ports.ask(one, stop); paid(`${one.for} ${one.model}`, got.usd); return got; } } },
    run, atOnce: { photos: most, desks: most }, onTurn: note,
  }, signal, (event) => { note(`SET ${JSON.stringify(event)}`); });
  await save(join(out, 'end.json'), { ...end, usd });
  return { end, usd };
}
