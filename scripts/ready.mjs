#!/usr/bin/env node
// @ts-check
// Says in seconds what bookkeeping would stop this branch from landing, one line per problem with its fix.
//   node scripts/ready.mjs [--fix] [base]     base defaults to origin/main
// Exit 0: nothing here stops the landing. It does not run the type check, lint, the build or any test.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isChecked, readRecords, SIZE_ALLOWANCE, SIZE_LIMIT, SIZE_SLACK } from './gate/edges/edges.mjs';
import { findUnregisteredTreeWalkingTests, isTreeWalkingTestSource, loadContractLinks } from './gate/contractLinks.mjs';
import { LANDING_PINS } from './gate/landingPins.mjs';

const LINKS = 'scripts/gate/contractLinks.json';
const EDGES = 'scripts/gate/edges';
const DECLARE = 'scripts/methodLocalDigest/entries/declare';
const LOOK_CHECK = ['node_modules/vite-node/vite-node.mjs', 'scripts/methodLocalDigest/cli.ts', '--check'];
const BOUNDARY = 'scripts/gate/boundary.mjs';
const STATIC_CHECKS = ['docs:check', 'comments:check', 'ui:contract:check', 'edges:check', 'agent:parity:check', 'automation:check', 'automation:artifacts:check', 'hosted:check'];
const SHOWN = 12;

/**
 * @typedef {{ status: number, output: string }} Finished
 * @typedef {{ stops: string[], fixed: string[], notes: string[] }} Findings
 */

/** @returns {Findings} */
const nothing = () => ({ stops: [], fixed: [], notes: [] });

/** @param {string} root @param {string[]} args */
function tryGit(root, ...args) {
  const child = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  return { status: child.status ?? 1, output: child.stdout ?? '', error: child.stderr ?? '' };
}
/** @param {string} root @param {string[]} args */
function git(root, ...args) {
  const { status, output, error } = tryGit(root, ...args);
  if (status !== 0) throw new Error(`git ${args[0]}: ${error.trim()}`);
  return output;
}
const lines = (/** @type {string} */ text) => text.split('\n').filter(Boolean);
const zeroed = (/** @type {string} */ text) => text.split('\0').filter(Boolean);
const read = (/** @type {string} */ root, /** @type {string} */ file) => readFileSync(join(root, file), 'utf8');

/** Files this branch changes and still has, committed or not. @param {string} root @param {string} base */
function changedFiles(root, base) {
  return [...new Set([
    ...zeroed(git(root, 'diff', '--name-only', '--no-renames', '--diff-filter=d', '-z', `${base}...HEAD`)),
    ...zeroed(git(root, 'diff', '--name-only', '--no-renames', '--diff-filter=d', '-z', 'HEAD')),
    ...zeroed(git(root, 'ls-files', '--others', '--exclude-standard', '-z')),
  ])].filter(file => existsSync(join(root, file))).sort();
}

/** @param {string} root @param {string} base @param {boolean} fix */
export function mergeState(root, base, fix) {
  const found = nothing();
  const unmerged = zeroed(git(root, 'diff', '--name-only', '--diff-filter=U', '-z'));
  for (const file of unmerged.filter(file => LANDING_PINS.has(file))) {
    const main = tryGit(root, 'show', `${base}:${file}`);
    if (fix && main.status === 0) {
      writeFileSync(join(root, file), main.output);
      git(root, 'add', '--', file);
      found.fixed.push(`${file}: took the copy of ${base}.`);
    } else found.stops.push(`${file}: merge conflict. Fix: node scripts/ready.mjs --fix takes the copy of ${base}.`);
  }
  for (const file of unmerged.filter(file => !LANDING_PINS.has(file))) found.stops.push(`${file}: merge conflict. Fix: resolve it, then git add ${file}`);
  if (unmerged.length || tryGit(root, 'rev-parse', '-q', '--verify', 'MERGE_HEAD').status === 0) {
    if (!found.stops.length) found.stops.push('A merge is open. Fix: git commit --no-edit');
    return found;
  }
  const behind = Number(git(root, 'rev-list', '--count', `HEAD..${base}`));
  if (!behind) return found;
  const merge = tryGit(root, 'merge-tree', '--write-tree', '--name-only', '--no-messages', 'HEAD', base);
  if (merge.status > 1) throw new Error(`git merge-tree: ${merge.error.trim()}`);
  const conflicts = merge.status === 1 ? lines(merge.output).slice(1) : [];
  for (const file of conflicts.filter(file => !LANDING_PINS.has(file))) {
    found.stops.push(`${file}: will conflict with ${base}. Fix: git merge ${base}, resolve it, commit`);
  }
  if (!found.stops.length) {
    found.notes.push(`${behind} commit${behind === 1 ? '' : 's'} behind ${base}; it merges cleanly${conflicts.length ? ' (only the pin files differ, and those take its copy)' : ''}, so the landing can do it. The checks here read the branch as it is.`);
  }
  return found;
}

/** The list of editor files outside `src/`, which `npm run pins` refuses when it is wrong. @param {string} root */
async function editorSourceList(root) {
  const found = nothing();
  if (!existsSync(join(root, 'scripts/featureProjects/workingSet/editor-source.json'))) return found;
  // Loads TypeScript.
  const { checkEditorSourceList } = await import('./refresh-pins.mjs');
  found.stops.push(...checkEditorSourceList(root));
  return found;
}

/** Adds an entry beside its neighbour in the alphabet, so two lanes that both add one seldom touch the same lines. */
function withNonScanner(/** @type {string} */ text, /** @type {string} */ test, /** @type {string} */ reason) {
  const head = /"nonScanners": \[\n?/.exec(text);
  if (!head) throw new Error(`${LINKS}: no "nonScanners" list`);
  const start = head.index + head[0].length;
  const entry = `    {\n      "test": ${JSON.stringify(test)},\n      "reason": ${JSON.stringify(reason)}\n    }`;
  const entries = [...text.slice(start).matchAll(/^ {4}\{\n {6}"test": "([^"]+)"/gm)];
  if (!entries.length) return `${text.slice(0, head.index)}"nonScanners": [\n${entry}\n  ]${text.slice(text.indexOf(']', start) + 1)}`;
  const next = entries.find(match => match[1] > test);
  if (next) return `${text.slice(0, start + next.index)}${entry},\n${text.slice(start + next.index)}`;
  const last = entries[entries.length - 1];
  const end = text.indexOf('\n    }', start + last.index) + '\n    }'.length;
  return `${text.slice(0, end)},\n${entry}${text.slice(end)}`;
}

/** @param {string} root @param {boolean} fix */
export async function folderListingTests(root, fix) {
  const found = nothing();
  const path = join(root, LINKS);
  const { links, nonScanners } = loadContractLinks(path);
  const missing = findUnregisteredTreeWalkingTests({ root, links, nonScanners });
  for (const test of missing) {
    // Loads TypeScript, so only when there is something to judge.
    const { listsOnlyOwnTemporaryFolders } = await import('./ready/ownTemporaryFolders.mjs');
    if (!listsOnlyOwnTemporaryFolders(read(root, test))) {
      found.stops.push(`${test}: lists files and is not in ${LINKS}. Fix: if it reads the repository, add it under "links" with the paths it reads; if it lists only folders its own cases make, add it under "nonScanners" and say so`);
    } else if (fix) {
      writeFileSync(path, withNonScanner(readFileSync(path, 'utf8'), test, 'Lists only temporary folders its own cases make.'));
      found.fixed.push(`${test}: registered under "nonScanners" in ${LINKS}; it lists only temporary folders its own cases make.`);
    } else found.stops.push(`${test}: lists its own temporary folders and is not in ${LINKS}. Fix: node scripts/ready.mjs --fix`);
  }
  const registered = [...links, ...nonScanners].map(entry => entry.test);
  for (const test of new Set(registered.filter((name, at) => registered.indexOf(name) !== at))) found.stops.push(`${LINKS}: ${test} is listed twice. Fix: remove one entry`);
  for (const test of new Set(registered.filter(name => !existsSync(join(root, name))))) found.stops.push(`${LINKS}: ${test} does not exist. Fix: remove or rename its entry`);
  for (const { test } of nonScanners) {
    if (existsSync(join(root, test)) && !isTreeWalkingTestSource(read(root, test))) found.stops.push(`${LINKS}: ${test} no longer lists files. Fix: remove its "nonScanners" entry`);
  }
  const tracked = zeroed(git(root, 'ls-files', '-z'));
  for (const { test, include, exclude } of links) {
    if (!tracked.some(file => include.some(pattern => pattern.test(file)) && !exclude.some(pattern => pattern.test(file)))) {
      found.stops.push(`${LINKS}: the paths of ${test} match no file. Fix: correct its "include" patterns`);
    }
  }
  return found;
}

/**
 * Reads the verdict of `scripts/methodLocalDigest/cli.ts --check`; its refusal carries a ready declaration as one JSON line.
 * @param {string} root @param {Finished} check @param {boolean} fix
 */
export function savedLookDeclaration(root, { status, output }, fix) {
  const found = nothing();
  if (status === 0) return found;
  const template = /^\s*(\{"lane":.*\})$/m.exec(output)?.[1];
  if (!template) {
    const said = lines(output).find(line => /REFUSED|Error:/.test(line)) ?? lines(output)[0] ?? 'no output';
    found.stops.push(`Saved-Look check: ${said.replace(/^.*?(?:REFUSED|Error): /, '')} (npx vite-node ${LOOK_CHECK.slice(1).join(' ')})`);
    return found;
  }
  /** @type {string[]} */
  const files = JSON.parse(template).files;
  const choose = 'set "kind" to "equivalent" (no saved Look can come out differently) or "identity-change", and "reason" to the evidence (scripts/methodLocalDigest/README.md)';
  if (!fix) {
    found.stops.push(`Saved-Look code changed without a declaration: ${files.join(', ')}. Fix: node scripts/ready.mjs --fix writes it, then ${choose}`);
    return found;
  }
  const branch = tryGit(root, 'rev-parse', '--abbrev-ref', 'HEAD').output.trim();
  const name = branch.split('/').at(-1)?.toLowerCase().replace(/[^a-z0-9._-]/g, '-').replace(/^[^a-z0-9]+/, '') || 'lane';
  // An existing declaration keeps its files: adding one there would claim its kind for code nobody ruled on.
  let lane = name;
  for (let more = 2; existsSync(join(root, DECLARE, `${lane}.json`)); more += 1) lane = `${name}-${more}`;
  mkdirSync(join(root, DECLARE), { recursive: true });
  writeFileSync(join(root, DECLARE, `${lane}.json`), `${JSON.stringify({ lane, files, kind: '', reason: '' }, null, 2)}\n`);
  found.stops.push(`${DECLARE}/${lane}.json: written for ${files.join(', ')}, not finished. Fix: ${choose}`);
  return found;
}

/** What the text of the changed files shows by itself. @param {string} root @param {readonly string[]} changed */
export async function changedText(root, changed) {
  const found = nothing();
  for (const file of changed) {
    const text = read(root, file);
    if (/^<{7} /m.test(text) && /^>{7} /m.test(text)) found.stops.push(`${file}: conflict markers left in the file. Fix: resolve them`);
    if (file.endsWith('.md')) for (const [path] of text.matchAll(/scripts\/methodLocalDigest\/entries\/declare\/[a-z0-9][\w.-]*\.json/g)) {
      found.stops.push(`${file}: names ${path}, which the landing deletes. Fix: say "the lane's saved-Look declaration" without the path`);
    }
    if (!/\.test\.[cm]?[jt]sx?$/.test(file)) continue;
    if (/\bopen\w*Ledger\(/.test(text)) {
      // Loads TypeScript, so only when there is something to judge.
      const { unclosedLedgers } = await import('./ready/openLedgers.mjs');
      for (const { name, line } of unclosedLedgers(text)) found.stops.push(`${file}:${line}: opens the ledger ${name} and never closes it. Node fails the run when garbage collection closes its file. Fix: await ${name}.close() at the end of the test`);
    }
    const opens = /import\s*\{[^}]*\bopen\b[^}]*\}\s*from\s*['"](?:node:)?fs\/promises['"]/.test(text) ? /(?<![.\w])open\(/.test(text)
      : /['"](?:node:)?fs(?:\/promises)?['"]/.test(text) && /\b(?:fs|fsp|fsPromises|promises)\.open\(/.test(text);
    if (opens && !/\.close\(|\bawait using\b/.test(text)) found.notes.push(`${file}: opens a file and never closes it here. Node fails the run when garbage collection closes it; close it in a finally block.`);
  }
  return found;
}

/** @param {string} root @param {string} base */
function uncommitted(root, base) {
  const found = nothing();
  const files = zeroed(git(root, 'status', '--porcelain', '-z', '--no-renames')).map(row => row.slice(3));
  if (files.length) found.stops.push(`Not committed: ${files.slice(0, SHOWN).join(', ')}${files.length > SHOWN ? ` and ${files.length - SHOWN} more` : ''}. Fix: commit them`);
  else if (git(root, 'rev-list', '--count', `${base}..HEAD`).trim() === '0') found.notes.push(`This branch has nothing that ${base} does not.`);
  return found;
}

/**
 * One line per problem of a failed check: a line indented deeper than the one that opened the problem belongs to it.
 * @param {string} name @param {Finished} check
 */
export function staticCheck(name, { status, output }) {
  const found = nothing();
  if (status === 0) return found;
  const said = lines(output);
  const thrown = said.findIndex(line => /^\w*Error: /.test(line));
  /** @type {{ indent: number, text: string }[]} */
  const problems = [];
  for (const line of thrown < 0 ? said : said.slice(thrown)) {
    const text = line.trim(), indent = line.length - line.trimStart().length, last = problems.at(-1);
    // Notices docs:check and ui:contract:check also print on a clean tree, headings that only count, and the stack.
    if (!text || /^Package-script allowance .*delete it once landed|^Documentation completeness deferred|^(?:Ask|Control) contrast: |\d+ violation\(s\)$|failed:$|^at |^Node\.js v/.test(text)) continue;
    if (last && indent > last.indent) last.text += ` ${text}`;
    else problems.push({ indent, text: text.replace(/^\w*Error: /, '') });
  }
  for (const { text } of problems.slice(0, SHOWN)) found.stops.push(`${name}: ${text}`);
  if (problems.length > SHOWN) found.stops.push(`${name}: ${problems.length - SHOWN} more. Fix: npm run ${name} shows them all`);
  if (!problems.length) found.stops.push(`${name}: failed with exit ${status}. Fix: npm run ${name} shows why`);
  return found;
}

/** @param {string} root */
const edgeRecords = root => existsSync(join(root, EDGES)) ? readRecords(join(root, EDGES)) : { imports: new Map(), network: new Map(), size: new Map() };

/** `--shrink` drops the records of a path that is gone. After a rename a person has to carry them to the new path, so
 * they must still be there. @param {string} root @param {ReturnType<typeof edgeRecords>} records */
const everyRecordHasItsFile = (root, { imports, network, size }) =>
  [...imports.keys(), ...[...imports.values()].flatMap(targets => [...targets.keys()]), ...network.keys(), ...size.keys()].every(file => existsSync(join(root, file)));

/** @param {string} root @param {ReturnType<typeof edgeRecords>} before the records as they were before `edges:check -- --shrink` */
function loweredRecords(root, before) {
  const found = nothing(), after = edgeRecords(root);
  for (const [file, limit] of before.size) {
    const now = after.size.get(file);
    if (now !== limit) found.fixed.push(`${file}: size record ${now ? `lowered from ${limit} to ${now}` : `of ${limit} dropped, it is no longer a giant`}.`);
  }
  const links = (/** @type {typeof before} */ { imports, network }) => JSON.stringify([[...imports].map(([file, to]) => [file, ...to]), [...network].map(([file, { uses }]) => [file, ...uses])]);
  if (links(after) !== links(before)) found.fixed.push(`${EDGES}: dropped the import and network records the code no longer needs.`);
  return found;
}

/** Lines left in each giant file, or nearly giant one, that the branch changes. @param {string} root @param {readonly string[]} changed */
function linesLeft(root, changed) {
  const found = nothing(), { size } = edgeRecords(root);
  for (const file of changed.filter(isChecked)) {
    const lines = read(root, file).replace(/\n$/, '').split('\n').length, limit = (size.get(file) ?? SIZE_LIMIT) + SIZE_ALLOWANCE;
    if (lines <= limit && (size.has(file) || lines > SIZE_LIMIT - SIZE_SLACK)) found.notes.push(`${file}: ${limit - lines} line${limit - lines === 1 ? '' : 's'} left (${lines} of ${limit}).`);
  }
  return found;
}

/** @param {string} base @param {Finished} listing */
export function longTests(base, { status, output }) {
  const found = nothing();
  const files = lines(output).filter(line => /\.heavy\.test\.tsx?$/.test(line));
  if (status !== 0) found.stops.push(`Long tests: the list failed: ${lines(output)[0] ?? 'no output'}. Fix: npm run test:heavy -- --list --changed ${base}`);
  else if (files.length) found.notes.push(`${files.length} long test${files.length === 1 ? '' : 's'} can break from this change; they run after the merge, and not here:\n${files.map(file => `        ${file}`).join('\n')}\n      Run them: npm run test:heavy -- --changed ${base}`);
  return found;
}

/** @param {string} root @param {string} base @returns {(command: string, args: string[]) => Promise<Finished>} */
function runner(root, base) {
  return (command, args) => new Promise(done => {
    const child = spawn(command, args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GATE_BASE: base, NO_COLOR: '1' } });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', chunk => { output += chunk; });
    child.on('error', error => done({ status: 1, output: error.message }));
    child.on('close', status => done({ status: status ?? 1, output }));
  });
}

/**
 * @param {{ root: string, base?: string, fix?: boolean, run?: (command: string, args: string[]) => Promise<Finished> }} options
 * @returns {Promise<Findings>}
 */
export async function checkReady({ root, base = 'origin/main', fix = false, run = runner(root, base) }) {
  const all = nothing();
  const add = (/** @type {Findings} */ part) => { all.stops.push(...part.stops); all.fixed.push(...part.fixed); all.notes.push(...part.notes); };
  if (base.startsWith('origin/') && tryGit(root, 'fetch', '-q', 'origin', base.slice('origin/'.length)).status !== 0) {
    all.notes.push(`Could not fetch ${base}; compared with the copy already here.`);
  }
  if (tryGit(root, 'rev-parse', '-q', '--verify', `${base}^{commit}`).status !== 0) throw new Error(`No such commit: ${base}`);
  add(mergeState(root, base, fix));
  const unmerged = git(root, 'diff', '--name-only', '--diff-filter=U').trim() !== '';
  if (unmerged) {
    all.notes.push('The other checks wait until the merge is resolved.');
    return all;
  }
  const changed = changedFiles(root, base);
  add(await folderListingTests(root, fix));
  add(await changedText(root, changed));
  add(await editorSourceList(root));
  const records = edgeRecords(root);
  const shrink = fix && everyRecordHasItsFile(root, records);
  const [look, long, boundary, ...statics] = await Promise.all([
    run(process.execPath, LOOK_CHECK),
    run(process.execPath, ['scripts/test-heavy.mjs', '--list', '--changed', base]),
    run(process.execPath, [BOUNDARY, base]),
    ...STATIC_CHECKS.map(name => run('npm', ['run', '-s', name, ...(shrink && name === 'edges:check' ? ['--', '--shrink'] : [])])),
  ]);
  add(savedLookDeclaration(root, look, fix));
  add(staticCheck('boundary', boundary));
  statics.forEach((result, at) => add(staticCheck(STATIC_CHECKS[at], result)));
  if (shrink) add(loweredRecords(root, records));
  add(linesLeft(root, changed));
  add(longTests(base, long));
  add(uncommitted(root, base));
  return all;
}

async function main() {
  const args = process.argv.slice(2);
  const fix = args.includes('--fix');
  const rest = args.filter(arg => arg !== '--fix');
  if (rest.length > 1 || rest[0]?.startsWith('-')) {
    console.error('Usage: node scripts/ready.mjs [--fix] [base]');
    process.exitCode = 2;
    return;
  }
  const started = Date.now();
  const root = git(process.cwd(), 'rev-parse', '--show-toplevel').trim();
  const { stops, fixed, notes } = await checkReady({ root, base: rest[0], fix });
  for (const line of fixed) console.log(`FIXED ${line}`);
  for (const line of notes) console.log(`NOTE  ${line}`);
  for (const line of stops) console.log(`STOP  ${line}`);
  const seconds = Math.round((Date.now() - started) / 1000);
  console.log(stops.length ? `Not ready: ${stops.length} to fix (${seconds} s).`
    : `Ready: no bookkeeping stops this landing (${seconds} s). Not checked here: types, lint, tests, build, bundle size, and files the code leaves open.`);
  process.exitCode = stops.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
