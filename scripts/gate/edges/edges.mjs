#!/usr/bin/env node
// @ts-check
// The structure ratchet: today's package order, network doors and giant files, held so they can only get better.
//
//   npm run edges:check              whole tree (about 3 s)
//   npm run edges:check -- --shrink  drop records the code no longer needs (never adds one)
//   npm run edges:check -- --record  re-record imports and sizes from the code. Safe for an integrator to run: once main
//                                    holds records it can only lower them, and it puts the files back if they would grow
//
// imports  A file may import its own layer and lower ones (layers.json). Type-only imports count too: a type that points
//          up is still a file that cannot move without the upper layer. A record says which kind it was, so a recorded
//          type import may not become a runtime one.
// network  Network calls, provider hosts, provider packages and key names appear only in the files under network/.
// size     A file over the limit may not pass its recorded size by more than a small allowance.
//
// Candidates come from a text search that over-matches; only files with a candidate are parsed, and the parse decides.
// So a comment or a type never fails, and the whole tree takes seconds. A specifier or host put together at run time from
// pieces is not seen: this finds a door someone opens in the ordinary way, and the page's content policy
// (src/lib/security/cspPolicy.ts) is what stops a request. The eslint rule `edges/structure` runs the same `inspect` on each linted file, which is how a
// landing (lint on the changed files only) meets this check before merge.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * @typedef {'value' | 'dynamic' | 'type'} ImportKind
 * @typedef {{ rule: 'imports' | 'network' | 'size', line: number, message: string }} Problem
 * @typedef {{ imports: Map<string, Map<string, ImportKind>>, network: Map<string, { uses: Set<string>, gate: string, reason: string }>, size: Map<string, number> }} Records
 */

const require = createRequire(import.meta.url);
const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(HERE, '../../..');
const DIR = 'scripts/gate/edges';
/** @type {{ order: string[], scriptsMayUse: string, paths: Record<string, string[]> }} */
export const LAYERS = JSON.parse(readFileSync(join(HERE, 'layers.json'), 'utf8'));
/** @type {{ hosts: string[], inertHosts: string[], packages: string[], keyNames: string[], keyModules: string[], gates: Record<string, string>, gateways: string[] }} */
const NETWORK = JSON.parse(readFileSync(join(HERE, 'network.json'), 'utf8'));

export const SIZE_LIMIT = 2000;
/** Lines a file may pass its record (or the limit) by, so a small fix lands. The record never rises, so this is shared by
 * everyone who edits the file, not given again to each landing. */
export const SIZE_ALLOWANCE = 20;
/** Lines a giant may sit below its record before the record must follow: small cuts by two lanes then do not meet there. */
export const SIZE_SLACK = 100;

const CODE = /\.[cm]?[jt]sx?$/;
const DECLARATION = /\.d\.[cm]?ts$/;
const TEST = /\.(?:test|spec)\.|(?:^|\/)(?:test|tests|__tests__|fixtures|testing)\/|\.(?:testkit|fixture|testUtils)\.|(?:TestFixture|TestSupport|TestUtils|TestHarness|testHelpers)s?\.tsx?$/i;
const SCANNED = /^(?:src|scripts|desktop)\/|^public\/[^/]+\.js$|^vite\.config\.ts$/;

/** @param {string} file */
export const isChecked = file => SCANNED.test(file) && CODE.test(file) && !DECLARATION.test(file) && !TEST.test(file) && !/held?out/i.test(file);

const escaped = (/** @type {string} */ text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const HOST = new RegExp(`(?:[\\w-]+\\.)*(?:${NETWORK.hosts.map(escaped).join('|')})(?![\\w-])`, 'g');
const KEY = new RegExp(`(?<![\\w-])(?:${NETWORK.keyNames.join('|')})(?![\\w-])`);
const PACKAGE = new RegExp(`^(?:node:)?(?:${NETWORK.packages.map(escaped).join('|')})(?:/|$)`);
// Any other outside address: what an image, a script tag, a stylesheet, a form or a link would be pointed at.
const ADDRESS = /(?:(?:https?|wss?):|^)\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi;
const INERT_HOST = new RegExp(`^(?:${NETWORK.inertHosts.map(escaped).join('|')}|[\\d.]+|.*\\.(?:invalid|localhost))$`, 'i');
const SOCKETS = new Set(['XMLHttpRequest', 'WebSocket', 'WebSocketStream', 'EventSource', 'RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport', 'sendBeacon', 'importScripts']);
const GLOBAL = /^(?:globalThis|window|self|navigator)$/;
const LOCATION = /^(?:(?:window|globalThis|self|document|top|parent)\.)?location$/;
const NETWORK_HINT = new RegExp([
  '(?:https?|wss?)://', '[\'"`]//[\\w-]+\\.', '\\b(?:globalThis|window|self|navigator)\\s*\\[\\s*[\'"`[(]', '\\blocation(?:\\.href)?\\s*=[^=]',
  '\\blocation\\.(?:assign|replace)\\b', '\\.open\\(', '\\bopenExternal\\b', '\\.rpc\\(', '\\.storage\\b', '[\'"`]electron[\'"`]', '\\bfetch\\b', ...SOCKETS, `['"\`](?:node:)?(?:${NETWORK.packages.map(escaped).join('|')})[/'"\`]`,
  // Their endings only: the leading repeats of HOST and KEY make a whole-tree search slow.
  ...NETWORK.hosts.map(escaped), ...NETWORK.keyNames.map(name => name.replace(/^\[A-Z\]\[[^\]]*\]\*/, '')), ...NETWORK.keyModules.map(path => posix.basename(path)),
].join('|'));
const LOCAL = /^(?:@\/|\.{1,2}\/|\/src\/)/;
const LOCAL_SPECIFIER = /['"`]((?:@\/|\.{1,2}\/|\/src\/)[^'"`\s]+)['"`]/g;

// ---- layers -----------------------------------------------------------------------------------------------------------

const PREFIXES = Object.entries(LAYERS.paths).flatMap(([layer, paths]) => paths.map(path => ({ layer, path })))
  .sort((a, b) => b.path.length - a.path.length);

/** @type {Map<string, string | null>} */
const layerCache = new Map();

/** The layer of a file: the longest matching entry of layers.json. An entry is a folder (`a/b/`), the files directly in
 * a folder (`a/b/*`), or the start of a name (`a/b/method`). @param {string} file @returns {string | null} */
export function layerOf(file) {
  let layer = layerCache.get(file);
  if (layer === undefined) {
    layer = PREFIXES.find(({ path }) => path.endsWith('/*') ? posix.dirname(file) === path.slice(0, -2) : file.startsWith(path))?.layer ?? null;
    layerCache.set(file, layer);
  }
  return layer;
}

/** Why `from` may not import `to`, or null. @param {string} from @param {string} to */
export function wrongWay(from, to) {
  const a = layerOf(from), b = layerOf(to);
  if (!a || !b || a === b) return null;
  const app = LAYERS.order.indexOf(a), target = LAYERS.order.indexOf(b);
  if (app >= 0) {
    if (target < 0) return `app code (${a}) may not import scripts/. Move the shared part into src/lib`;
    return target > app ? `${a} is below ${b}. Move the shared part down into ${a} or lower, or pass it in from the caller` : null;
  }
  if (target > LAYERS.order.indexOf(LAYERS.scriptsMayUse)) {
    return `scripts/ may use src/ only up to ${LAYERS.scriptsMayUse}, and this is ${b}. Move the part you need into src/lib and import it from there`;
  }
  return a === 'tools' && b === 'research'
    ? 'a tool people run may not depend on evaluation or research code. Move the shared part out of the research folder' : null;
}

// ---- one file ---------------------------------------------------------------------------------------------------------

/** @param {string} from @param {string} specifier */
function localBase(from, specifier) {
  const bare = specifier.replace(/[?#].*$/, '');
  return bare.startsWith('@/') ? `src/${bare.slice(2)}` : bare.startsWith('/src/') ? bare.slice(1)
    : posix.normalize(posix.join(posix.dirname(from), bare));
}

/** @param {string} base @param {string} root */
function resolveLocal(base, root) {
  const js = /\.([cm]?)js$/.exec(base);
  const candidates = [base, `${base}.ts`, `${base}.tsx`, `${base}.mts`, `${base}.mjs`, `${base}.js`, `${base}/index.ts`, `${base}/index.tsx`,
    ...(js ? [base.replace(/js$/, 'ts'), base.replace(/js$/, 'tsx')] : [])];
  return candidates.find(path => statSync(join(root, path), { throwIfNoEntry: false })?.isFile()) ?? null;
}

const STRENGTH = { type: 0, dynamic: 1, value: 2 };

/** What one file does that the rules care about, each with its first line.
 * @param {string} file @param {string} text @param {string} [root] */
export function inspect(file, text, root = ROOT) {
  /** @type {Map<string, { kind: ImportKind, line: number }>} */
  const imports = new Map();
  /** @type {Map<string, number>} */
  const network = new Map();
  /** @type {Map<string, string>} */
  const upward = new Map();
  let importsTestFile = false;
  for (const [, specifier] of text.matchAll(LOCAL_SPECIFIER)) {
    const base = localBase(file, specifier);
    if (file.startsWith('src/') && TEST.test(`${base}.ts`)) importsTestFile = true;
    // Asked of the bare path first: nearly every import points down, and then no file has to be looked up.
    if (upward.has(specifier) || !(wrongWay(file, base) || wrongWay(file, `${base}/index`))) continue;
    const to = resolveLocal(base, root);
    if (to && CODE.test(to) && wrongWay(file, to)) upward.set(specifier, to);
  }
  const lines = text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
  if (!upward.size && !importsTestFile && !NETWORK_HINT.test(text)) return { imports, network, lines };

  /** @type {import('typescript')} */
  const ts = require('typescript');
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, /x$/.test(file) ? ts.ScriptKind.TSX : undefined);
  const lineOf = (/** @type {import('typescript').Node} */ node) => tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1;
  const use = (/** @type {string} */ name, /** @type {import('typescript').Node} */ node) => { if (!network.has(name)) network.set(name, lineOf(node)); };
  const link = (/** @type {import('typescript').Node | undefined} */ specifier, /** @type {ImportKind} */ kind) => {
    if (!specifier || !ts.isStringLiteralLike(specifier)) return;
    if (kind !== 'type' && PACKAGE.test(specifier.text)) use(`package:${specifier.text.replace(/^node:/, '')}`, specifier);
    if (kind !== 'type' && NETWORK.keyModules.includes(localBase(file, specifier.text).replace(/\.ts$/, ''))) use('key', specifier);
    // Test files are not read, so app code that runs one would carry an unread door.
    if (kind !== 'type' && importsTestFile && LOCAL.test(specifier.text) && TEST.test(`${localBase(file, specifier.text)}.ts`)) use('test-file', specifier);
    const to = upward.get(specifier.text);
    const known = to && imports.get(to);
    if (to && (!known || STRENGTH[kind] > STRENGTH[known.kind])) imports.set(to, { kind, line: lineOf(specifier) });
  };
  /** @param {import('typescript').Node} node */
  const visit = node => {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause, named = clause?.namedBindings;
      const onlyTypes = clause && (clause.isTypeOnly
        || (!clause.name && named && ts.isNamedImports(named) && named.elements.length > 0 && named.elements.every(element => element.isTypeOnly)));
      link(node.moduleSpecifier, onlyTypes ? 'type' : 'value');
      if (!onlyTypes && named && ts.isNamedImports(named) && ts.isStringLiteralLike(node.moduleSpecifier) && node.moduleSpecifier.text === 'electron'
        && named.elements.some(element => (element.propertyName ?? element.name).text === 'net')) use('package:electron.net', node);
      return;
    }
    if (ts.isExportDeclaration(node)) {
      const named = node.exportClause;
      const onlyTypes = node.isTypeOnly || (named && ts.isNamedExports(named) && named.elements.length > 0 && named.elements.every(element => element.isTypeOnly));
      link(node.moduleSpecifier, onlyTypes ? 'type' : 'value');
      return;
    }
    if (ts.isImportTypeNode(node)) {
      if (ts.isLiteralTypeNode(node.argument)) link(node.argument.literal, 'type');
      return;
    }
    if (ts.isTypeQueryNode(node)) return;
    if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) link(node.arguments[0], 'dynamic');
      else if (ts.isIdentifier(node.expression) && node.expression.text === 'require') link(node.arguments[0], 'value');
      else if (ts.isPropertyAccessExpression(node.expression)) {
        const owner = node.expression.expression.getText(tree), method = node.expression.name.text;
        // The content policy does not limit where a page may navigate, and the address can carry data.
        if ((method === 'open' && GLOBAL.test(owner)) || (/^(?:assign|replace)$/.test(method) && LOCATION.test(owner)) || method === 'openExternal') use('leave-page', node);
        // The hosted client is handed around as a plain object, so its calls are the only sign of it.
        if (file.startsWith('src/') && (method === 'rpc' || (method === 'from' && /\bstorage$/.test(owner)))) use('hosted-client', node);
      }
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && LOCATION.test(node.left.getText(tree).replace(/\.href$/, ''))) use('leave-page', node);
    if (ts.isElementAccessExpression(node) && GLOBAL.test(node.expression.getText(tree)) && !ts.isStringLiteralLike(node.argumentExpression)
      && /['"`]/.test(node.argumentExpression.getText(tree))) use('computed-global', node);
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'URL' && node.arguments?.length === 2) {
      link(node.arguments[0], 'dynamic');
    }
    if (ts.isIdentifier(node)) {
      const { parent, text: name } = node;
      if (name === 'fetch' && readsFetch(ts, node)) use('fetch', node);
      else if (SOCKETS.has(name) && !ts.isTypeReferenceNode(parent)) use(name, node);
      if (KEY.test(name)) use('key', node);
    } else if (ts.isStringLiteralLike(node) || node.kind === ts.SyntaxKind.TemplateHead
      || node.kind === ts.SyntaxKind.TemplateMiddle || node.kind === ts.SyntaxKind.TemplateTail || ts.isJsxText(node)
      || node.kind === ts.SyntaxKind.RegularExpressionLiteral) {
      const literal = /** @type {import('typescript').LiteralLikeNode} */ (node).text.replaceAll('\\.', '.');
      for (const [host] of literal.matchAll(HOST)) use(`host:${host}`, node);
      for (const [, host] of literal.matchAll(ADDRESS)) if (!INERT_HOST.test(host)) use(`host:${host.toLowerCase()}`, node);
      if (/^node:/.test(literal) && PACKAGE.test(literal)) use(`package:${literal.slice(5)}`, node);
      if (KEY.test(literal)) use('key', node);
      if ((literal === 'fetch' || SOCKETS.has(literal)) && namesMember(ts, node)) use(literal, node);
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return { imports, network, lines };
}

/** A string that picks a member: `window['fetch']`, `const { 'fetch': send } = window`, `Reflect.get(window, 'fetch')`.
 * @param {import('typescript')} ts @param {import('typescript').Node} node */
function namesMember(ts, node) {
  const parent = ts.isComputedPropertyName(node.parent) ? node.parent.parent : node.parent;
  return ts.isElementAccessExpression(parent) || ts.isBindingElement(parent)
    || (ts.isCallExpression(parent) && ts.isPropertyAccessExpression(parent.expression) && parent.expression.expression.getText() === 'Reflect');
}

/** `fetch` read as a value: called, defaulted, passed on, or taken off any object (`scope.fetch`, Electron's `net.fetch`).
 * A key, a field or a parameter that is merely named fetch is not a door.
 * @param {import('typescript')} ts @param {import('typescript').Identifier} node */
function readsFetch(ts, node) {
  const { parent } = node;
  if (ts.isPropertyAccessExpression(parent) || ts.isShorthandPropertyAssignment(parent)) return true;
  if (ts.isBindingElement(parent) && ts.isVariableDeclaration(parent.parent.parent)) return true;
  // `({ fetch: send } = window)`
  if (ts.isPropertyAssignment(parent) && ts.isBinaryExpression(parent.parent.parent) && parent.parent.parent.left === parent.parent) return true;
  const named = /** @type {{ name?: unknown, propertyName?: unknown }} */ (/** @type {unknown} */ (parent));
  return named.name !== node && named.propertyName !== node && !ts.isTypeNode(parent);
}

// ---- records ----------------------------------------------------------------------------------------------------------

/** The record file an area's lines live in: the first folders of the path. @param {string} file */
export function areaOf(file) {
  const folders = posix.dirname(file).split('/').filter(part => part !== '.');
  return folders.slice(0, folders[1] === 'lib' && folders[2] === 'automation' ? 4 : 3).join('-') || 'root';
}

/** @param {string} [dir] @returns {Records} */
export function readRecords(dir = HERE) {
  /** @type {Records} */
  const records = { imports: new Map(), network: new Map(), size: new Map() };
  for (const [file, line] of recordLines(dir)) {
    const bad = () => new Error(`${DIR}/${file}: cannot read "${line}"`);
    if (file.startsWith('imports/')) {
      const row = /^(value|dynamic|type) (\S+) -> (\S+)$/.exec(line);
      if (!row) throw bad();
      const targets = records.imports.get(row[2]) ?? new Map();
      records.imports.set(row[2], targets.set(row[3], row[1]));
    } else if (file.startsWith('network/')) {
      const row = /^(\S+) \| (\S[^|]*) \| (\S+) \| (\S.*)$/.exec(line);
      if (!row) throw bad();
      if (!Object.hasOwn(NETWORK.gates, row[3])) throw new Error(`${DIR}/${file}: ${row[1]} has the gate "${row[3]}". Use one of ${Object.keys(NETWORK.gates).join(', ')} (${DIR}/network.json says what each means).`);
      records.network.set(row[1], { uses: new Set(row[2].trim().split(/\s+/)), gate: row[3], reason: row[4] });
    } else {
      const row = /^(\d+) (\S+)$/.exec(line);
      if (!row) throw bad();
      records.size.set(row[2], Number(row[1]));
    }
  }
  return records;
}

/** @param {string} dir @returns {[string, string][]} */
function recordLines(dir) {
  return ['imports', 'network', 'size'].flatMap(rule => existsSync(join(dir, rule))
    ? readdirSync(join(dir, rule)).filter(name => name.endsWith('.txt')).sort().flatMap(name => readFileSync(join(dir, rule, name), 'utf8')
      .split('\n').filter(line => line && !line.startsWith('#')).map(line => /** @type {[string, string]} */ ([`${rule}/${name}`, line]))) : []);
}

const SHRINK = `Run \`npm run edges:check -- --shrink\` and commit ${DIR}.`;

/** Every way one file departs from its records, in both directions.
 * @param {string} file @param {ReturnType<typeof inspect>} found @param {Records} records @returns {Problem[]} */
export function problemsOf(file, found, records) {
  /** @type {Problem[]} */
  const problems = [];
  const add = (/** @type {Problem['rule']} */ rule, /** @type {number} */ line, /** @type {string} */ message) => problems.push({ rule, line, message });
  const area = areaOf(file);
  if (/^(?:src|scripts)\//.test(file) && !layerOf(file)) {
    add('imports', 1, `This folder has no layer. Add it to ${DIR}/layers.json, in the lowest layer that holds everything it imports.`);
  }

  const known = records.imports.get(file);
  for (const [to, { kind, line }] of found.imports) {
    const recorded = known?.get(to);
    if (!recorded) add('imports', line, `Imports ${to} the wrong way: ${wrongWay(file, to)}. Fix the import; an exception for a new one is refused. (Only if you moved this file or its target: change the path on its line in ${DIR}/imports/.)`);
    else if (STRENGTH[kind] > STRENGTH[recorded]) add('imports', line, `${to} was a recorded ${recorded} import and is now a ${kind} one, which reaches further. Write it as ${recorded === 'type' ? '`import type`' : 'a lazy `import()`'} again, or remove the dependency. The record in ${DIR}/imports/${area}.txt may not be strengthened.`);
    else if (kind !== recorded) add('imports', line, `Good: ${to} is now only a ${kind} import, but ${DIR}/imports/${area}.txt still says ${recorded}. ${SHRINK}`);
  }
  for (const to of known?.keys() ?? []) {
    if (!found.imports.has(to)) add('imports', 1, `Good: the wrong-way import of ${to} is gone, but ${DIR}/imports/${area}.txt still allows it. ${SHRINK}`);
  }

  const door = records.network.get(file);
  for (const [name, line] of found.network) {
    if (!door?.uses.has(name)) {
      add('network', line, `New network use (${name}) outside the allowed files. Go through a gateway that already checks consent, limits and keys (${NETWORK.gateways.join('; ')}). `
        + `If this really is a new door, it changes what can leave the device: get that reviewed first, then edit ${DIR}/network/${area}.txt: ${door ? `add ${name} to this file's line` : `add the line "${file} | ${name} | <gate> | <what it can contact and what must be true first>"`}. The gate is one of the names in ${DIR}/network.json, and the reason is required.`);
    }
  }
  for (const name of door?.uses ?? []) {
    if (!found.network.has(name)) add('network', 1, `Good: this file no longer uses ${name}, but ${DIR}/network/${area}.txt still allows it. ${SHRINK}`);
  }

  const limit = records.size.get(file);
  if (found.lines > (limit ?? SIZE_LIMIT) + SIZE_ALLOWANCE) {
    const over = found.lines - (limit ?? SIZE_LIMIT) - SIZE_ALLOWANCE;
    add('size', 1, `${found.lines} lines: ${over} too many (${limit ? `recorded ${limit} in ${DIR}/size/${area}.txt` : `limit ${SIZE_LIMIT}`}, plus ${SIZE_ALLOWANCE} for small fixes). `
      + `Move at least ${over} lines into a new file beside this one and import them. The record may not be raised${limit ? '' : ', and a new giant file may not be recorded'}.`);
  } else if (limit && (found.lines <= SIZE_LIMIT || found.lines < limit - SIZE_SLACK)) {
    add('size', 1, `Good: down to ${found.lines} lines, but ${DIR}/size/${area}.txt still allows ${limit}. ${SHRINK}`);
  }
  return problems;
}

// ---- whole tree -------------------------------------------------------------------------------------------------------

/** @param {string} root @param {string[]} args */
function git(root, args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return result.status === 0 ? result.stdout : null;
}

/** @param {string} root */
function checkedFiles(root) {
  const listed = git(root, ['ls-files', '-z', '-co', '--exclude-standard', '--', 'src', 'scripts', 'desktop', 'public/*.js', 'vite.config.ts']);
  if (listed === null) throw new Error('git ls-files failed');
  return [...new Set(listed.split('\0'))].filter(file => isChecked(file) && existsSync(join(root, file))).sort();
}

const NO_BASE = `cannot find the commit this branch left ${process.env.GATE_BASE || 'origin/main'} at, so nothing shows whether the records grew. Fetch it, or name a commit in GATE_BASE.`;

/** The commit this branch left main at; null when main held no records there yet, undefined when it cannot be found.
 * @param {string} root */
function recordedBase(root) {
  const base = git(root, ['merge-base', 'HEAD', process.env.GATE_BASE || 'origin/main'])?.trim();
  if (!base) return undefined;
  return git(root, ['ls-tree', base, `${DIR}/layers.json`]) ? base : null;
}

/** Records that grew since the branch left main. A move may rewrite lines, so totals are compared, not lines.
 * @param {string} root @returns {string[]} */
function grownRecords(root) {
  const base = recordedBase(root);
  if (base === undefined) return [NO_BASE];
  if (!base) return [];
  const diff = git(root, ['diff', '--unified=0', '--no-renames', '--no-ext-diff', '--no-color', base, '--', `${DIR}/imports`, `${DIR}/size`]) ?? '';
  const untracked = (git(root, ['ls-files', '-z', '-o', '--exclude-standard', '--', `${DIR}/imports`, `${DIR}/size`]) ?? '').split('\0').filter(Boolean)
    .flatMap(file => readFileSync(join(root, file), 'utf8').split('\n').map(line => `+${line}`));
  let imports = 0, runtime = 0, files = 0, lines = 0;
  for (const row of [...diff.split('\n'), ...untracked]) {
    const sign = row[0] === '+' ? 1 : row[0] === '-' ? -1 : 0;
    const edge = /^[+-](value|dynamic|type) \S+ -> /.exec(row), size = /^[+-](\d+) \S+$/.exec(row);
    if (edge) { imports += sign; if (edge[1] !== 'type') runtime += sign; }
    if (size) { files += sign; lines += sign * Number(size[1]); }
  }
  return [
    ...(imports > 0 || runtime > 0 ? [`${DIR}/imports holds more wrong-way imports than main (${imports} more, ${runtime} of them runtime). Take the added lines out and fix the imports they allow: move the shared part to a lower layer.`] : []),
    ...(files > 0 || lines > 0 ? [`${DIR}/size allows more than main (${files} more files, ${lines} more lines). Put the old numbers back and move code out of the file instead.`] : []),
  ];
}

/** @param {string} rule @param {Map<string, string[]>} areas */
function writeAreas(rule, areas) {
  for (const name of readdirSync(join(HERE, rule))) {
    if (!name.endsWith('.txt') || areas.has(name.slice(0, -4))) continue;
    rmSync(join(HERE, rule, name));
  }
  for (const [area, lines] of areas) writeFileSync(join(HERE, rule, `${area}.txt`), `${lines.sort().join('\n')}\n`);
}

const recordFiles = () => ['imports', 'network', 'size'].flatMap(rule => readdirSync(join(HERE, rule)).map(name => join(HERE, rule, name)));
const snapshot = () => new Map(recordFiles().map(path => [path, readFileSync(path, 'utf8')]));
/** @param {Map<string, string>} files */
function restore(files) {
  for (const path of recordFiles()) if (!files.has(path)) rmSync(path);
  for (const [path, text] of files) writeFileSync(path, text);
}

/** @param {[string, string][]} rows file and line */
function byArea(rows) {
  /** @type {Map<string, string[]>} */
  const areas = new Map();
  for (const [file, line] of rows) areas.set(areaOf(file), [...areas.get(areaOf(file)) ?? [], line]);
  return areas;
}

/** @param {Map<string, ReturnType<typeof inspect>>} tree @param {Records} records @param {boolean} all add what is missing too
 * @param {boolean} first main holds no records yet, so a size may also be written higher */
function rewrite(tree, records, all, first) {
  /** @type {[string, string][]} */
  const imports = [], network = [], size = [];
  for (const [file, found] of tree) {
    for (const [to, { kind }] of found.imports) {
      const recorded = records.imports.get(file)?.get(to);
      if (!all && !recorded) continue;
      const keep = all || !recorded || STRENGTH[kind] < STRENGTH[recorded] ? kind : recorded;
      imports.push([file, `${keep} ${file} -> ${to}`]);
    }
    const door = records.network.get(file);
    const uses = [...door?.uses ?? []].filter(name => found.network.has(name));
    if (door && uses.length) network.push([file, `${file} | ${uses.join(' ')} | ${door.gate} | ${door.reason}`]);
    const limit = records.size.get(file);
    if (found.lines > SIZE_LIMIT + (limit || first ? 0 : SIZE_ALLOWANCE) && (all || limit)) {
      size.push([file, `${!limit || first || found.lines < limit - (all ? 0 : SIZE_SLACK) ? found.lines : limit} ${file}`]);
    }
  }
  writeAreas('imports', byArea(imports));
  writeAreas('network', byArea(network));
  writeAreas('size', byArea(size));
}

/** @type {Records | undefined} */
let lintRecords;
/** The per-file half of this check as an eslint plugin. Deleted files and grown records need the whole-tree run. */
export const eslintPlugin = {
  meta: { name: 'edges' },
  rules: {
    structure: {
      meta: { type: /** @type {const} */ ('problem'), schema: [] },
      /** @param {import('eslint').Rule.RuleContext} context */
      create(context) {
        const file = posix.relative(ROOT, context.filename);
        if (!isChecked(file)) return {};
        return {
          Program() {
            lintRecords ??= readRecords();
            for (const { line, message } of problemsOf(file, inspect(file, context.sourceCode.text), lintRecords)) {
              context.report({ loc: { line, column: 0 }, message });
            }
          },
        };
      },
    },
  },
};

/** @param {string[]} argv */
export function main(argv) {
  const started = performance.now();
  const tree = new Map(checkedFiles(ROOT).map(file => [file, inspect(file, readFileSync(join(ROOT, file), 'utf8'))]));
  let records = readRecords();
  if (argv.includes('--shrink') || argv.includes('--record')) {
    const all = argv.includes('--record');
    const before = snapshot();
    rewrite(tree, records, all, all && recordedBase(ROOT) === null);
    if (all && grownRecords(ROOT).length) {
      restore(before);
      console.error('FAIL edges records: --record would allow more than main does, or main could not be read, so nothing was written. Fix the problems below instead.');
    }
    records = readRecords();
  }
  /** @type {Record<string, string[]>} */
  const failures = { imports: [], network: [], size: [] };
  for (const [file, found] of tree) {
    for (const { rule, line, message } of problemsOf(file, found, records)) failures[rule].push(`${file}:${line} ${message}`);
  }
  for (const rule of /** @type {const} */ (['imports', 'network', 'size'])) {
    for (const file of records[rule].keys()) {
      if (!tree.has(file)) failures[rule].push(`${DIR}/${rule}/${areaOf(file)}.txt still lists ${file}, which is gone or moved. ${SHRINK} If you moved it, carry its lines over to the new path.`);
    }
  }
  const grown = grownRecords(ROOT);
  const count = Object.values(failures).flat().length + grown.length;
  for (const [rule, lines] of Object.entries(failures)) for (const line of lines) console.error(`FAIL edges ${rule}: ${line}`);
  for (const line of grown) console.error(`FAIL edges records: ${line}`);
  const edges = [...records.imports.values()].reduce((sum, targets) => sum + targets.size, 0);
  console.log(`edges: ${tree.size} files; recorded ${edges} wrong-way imports, ${records.network.size} network files, ${records.size.size} giant files; `
    + `${count ? `${count} problem(s)` : 'ok'} in ${((performance.now() - started) / 1000).toFixed(1)}s`);
  return count ? 1 : 0;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) process.exitCode = main(process.argv.slice(2));
