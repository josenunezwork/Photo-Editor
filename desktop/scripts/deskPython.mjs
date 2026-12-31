// Makes the Python of the desk (desktop/python/), the one Python that the Mac app ships and that we develop with. It takes the files that
// desktop/python/pinned.json names, from their makers, and refuses any whose length or SHA-256 is another. Nothing of them runs to install itself.
// The place is named by a print of that list, so a changed list makes a new Python beside the old one (desktop/scripts/pydesk/lockedPython.ts finds
// it the same way). `node desktop/scripts/deskPython.mjs` makes it once a Mac, `--where` only says the place.

import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DESK = resolve(dirname(fileURLToPath(import.meta.url)), '../python');
const LIST = join(DESK, 'pinned.json');
export const pinned = () => JSON.parse(readFileSync(LIST, 'utf8'));
const cache = () => join(homedir(), readFileSync(join(DESK, 'place.txt'), 'utf8').trim());
export const deskPythonPlace = () => join(cache(), createHash('sha256').update(readFileSync(LIST)).digest('hex').slice(0, 16));
export const PACKAGES = 'lib/python3.12/site-packages';

export function run(command, args, options = {}) {
  const { error, status, stderr } = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 1 << 26, ...options });
  if (error || status !== 0) throw new Error(`${command} ${args[0]} failed: ${error?.message ?? stderr.trim().slice(-600)}`);
}

/** Throws unless these are the very bytes that the list names. */
export function checkPinned(bytes, { name, bytes: length, sha256 }) {
  if (bytes.length !== length || createHash('sha256').update(bytes).digest('hex') !== sha256) throw new Error(`${name} is not the file that desktop/python/pinned.json names, so nothing was made of it.`);
}

/** Fetched once; one that lies here already is checked again. */
async function fetchPinned(file) {
  const kept = join(cache(), 'files', file.sha256);
  if (existsSync(kept)) { checkPinned(readFileSync(kept), file); return kept; }
  const reply = await fetch(file.url);
  if (!reply.ok) throw new Error(`${file.name} could not be fetched (${reply.status}).`);
  const bytes = Buffer.from(await reply.arrayBuffer());
  checkPinned(bytes, file);
  mkdirSync(dirname(kept), { recursive: true });
  const coming = `${kept}.${randomUUID()}`;
  writeFileSync(coming, bytes);
  renameSync(coming, kept);
  return kept;
}

/** Byte code that is taken as it is: nothing may be written beside it later, neither in the lock nor in a signed app. No path of this Mac goes into it. */
export function compileAll(python, folder) {
  run(python, ['-I', '-m', 'compileall', '-q', '-j', '4', '--invalidation-mode', 'unchecked-hash', '-s', folder, '-p', 'python', folder]);
}

/** The place of the desk's Python, made if it is not there. */
export async function makeDeskPython(say = () => undefined) {
  const place = deskPythonPlace();
  if (existsSync(join(place, 'desk-is-ready'))) return place;
  const { files: [python, ...wheels], leaveOut } = pinned(), making = `${place}.${randomUUID()}`, packages = join(making, PACKAGES), rules = `${making}.rules`;
  try {
    mkdirSync(packages, { recursive: true });
    writeFileSync(rules, leaveOut.join('\n'));
    say(`Fetching ${python.name}`);
    run('/usr/bin/tar', ['xf', await fetchPinned(python), '-C', making, '--strip-components', '1', '-X', rules]);
    renameSync(join(making, 'bin/python3.12'), join(making, 'bin/python'));
    for (const wheel of wheels) {
      say(`Fetching ${wheel.name}`);
      run('/usr/bin/tar', ['xf', await fetchPinned(wheel), '-C', packages, '-X', rules]);
    }
    compileAll(join(making, 'bin/python'), making);
    run(join(making, 'bin/python'), ['-I', '-B', '-c', 'import cv2, numpy, PIL.ImageCms, PIL.ImageFont, psd_tools, scipy.ndimage, scipy.sparse.linalg, scipy.optimize, scipy.interpolate, scipy.signal']);
    // Written last: without it one that was broken off counts as none.
    writeFileSync(join(making, 'desk-is-ready'), '');
    // Another working copy may have been quicker. One without the mark is what a break left behind.
    if (existsSync(join(place, 'desk-is-ready'))) return place;
    rmSync(place, { recursive: true, force: true });
    renameSync(making, place);
    return place;
  } finally { rmSync(making, { recursive: true, force: true }); rmSync(rules, { force: true }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const where = process.argv.includes('--where') ? deskPythonPlace() : `The desk has its Python: ${await makeDeskPython((line) => { process.stderr.write(`${line}\n`); })}`;
  process.stdout.write(`${where}\n`);
}
