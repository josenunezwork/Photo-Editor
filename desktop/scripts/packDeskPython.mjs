// Lays the desk's Python where electron-builder takes it from (`.tmp/desktop-python`, `.tmp/desktop-pydesk`): of the same files that deskPython.mjs takes for
// development, and laid anew each time, so that nothing which lies about on this Mac gets into the app. The code of the desk beside it, and one file with the licences of all of it. Then it signs every program and library, from the inside
// out, with the identity that electron-builder.yml names; electron-builder signs the app around it (`mac.signIgnore`).
//
// Only the ad hoc identity (`-`) was ever tried here. A Developer ID is written for and unproven: name it as `mac.identity`, set `hardenedRuntime`,
// and let packageEnv in packagePlan.mjs pass what the keychain needs. Apple's notary service has never seen this app.

import { execFileSync } from 'node:child_process';
import { closeSync, cpSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { load } from 'js-yaml';

import { compileAll, DESK, deskPythonPlace, layPython, PACKAGES, pinned, run } from './deskPython.mjs';
import { PACKER_FILES } from './packagePlan.mjs';

const desktopDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MACHO = new Set(['cffaedfe', 'cafebabe', 'cafebabf']);

function filesIn(folder) {
  return readdirSync(folder, { withFileTypes: true, recursive: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name)).sort();
}
function isMachO(file) {
  const start = Buffer.alloc(4), opened = openSync(file, 'r');
  try { readSync(opened, start, 0, 4, 0); } finally { closeSync(opened); }
  return MACHO.has(start.toString('hex'));
}

/** The code that a program at the desk needs, without tests and without what makes the Python. */
export const isDeskCode = (path) => (path.endsWith('.py') && !/(^|\/)(tests\/|test_)/u.test(path)) || path.endsWith('.sb');

/** What packs pictures again, with its codecs beside it: an app has no node_modules. */
export function layPacker(folder) {
  const codecs = { mozjpeg_enc: '@jsquash/jpeg', webp_enc_simd: '@jsquash/webp' };
  mkdirSync(join(folder, 'codecs'), { recursive: true });
  for (const name of PACKER_FILES) {
    const maker = codecs[basename(name, extname(name))];
    if (name === 'codecs/package.json') writeFileSync(join(folder, name), '{ "type": "module" }\n');
    else cpSync(maker ? join(desktopDir, '../node_modules', maker, 'codec/enc', basename(name)) : join(desktopDir, 'scripts/pydesk', name), join(folder, name));
  }
}

/** How `codesign` is called. A library has the team of the program only under a Developer ID: without one the program must be told to take it all the same. */
export function signArgs(identity, exceptions) {
  const isAdHoc = identity === '-', always = ['--force', '--sign', identity, '--options', 'runtime', isAdHoc ? '--timestamp=none' : '--timestamp'];
  return { library: always, program: [...always, '--identifier', 'app.gimpshop.desktop.python', ...(isAdHoc ? ['--entitlements', exceptions] : [])] };
}

export function signingIdentity({ hardenedRuntime, identity }) {
  if (typeof identity !== 'string') throw new Error('electron-builder.yml names no identity to sign with.');
  if (identity !== '-' && hardenedRuntime !== true) throw new Error('A real identity needs hardenedRuntime: true in electron-builder.yml, or Apple refuses the app.');
  return identity;
}

/** The Python as the app carries it. */
export async function layForApp(tree, list = pinned(), say = () => undefined) {
  await layPython(tree, list, say);
  // The print that names its place in a working copy: here it lies in another one (pydesk/lockedPython.ts, deskPrints).
  writeFileSync(join(tree, 'desk-is-ready'), basename(deskPythonPlace()));
}

/** Every licence that goes along, whole: of Python and what is built into it, and of each package and what lies inside that, wherever it lies. */
export function writtenLicences(tree) {
  const packages = join(tree, PACKAGES), { files } = pinned();
  const own = filesIn(packages).map((path) => relative(packages, path)).filter((path) => /(^|\/)(LICEN[CS]E|COPYING|NOTICE)[^/]*$|\.dist-info\/licenses\//u.test(path));
  const without = files.slice(1).map(({ name }) => name).filter((name) => { const [what, version] = name.split(' '); return !own.some((path) => path.startsWith(`${what.replaceAll('-', '_')}-${version}.dist-info/`)); });
  if (without.length > 0) throw new Error(`No licence was found for ${without.join(', ')}.`);
  const whole = (title, path) => `\n===== ${title} =====\n\n${readFileSync(path, 'utf8').trimEnd()}\n`;
  return [
    `Creative Gates carries a Python of its own, made of ${files.map(({ name }) => name).join(', ')}.\nEach part is under its own licence. They follow whole.\n\n${readFileSync(join(DESK, 'licences-first.txt'), 'utf8')}`,
    whole('Python', join(tree, 'lib/python3.12/LICENSE.txt')),
    whole('What is built into Python', join(DESK, 'licences-inside-python.txt')),
    // Some lie there twice.
    ...own.filter((path, at) => own.findIndex((one) => readFileSync(join(packages, one)).equals(readFileSync(join(packages, path)))) === at).map((path) => whole(path, join(packages, path))),
  ].join('');
}

async function pack() {
  const identity = signingIdentity(load(readFileSync(join(desktopDir, 'electron-builder.yml'), 'utf8')).mac);
  const out = join(desktopDir, '../.tmp'), tree = join(out, 'desktop-python'), code = join(out, 'desktop-pydesk');
  await layForApp(tree, pinned(), (line) => { process.stdout.write(`${line}\n`); });
  rmSync(code, { recursive: true, force: true });
  for (const path of execFileSync('git', ['ls-files', '-z'], { cwd: DESK, encoding: 'utf8' }).split('\0').filter(isDeskCode)) {
    mkdirSync(dirname(join(code, path)), { recursive: true });
    cpSync(join(DESK, path), join(code, path));
  }
  compileAll(join(tree, 'bin/python'), code);
  layPacker(code);
  writeFileSync(join(tree, 'LICENCES.txt'), writtenLicences(tree));
  const program = join(tree, 'bin/python'), libraries = filesIn(tree).filter((file) => file !== program && isMachO(file)), args = signArgs(identity, join(DESK, 'adhoc.entitlements'));
  for (let from = 0; from < libraries.length; from += 40) run('/usr/bin/codesign', [...args.library, ...libraries.slice(from, from + 40)]);
  run('/usr/bin/codesign', [...args.program, program]);
  for (let from = 0; from < libraries.length; from += 40) run('/usr/bin/codesign', ['--verify', '--strict', ...libraries.slice(from, from + 40)]);
  run('/usr/bin/codesign', ['--verify', '--strict', program]);
  process.stdout.write(`desk python: ${String(libraries.length + 1)} files signed with "${identity}"\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await pack();
