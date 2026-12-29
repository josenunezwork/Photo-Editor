/** The files a wish is about: what the box is handed of them, and the folder as a program leaves it. */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import type { ProgramBoxFacts, ProgramBoxGiven, ProgramBoxOutcome } from '@/lib/automation/generalImage/capability/programBox';
import { readProgramBoxFacts } from '@/lib/automation/generalImage/capability/programBoxFacts';

import { leftAlone } from '@/lib/automation/program/manyNames';

import { loadHandImage, saveHandImage } from '../../../scripts/hand/io';

const PHOTO = /\.(?:png|jpe?g|webp|tiff?)$/iu;
const list = (folder: string, under = ''): string[] => readdirSync(join(folder, under), { withFileTypes: true }).filter(({ name }) => !name.startsWith('.'))
  .flatMap((entry) => (entry.isDirectory() ? list(folder, join(under, entry.name)) : [join(under, entry.name)])).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));

export const filesIn = (folder: string): string[] => list(folder);

export function readGiven(folder: string, name: string): ProgramBoxGiven | null {
  try {
    if (!PHOTO.test(name)) return { bytes: new Uint8Array(readFileSync(join(folder, name))) };
    const { data, height, width } = loadHandImage(join(folder, name)).photo;
    return { width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
  } catch { return null; }
}

export const factsOf = (folder: string, name: string): Promise<ProgramBoxFacts> => readProgramBoxFacts(new Blob([readFileSync(join(folder, name))]), name, () => Promise.resolve(readGiven(folder, name)));

/** A fresh copy of the wish's files with everything the program made, renamed or answered: what the judge looks at. */
export async function leaveFolder(given: string, to: string, outcome: ProgramBoxOutcome | null, rests: unknown = null): Promise<void> {
  if (existsSync(to)) throw new Error(`${to} is there already.`);
  // As in the app: a question or a refusal leaves nothing behind.
  // It gets its name when all is in it: a run killed in the middle leaves no half folder that looks whole.
  const part = `${to}.part`, results = outcome?.answer?.did === 'done' ? outcome.results : [], place = (name: string): string => { mkdirSync(dirname(join(part, name)), { recursive: true }); return join(part, name); };
  rmSync(part, { recursive: true, force: true });
  mkdirSync(part, { recursive: true });
  // Each file is copied straight to its last name, so names may change places, and none stands in another's way.
  const names = new Map(results.flatMap((one) => (one.kind === 'move' ? [[one.from, one.name] as const] : [])));
  for (const name of filesIn(given)) copyFileSync(join(given, name), place(names.get(name) ?? name));
  for (const result of results) {
    if (result.kind === 'picture') await saveHandImage(place(result.name), result.width, result.height, result.bytes, result.quality === null ? {} : { quality: result.quality });
    else if (result.kind === 'photoshop' || result.kind === 'file') writeFileSync(place(result.name), result.bytes);
  }
  const { did = 'done', say = '', value = null } = outcome?.answer ?? {}, notes = results.flatMap((one) => (one.kind === 'photoshop' ? one.notes.map((note) => `${one.name}: ${note}`) : []));
  writeFileSync(join(part, 'reply.json'), JSON.stringify({ did, say: [say, leftAlone(filesIn(given), results, say) ?? '', ...notes].filter(Boolean).join('\n'), value, files: results.flatMap((one) => (one.kind === 'layer' ? [] : [one.name])), ...(rests ? { rests } : {}) }, null, 1));
  renameSync(part, to);
}
export const isFolder = (path: string): boolean => existsSync(path) && statSync(path).isDirectory();
