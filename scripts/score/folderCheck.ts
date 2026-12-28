/**
 * How well `photos:check` says what is wrong with each photo of a folder. Offline, free, no model judges.
 *   npx vite-node scripts/score/folderCheck.ts -- --half count --out <folder> --make    only makes the pictures and their sums
 *   … --make --part 0/3    every third picture only, to make them side by side; then once without
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Half } from './folderCheckCases';
import { makeFolders } from './folderCheckMake';

const option = (name: string) => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; };
const half = (option('--half') ?? 'count') as Half, out = resolve(option('--out') ?? '.tmp/folder-check');
const photos = process.env.GIMPSHOP_FILM_PHOTOS ?? join(homedir(), '.gimpshop-tools/film-photos');

const part = option('--part')?.split('/').map(Number) as [number, number] | undefined;
const made = await makeFolders(half, photos, out, part);
if (part) process.exit(0);
writeFileSync(join(out, `${half}.json`), `${JSON.stringify(made.map(({ case: one, file, folder }) => ({ folder: folder.slice(out.length + 1), file, ...one, sha256: createHash('sha256').update(readFileSync(join(folder, file))).digest('hex') })), null, 1)}\n`);
process.stdout.write(`${String(made.length)} pictures in ${String(new Set(made.map(({ folder }) => folder)).size)} folders\n`);
