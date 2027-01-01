/**
 * What costly calls gave, kept on disk under a print of what went in: the same call again costs nothing, in this request and in the next one on the same photo. Only the app writes here,
 * and several processes at once. An answer is one file, `<print>.answer`; those of before are `<print>.json` with `<print>.<n>.mask`. Over the cap the answers go whose last use is longest ago.
 *
 * In use: the print stands in `<process>-<any>.using`, one file for each open store, until that is closed or its process is gone. Who reads or keeps an answer writes that down FIRST; who takes
 * one away renames it to `….gone` first and only THEN looks who uses it, and gives it back if anyone does. So one of the two always sees the other. Each step leaves a name that says whose it
 * was, so a process that dies in the middle costs nothing: whoever misses an answer looks for it under `….gone` too.
 */
import { createHash, randomBytes } from 'node:crypto';
import { access, appendFile, link, mkdir, open, readdir, readFile, rename, stat, unlink, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { deflate, inflate } from 'node:zlib';

import type { DeskAnswer } from './deskToolsPort';
import { isRecord } from './frames';

export interface DeskStore {
  /** What it gives and what is kept stays in the store until `close`. */
  readonly read: (print: string) => Promise<DeskAnswer | null>;
  readonly keep: (print: string, answer: DeskAnswer) => Promise<void>;
  /** Nothing read or kept here is in use any more. */
  readonly close: () => Promise<void>;
}
/** In bytes on disk. A cut-out of 12 megapixels is some 0.1 to 1 MB, so this is a few thousand of them. `least`: down to there, so that not every save has to clear; `each`: an open store that kept so much does not wait for its close to look how large it all is. */
export const STORE_SIZE = { most: 2_000_000_000, least: 1_600_000_000, each: 100_000_000 } as const;
export type StoreSize = Readonly<Record<keyof typeof STORE_SIZE, number>>;

const pack = promisify<Uint8Array, { level: number }, Buffer>(deflate), unpack = promisify<Uint8Array, { maxOutputLength: number }, Buffer>(inflate);
/** All that a clearing may touch. Whatever else lies in the folder is not ours. */
const ANSWER = /^([0-9a-f]{64})\.(?:answer|json)$/u, MASK = /^([0-9a-f]{64})\.\d+\.mask$/u, GONE = /^(([0-9a-f]{64})\.(?:answer|json))\.(\d+)-[0-9a-f]+\.gone$/u, USING = /^(\d+)-[0-9a-f]+\.using$/u, PART = /^[0-9a-f]{64}\.(?:(?:json|\d+\.mask)\.)?(\d+)(?:-[0-9a-f]+)?\.part$/u;
const BLOCK = 4096, LINE = 10, TRIES = 12;

/** The same for the same pixels; cg makes it of the same bytes (desktop/python/kernel.py). */
export const pictureDigest = (width: number, height: number, bytes: Uint8Array): string => createHash('sha256').update(`${width} ${height}\n`).update(bytes).digest('hex');
/** `tools`: which tools gave the answer. Another model or a changed tool has another name, and nothing kept from before counts for it. */
export const callDigest = (call: { readonly tools: string; readonly tool: string; readonly args: object; readonly pictures: readonly string[] }): string => createHash('sha256').update(JSON.stringify([call.tools, call.tool, call.args, call.pictures])).digest('hex');

const ownName = (): string => `${process.pid}-${randomBytes(6).toString('hex')}`;
/** In doubt it runs: then an answer stays longer than it had to. */
const isRunning = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code !== 'ESRCH'; } };
const isDone = (work: Promise<unknown>): Promise<boolean> => work.then(() => true, () => false);
const onDisk = (size: number): number => Math.ceil(size / BLOCK) * BLOCK;

/** Never over an answer that was laid there since: that one is good, and this one may have been on its way out because it was not. */
async function giveBack(gone: string, to: string): Promise<void> {
  // The facts of before have masks beside them: one step, so that either they are back or whoever takes them away has them.
  const isBack = !to.endsWith('.json') && (await isDone(link(gone, to)) || await isDone(access(to)));
  // Also on a disk that knows no second name for a file.
  await isDone(isBack ? unlink(gone) : rename(gone, to));
}

class NotWhole extends Error {}
const DAMAGE: ReadonlySet<unknown> = new Set(['ENOENT', 'ERR_BUFFER_TOO_LARGE', 'ERR_OUT_OF_RANGE', 'Z_BUF_ERROR', 'Z_DATA_ERROR', 'Z_NEED_DICT']);
/** Any other error, such as too little memory or too many open files, tells nothing about the answer, and another process may be using it. */
const isDamage = (error: unknown): boolean => error instanceof NotWhole || error instanceof SyntaxError || (error instanceof Error && DAMAGE.has((error as NodeJS.ErrnoException).code));

async function unpacked(packed: Uint8Array, size: unknown): Promise<Buffer> {
  const mask = await unpack(packed, { maxOutputLength: Math.max(1, Number(size)) });
  if (mask.length !== size) throw new NotWhole('A kept mask is not whole.');
  return mask;
}
async function answerIn(bytes: Buffer): Promise<DeskAnswer> {
  const end = bytes.indexOf(LINE), facts: unknown = JSON.parse(bytes.toString('utf8', 0, Math.max(0, end)));
  if (!isRecord(facts) || !isRecord(facts.value) || !Array.isArray(facts.masks) || !Array.isArray(facts.packed) || facts.packed.length !== facts.masks.length) throw new NotWhole('A kept answer is not whole.');
  let from = end + 1;
  const parts = facts.packed.map((size: unknown) => bytes.subarray(from, from += Number(size)));
  if (from !== bytes.length) throw new NotWhole('A kept answer is not whole.');
  return { value: facts.value, masks: await Promise.all(facts.masks.map((size: unknown, n) => unpacked(parts[n]!, size))) };
}
async function answerOfBefore(bytes: Buffer, maskAt: (n: number) => string): Promise<DeskAnswer> {
  const facts: unknown = JSON.parse(bytes.toString('utf8'));
  if (!isRecord(facts) || !isRecord(facts.value) || !Array.isArray(facts.masks)) throw new NotWhole('A kept answer is not whole.');
  return { value: facts.value, masks: await Promise.all(facts.masks.map(async (size: unknown, n) => unpacked(await readFile(maskAt(n)), size))) };
}

/** All prints that a running process uses. The notes of those that are gone go too. */
async function printsInUse(folder: string, names: readonly string[]): Promise<ReadonlySet<string>> {
  const prints = new Set<string>();
  for (const name of names) {
    const by = USING.exec(name);
    if (!by) continue;
    if (isRunning(Number(by[1]))) for (const print of (await readFile(join(folder, name), 'utf8').catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; return ''; })).split('\n')) prints.add(print);
    else await isDone(unlink(join(folder, name)));
  }
  return prints;
}

/** Takes the oldest answers away if the store is over its size, and what dead processes left. True: it is still over it, for what is left is in use. */
async function clear(folder: string, { least, most }: StoreSize): Promise<boolean> {
  const at = (name: string): string => join(folder, name), names = await readdir(folder), used = await printsInUse(folder, names);
  const answers: { readonly name: string; readonly print: string; readonly size: number; readonly last: number }[] = [], masks = new Map<string, string[]>(), taken: { readonly gone: string; readonly name: string; readonly print: string; readonly size: number }[] = [];
  for (const name of names) { const print = MASK.exec(name)?.[1]; if (print) masks.set(print, [...masks.get(print) ?? [], name]); }
  const weight = async (name: string): Promise<number> => stat(at(name)).then((is) => onDisk(is.size), () => 0);
  await Promise.all(names.map(async (name) => {
    const print = ANSWER.exec(name)?.[1], gone = GONE.exec(name), part = PART.exec(name);
    if (gone && !isRunning(Number(gone[3]))) taken.push({ gone: name, name: gone[1]!, print: gone[2]!, size: 0 });
    else if (part && !isRunning(Number(part[1]))) await isDone(unlink(at(name)));
    const is = print ? await stat(at(name)).catch(() => null) : null;
    if (print && is) answers.push({ name, print, size: onDisk(is.size) + (name.endsWith('.json') ? (await Promise.all((masks.get(print) ?? []).map(weight))).reduce((sum, one) => sum + one, 0) : 0), last: is.mtimeMs });
  }));
  let size = answers.reduce((sum, one) => sum + one.size, 0);
  if (size > most) for (const one of answers.filter(({ print }) => !used.has(print)).sort((a, b) => a.last - b.last)) {
    if (size <= least) break;
    const gone = `${one.name}.${ownName()}.gone`;
    size -= one.size;
    if (await isDone(rename(at(one.name), at(gone)))) taken.push({ gone, name: one.name, print: one.print, size: one.size });
  }
  if (!taken.length) return size > most;
  // Only what was written down before the renaming could have been read: this second look must come after it. Where it cannot be had, all is given back.
  const usedNow = await readdir(folder).then((now) => printsInUse(folder, now)).catch(() => null);
  for (const one of taken) {
    if (!usedNow || usedNow.has(one.print)) { size += one.size; await giveBack(at(one.gone), at(one.name)); continue; }
    // A reader may have taken it back since. Then it is not there to be unlinked, and its masks stay.
    if (await isDone(unlink(at(one.gone))) && one.name.endsWith('.json')) for (const mask of masks.get(one.print) ?? []) await isDone(unlink(at(mask)));
  }
  return size > most;
}

export function deskStore(folder: string, size: StoreSize = STORE_SIZE): DeskStore {
  const at = (name: string): string => join(folder, name), mine = at(`${ownName()}.using`), using = new Map<string, Promise<boolean>>();
  let isClosed = false, isOver = false, since = 0, clearing: Promise<void> | null = null, closing: Promise<void> | null = null;
  const use = async (print: string): Promise<void> => {
    if (isClosed) return;
    let noted = using.get(print);
    if (!noted) { noted = isDone(appendFile(mine, `${print}\n`)); using.set(print, noted); }
    if (!await noted) using.delete(print);
  };
  const look = (): Promise<void> => clearing ??= clear(folder, size).then((is) => { isOver = is; }, () => undefined).finally(() => { clearing = null; });

  /** Null: it is not there, or was not whole and is dropped. */
  const readAs = async (name: string, print: string): Promise<DeskAnswer | null> => {
    const file = await open(at(name), 'r').catch(() => null);
    if (!file) return null;
    try {
      const bytes = await file.readFile(), answer = await (name.endsWith('.json') ? answerOfBefore(bytes, (n) => at(`${print}.${n}.mask`)) : answerIn(bytes)), now = new Date();
      await isDone(utimes(at(name), now, now));
      return answer;
    } catch (error) {
      if (!isDamage(error)) return null;
      // Another process may have laid a whole one under the same name by now: that one is given back.
      const gone = at(`${name}.${ownName()}.gone`), { ino } = await file.stat();
      if (!await isDone(rename(at(name), gone))) return null;
      if ((await stat(gone).catch(() => null))?.ino !== ino) { await giveBack(gone, at(name)); return null; }
      if (await isDone(unlink(gone)) && name.endsWith('.json')) for (const one of await readdir(folder).catch(() => [])) if (MASK.exec(one)?.[1] === print) await isDone(unlink(at(one)));
      return null;
    } finally { await file.close(); }
  };
  const namesOf = async (print: string): Promise<readonly string[]> => await isDone(access(at(`${print}.answer`))) ? [`${print}.answer`] : (await readdir(folder).catch(() => [])).filter((name) => ANSWER.exec(name)?.[1] === print || GONE.exec(name)?.[2] === print);

  return {
    read: async (print) => {
      // Each of several processes that clear may put it aside and give it back once more, just as it is looked for: it is missing only where two looks find no name of it.
      for (let tries = 0, missed = 0; tries < TRIES && missed < 2; tries += 1) {
        const names = await namesOf(print);
        if (!names.length) { missed += 1; continue; }
        await use(print);
        for (const name of names) { const gone = GONE.exec(name); if (gone) await giveBack(at(name), at(gone[1]!)); }
        const found = await readAs(`${print}.answer`, print) ?? await readAs(`${print}.json`, print);
        if (found) return found;
      }
      return null;
    },
    keep: async (print, { masks, value }) => {
      await mkdir(folder, { recursive: true });
      await use(print);
      const packed = await Promise.all(masks.map((mask) => pack(mask, { level: 1 }))), head = Buffer.from(`${JSON.stringify({ value, masks: masks.map(({ length }) => length), packed: packed.map(({ length }) => length) })}\n`), part = at(`${print}.${ownName()}.part`);
      try { await writeFile(part, [head, ...packed]); await rename(part, at(`${print}.answer`)); } catch (error) { await isDone(unlink(part)); throw error; }
      since += packed.reduce((sum, { length }) => sum + length, head.length);
      if (since < size.each || isClosed) return;
      since = 0;
      // Nobody waits for it: a save takes no longer because the store is full. All other looks are at the close, where they slow no save beside them.
      void look();
    },
    close: () => closing ??= (async () => {
      isClosed = true;
      await Promise.all(using.values());
      await clearing;
      await isDone(unlink(mine));
      if (isOver || since > 0) await look();
    })(),
  };
}
