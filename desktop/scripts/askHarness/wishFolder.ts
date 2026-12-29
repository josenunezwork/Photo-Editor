/** The files a wish is about: what the box is handed of them, and the folder as a program leaves it. */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import type { ProgramBoxGiven, ProgramBoxOutcome } from '@/lib/automation/generalImage/capability/programBox';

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

/** A fresh copy of the wish's files with everything the program made, renamed or answered: what the judge looks at. */
export async function leaveFolder(given: string, to: string, outcome: ProgramBoxOutcome | null): Promise<void> {
  if (existsSync(to)) throw new Error(`${to} is there already.`);
  cpSync(given, to, { recursive: true });
  // As in the app: a question or a refusal leaves nothing behind.
  const results = outcome?.answer?.did === 'done' ? outcome.results : [], place = (name: string): string => { mkdirSync(dirname(join(to, name)), { recursive: true }); return join(to, name); };
  // Two files may change names with each other, so all of them step aside first.
  const moves = results.filter((one) => one.kind === 'move');
  moves.forEach(({ from }, index) => { renameSync(join(to, from), join(to, `.moving-${index.toString()}`)); });
  moves.forEach(({ name }, index) => { renameSync(join(to, `.moving-${index.toString()}`), place(name)); });
  for (const result of results) {
    if (result.kind === 'picture') await saveHandImage(place(result.name), result.width, result.height, result.bytes, result.quality === null ? {} : { quality: result.quality });
    else if (result.kind === 'photoshop' || result.kind === 'file') writeFileSync(place(result.name), result.bytes);
  }
  const { did = 'done', say = '', value = null } = outcome?.answer ?? {}, notes = results.flatMap((one) => (one.kind === 'photoshop' ? one.notes.map((note) => `${one.name}: ${note}`) : []));
  writeFileSync(join(to, 'reply.json'), JSON.stringify({ did, say: [say, ...notes].join('\n'), value, files: results.flatMap((one) => (one.kind === 'layer' ? [] : [one.name])) }, null, 1));
}
export const isFolder = (path: string): boolean => existsSync(path) && statSync(path).isDirectory();
