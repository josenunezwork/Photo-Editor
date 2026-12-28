/**
 * How well `photos:check` says what is wrong with each photo of a folder. Offline, free, no model judges.
 *   npx vite-node scripts/score/folderCheck.ts -- --half count --out <folder> [--concurrency 2]
 *   … --make               only makes the pictures and their sums
 *   … --make --part 0/3    every third picture only, to make them side by side; then once without
 * Right: a good photo "goes as it is"; a spoiled one is given its word, `sure` or as something to look at. A photo turned
 * upright is right within 0.4 degrees.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Case, Half } from './folderCheckCases';
import { makeFolders } from './folderCheckMake';

const option = (name: string) => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; };
const half = (option('--half') ?? 'count') as Half, out = resolve(option('--out') ?? '.tmp/folder-check');
const photos = process.env.GIMPSHOP_FILM_PHOTOS ?? join(homedir(), '.gimpshop-tools/film-photos');

const part = option('--part')?.split('/').map(Number) as [number, number] | undefined;
const made = await makeFolders(half, photos, out, part);
if (part) process.exit(0);
writeFileSync(join(out, `${half}.json`), `${JSON.stringify(made.map(({ case: one, file, folder }) => ({ folder: folder.slice(out.length + 1), file, ...one, sha256: createHash('sha256').update(readFileSync(join(folder, file))).digest('hex') })), null, 1)}\n`);
process.stdout.write(`${String(made.length)} pictures in ${String(new Set(made.map(({ folder }) => folder)).size)} folders\n`);
if (process.argv.includes('--make')) process.exit(0);

interface Row { readonly photo: string; readonly answer: string; readonly say: string; readonly straightened?: number; readonly faults: readonly { readonly word: string; readonly sure: boolean }[] }
const rows = new Map<string, Row>(), folders = [...new Set(made.map(({ folder }) => folder))], started = Date.now();
for (const folder of folders) {
  // `run-…` is a new folder for each count: the command never writes over one.
  let run = 1;
  while (existsSync(`${folder}-run-${String(run)}`)) run += 1;
  const { stderr, stdout } = spawnSync('npm', ['run', '-s', 'photos:check', '--', '--in', folder, '--out', `${folder}-run-${String(run)}`, '--straighten', '--concurrency', option('--concurrency') ?? '2'], { encoding: 'utf8', maxBuffer: 1e8 });
  process.stdout.write(stderr);
  for (const line of stdout.split('\n').filter((one) => one.startsWith('{'))) { const row = JSON.parse(line) as Row; rows.set(`${folder}/${row.photo}`, row); }
}
/** The words that name the fault of a case. */
function wordOf({ fault: { gain }, word }: Case): string {
  if (word !== 'tinted' || !gain) return word;
  return gain[1] > gain[0] && gain[1] > gain[2] ? 'too green' : gain[2] > gain[0] ? 'too blue' : 'too yellow';
}
const kinds: Record<string, { of: number; right: number; look: number }> = {};
let right = 0, wrong = 0, worst = 0;
for (const { case: one, file, folder } of made) {
  const row = rows.get(`${folder}/${file}`)!, kind = kinds[one.word] ??= { of: 0, right: 0, look: 0 }, word = wordOf(one), other = made.filter((two) => two.folder === folder && two.case.photo === one.photo).map((two) => rows.get(`${folder}/${two.file}`)!);
  const found = (one.word === 'twice' ? other : [row]).flatMap(({ faults }) => faults).filter((fault) => fault.word === word), off = row.straightened === undefined ? 0 : Math.abs(row.straightened - (one.fault.turn ?? 0));
  const good = one.word === 'good' ? row.answer === 'goes as it is' && row.straightened === undefined : off <= 0.4 && (row.straightened !== undefined && word === 'crooked' || found.length > 0);
  kind.of += 1; worst = Math.max(worst, off);
  if (good) { right += 1; kind.right += 1; if (row.straightened === undefined && one.word !== 'good' && !found.some(({ sure }) => sure)) kind.look += 1; }
  else { if (row.answer === 'goes as it is') wrong += 1; process.stdout.write(`${one.photo} (${one.word}${one.full ? ', full strength' : ''} ${JSON.stringify(one.fault)}): ${row.answer}. ${row.say}\n`); }
}
process.stdout.write(`${JSON.stringify({ area: 'folder check', half, of: made.length, right, wrong, stopped: made.length - right - wrong, worstTurn: Number(worst.toFixed(2)), seconds: Math.round((Date.now() - started) / 1000), kinds })}\n`);
