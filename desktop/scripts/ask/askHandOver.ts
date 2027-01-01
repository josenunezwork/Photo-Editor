/**
 * The output folder of `npm run ask -- python`: what it is for, who writes to it now, and how results are laid into it. A wish (askPython.ts) and a
 * program of one's own (askProgram.ts) both go through here. Nothing of the person's is ever written over or taken away.
 */
import { accessSync, constants, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

import { freeName, oneLine } from '@/lib/automation/programBox/fileNames';

import { batchLock, heldClaims, stillHeld } from '../../../scripts/catalogue/batchJournal';
import { saidChanged, whyUnwritten } from '../pydesk/forPerson';
import type { Unchecked } from '../pydesk/pyDesk';
import { HIDDEN, printOf } from './askRecord';
import { Sentence } from './askWords';

/** `name`: as it lies in the output folder. `as`: as the program called it. */
export interface Laid { readonly name: string; readonly as?: string; readonly print: string }
/** What an output folder is for, and what this command laid into it: a file of ours that nobody changed since makes room for the next one. */
export interface Bound { readonly is: 'creative-gates-program'; readonly version: 1; readonly from: string; readonly laid: readonly Laid[] }
export interface ToLay { readonly name: string; readonly path: string }

export const recordIn = (out: string): string => join(out, HIDDEN, 'python');
const boundFile = (out: string): string => join(recordIn(out), 'bound.json'), real = (path: string): string => { try { return realpathSync.native(path); } catch { return path; } };
export function boundIn(out: string): Bound | null { try { return JSON.parse(readFileSync(boundFile(out), 'utf8')) as Bound; } catch { return null; } }
export function bindFolder(out: string, from: string, laid: readonly Laid[]): void {
  mkdirSync(recordIn(out), { recursive: true });
  writeFileSync(boundFile(out), `${JSON.stringify({ is: 'creative-gates-program', version: 1, from, laid } satisfies Bound, null, 1)}\n`);
}
/** Of a folder that is there. Throws where it is not this command's, or is for other photos. `mine`: a file of the person's that may lie there. `isNew`: a new wish, for which other photos do where nothing was made yet. */
export function boundTo(out: string, from: string, { isNew = false, mine = null }: { readonly isNew?: boolean; readonly mine?: string | null } = {}): Bound | null {
  const was = boundIn(out);
  if (was && real(was.from) !== real(from) && !(isNew && !was.laid.length)) throw new Sentence(`${out} is for ${was.from}. ${isNew ? 'Name' : 'Leave --in out to go on with that, or name'} a new folder after --out.`);
  const isOther = (name: string): boolean => name !== '.DS_Store' && join(out, name) !== mine && (name !== HIDDEN || existsSync(join(out, HIDDEN, 'asked.json')));
  if (!was && readdirSync(out).some(isOther)) throw new Sentence(`There are files in ${out} already that this command did not make, and none of them was changed. Name a new folder after --out.`);
  return was;
}

/** `claim`: the file that says so. */
export const busy = (out: string, claim: string): Sentence => new Sentence(`Another run is writing to ${out} right now. Wait for it, or name another folder after --out. If you are sure that none is, here or on another Mac, delete this file: ${claim}`);
export async function refuseBusy(out: string): Promise<void> {
  const hidden = join(out, HIDDEN);
  for (const one of [hidden, recordIn(out), join(hidden, '.batch-locks')]) try { accessSync(one, constants.R_OK | constants.W_OK | constants.X_OK); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Sentence(`The record of ${out} lies in ${one}, and nothing can be written there. Name another folder after --out.`); }
  const [claim] = await heldClaims(hidden);
  if (claim) throw busy(out, claim.path);
}
/** One run at a time. The lock of a process that is gone counts for nothing, also where its number has gone to another one since. */
export async function lockOut(out: string): Promise<() => Promise<void>> {
  await refuseBusy(out);
  mkdirSync(join(out, HIDDEN), { recursive: true });
  return batchLock(join(out, HIDDEN)).catch(async (error: unknown) => { await refuseBusy(out); throw error; });
}

const DESK = 'gimpshop-ask-python-';
/** A folder of this run alone, for copies of photos. Those of runs that were ended hard go. */
export async function openDesk(): Promise<string> {
  for (const name of readdirSync(tmpdir())) {
    const pid = name.startsWith(DESK) ? Number(/^\d+(?=-)/u.exec(name.slice(DESK.length))?.[0]) : NaN, left = join(tmpdir(), name);
    if (pid && !await stillHeld(pid, left)) try { rmSync(left, { recursive: true, force: true }); } catch { /* The next start tries again. */ }
  }
  return mkdtempSync(join(tmpdir(), `${DESK}${process.pid.toString()}-`));
}

/** A new wish begins with a record of its own; that of the last one moves beside it. What was laid out stays and is still known. */
export function beginRecord(out: string, from: string, laid: readonly Laid[]): string {
  const folder = recordIn(out);
  if (existsSync(folder)) { let n = 1; while (existsSync(`${folder}-${n.toString()}`)) n += 1; renameSync(folder, `${folder}-${n.toString()}`); }
  bindFolder(out, from, laid);
  return folder;
}

/** As it is typed in a shell. */
export const typedAs = (path: string): string => (/^[\w./~-]+$/u.test(path) && !path.startsWith('~') ? path : `'${path.replaceAll("'", String.raw`'\''`)}'`);

const isTaken = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false }) !== undefined, isFolder = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
const isWhole = (folder: string, file: string, print: string): boolean => lstatSync(join(folder, file), { throwIfNoEntry: false })?.isFile() === true && printOf(join(folder, file)) === print;
/** Where a run puts what it hands over: one try of two and a step of the ladder have a folder of their own for that. */
const HANDED = /(?:^|\/)(?:handed(?:\/looked-at)?|tries\/try-\d+)$/u;
/** Of what an earlier run laid out and a new one takes away: the folders in which it lies whole, in the records that moved aside. */
export function wholeIn(out: string, laid: readonly Laid[]): readonly string[] {
  const folders: string[] = [];
  for (let n = 1; existsSync(`${recordIn(out)}-${n.toString()}`); n += 1) {
    const record = `${recordIn(out)}-${n.toString()}`;
    folders.unshift(...readdirSync(record, { recursive: true, encoding: 'utf8' }).filter((one) => HANDED.test(one)).sort().map((one) => join(record, one)));
  }
  return [...new Set(laid.filter(({ name, print }) => isWhole(out, name, print)).flatMap(({ as, name, print }) => folders.find((one) => [as ?? name, basename(as ?? name)].some((file) => isWhole(one, file, print))) ?? []))];
}
/** Where the last run that made something counts: what an earlier one laid there goes, and is still in the record. All else stays as it is, and a name that is taken gets a number. */
export function layOut(out: string, wanted: readonly ToLay[], laid: readonly Laid[]): readonly Laid[] {
  const isThere = ({ name, print }: Laid): boolean => isWhole(out, name, print);
  if (laid.length === wanted.length && laid.every((one, n) => one.as === wanted[n]!.name && isThere(one) && printOf(wanted[n]!.path) === one.print)) return laid;
  for (const one of laid) if (isThere(one)) rmSync(join(out, one.name));
  return wanted.map(({ name: as, path }) => {
    const parts = as.split('/').map((part) => oneLine(part).trim() || 'file'), file = parts.pop()!;
    // A file of the person's can have the name of a folder that the program made.
    const folder = parts.reduce((under, part) => join(under, freeName(part, (name) => isTaken(join(out, under, name)) && !isFolder(join(out, under, name)))), '');
    mkdirSync(join(out, folder), { recursive: true });
    for (;;) {
      const name = join(folder, freeName(file, (one) => isTaken(join(out, folder, one))));
      // Somebody may take the name in between.
      try { copyFileSync(path, join(out, name), constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE); return { name, as, print: printOf(join(out, name)) }; } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    }
  });
}

/** What a program had finished before it stopped lies in a folder of this name, so that nobody takes it for a result. Whether a folder is ours says only the mark in it, for a person or a program may use the name, too. */
const NOT_CHECKED = 'not-checked', MARK = '.creative-gates-not-checked';
interface Marked { readonly is: 'creative-gates-not-checked'; /** A copy or one that the person renamed is theirs. */ readonly folder: string; readonly files: readonly { readonly name: string; readonly print: string }[] }
function markedIn(out: string, folder: string): Marked | null {
  const at = join(out, folder);
  if (!lstatSync(at, { throwIfNoEntry: false })?.isDirectory() || !lstatSync(join(at, MARK), { throwIfNoEntry: false })?.isFile()) return null;
  try { const mark = JSON.parse(readFileSync(join(at, MARK), 'utf8')) as Marked; return mark.is === 'creative-gates-not-checked' && mark.folder === folder && mark.files.every(({ name }) => name === basename(name)) ? mark : null; } catch { return null; }
}
function clearMarked(out: string, folder: string): void {
  const at = join(out, folder), mark = markedIn(out, folder);
  if (!mark) return;
  for (const { name, print } of mark.files) if (isWhole(at, name, print)) rmSync(join(at, name));
  rmSync(join(at, MARK));
  // Finder lays this into every folder that somebody opens.
  if (readdirSync(at).every((name) => name === '.DS_Store')) rmSync(at, { recursive: true });
}
/** What an earlier stop left goes. What the person changed or put there stays, and the folder is then theirs. A new result waits behind this: a folder that is shut is passed over. */
export function clearUnchecked(out: string): void {
  let folders: readonly string[] = [];
  try { folders = readdirSync(out); } catch { /* Whoever writes there next says so. */ }
  for (const folder of folders) try { clearMarked(out, folder); } catch { /* It stays, and its mark still says what it is. */ }
}
/** All of them or none. `lost`: why none. It throws nothing, for why the program stopped is still to be said. */
export function layUnchecked(out: string, { files: wanted, folder: from, lost }: Pick<Unchecked, 'files' | 'folder' | 'lost'>): { readonly folder: string; readonly files: readonly string[]; readonly lost: string | null } {
  if (lost !== undefined) return { folder: NOT_CHECKED, files: [], lost };
  const made: string[] = [];
  let at: string | null = null;
  try {
    clearUnchecked(out);
    const folder = freeName(NOT_CHECKED, (name) => isTaken(join(out, name))), files: { name: string; path: string; print: string }[] = [];
    for (const one of wanted) { const path = join(from, one); files.push({ name: freeName(oneLine(one).trim() || 'file', (name) => name === MARK || files.some((other) => other.name.toLowerCase() === name.toLowerCase())), path, print: printOf(path) }); }
    mkdirSync(join(out, folder));
    at = join(out, folder);
    // First, so that a run that is ended hard leaves nothing that nobody knows.
    writeFileSync(join(at, MARK), JSON.stringify({ is: 'creative-gates-not-checked', folder, files: files.map(({ name, print }) => ({ name, print })) } satisfies Marked), { flag: 'wx' });
    for (const { name, path } of files) {
      try { copyFileSync(path, join(at, name), constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') made.push(name); throw error; }
      made.push(name);
    }
    return { folder, files: files.map(({ name }) => name), lost: null };
  } catch (error) {
    if (at !== null) try { for (const name of [...made, MARK]) rmSync(join(at, name), { force: true }); rmdirSync(at); } catch { /* Somebody else laid something there, or nothing can be taken away either. */ }
    return { folder: NOT_CHECKED, files: [], lost: whyUnwritten((error as NodeJS.ErrnoException).code) };
  }
}
export const saidUnchecked = (out: string, { files, folder, lost }: ReturnType<typeof layUnchecked>, { changed, note, stayed }: Unchecked): string => (lost !== null ? `What it had finished before could not be handed over, for ${lost}.` : [
  `Not a result: ${files.length} ${files.length === 1 ? 'file' : 'files'} in ${join(out, folder)}: ${files.join(', ')}`,
  note, ...(changed.length ? [saidChanged(changed)] : []), ...(stayed.length ? [`Not among them: ${stayed.join('; ')}`] : []),
].join('\n'));
