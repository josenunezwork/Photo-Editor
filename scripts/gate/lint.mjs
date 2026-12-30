#!/usr/bin/env node
// Lint front door: oxlint first for the rules it implements, then eslint for the rest.
//
// The rule split is DERIVED, never hand-listed: the eslint rules that apply to a plain `src/lib`
// file (the repo-wide block) are intersected with the rules oxlint implements, minus the explicit
// KEEP_IN_ESLINT set (rules whose semantics oxlint does not reproduce, or that only apply to a
// subtree). The rules oxlint implements are read from the committed snapshot
// `scripts/gate/oxlint-rules.txt`, so the split does not depend on which oxlint is installed.
// `--write-config` regenerates the snapshot from the installed `oxlint --rules` and then
// `scripts/gate/oxlintrc.json` from the split; tests pin both, so a rule added to eslint.config.js
// lands in eslint until the config is regenerated.
//
// GIMPSHOP_LINT=eslint (or a missing oxlint binary) runs plain eslint, exactly the old behaviour.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const repoRoot = join(here, '..', '..');
export const oxlintConfigPath = join(here, 'oxlintrc.json');
export const oxlintRulesPath = join(here, 'oxlint-rules.txt');
export const defaultOxlintBin = join(repoRoot, 'node_modules', '.bin', 'oxlint');
// GIMPSHOP_LINT_BIN_DIR lets the test substitute recording fakes for the real binaries.
const bin = (name) => join(process.env.GIMPSHOP_LINT_BIN_DIR ?? join(repoRoot, 'node_modules', '.bin'), name);

/** Rules oxlint knows by name but eslint keeps: different semantics, or scoped to a subtree. */
export const KEEP_IN_ESLINT = new Set([
  // `quotes` is a formatter rule oxlint does not implement; listed for documentation.
  'quotes',
  // Scoped blocks (src only, layering, per-directory options) and plugin rules.
  // oxlint reports 38 test-file findings eslint does not (measured 2026-12-10): stays in eslint.
  'no-unsafe-optional-chaining',
  // Configured with `{ allowEmptyCatch: true }`, whereas oxlintrc.json carries severities only.
  'no-empty',
  'no-restricted-imports',
  'no-restricted-syntax',
  'no-console',
  'react-hooks/rules-of-hooks',
  'react-hooks/exhaustive-deps',
]);

const sevOf = (v) => {
  const s = Array.isArray(v) ? v[0] : v;
  return s === 2 || s === 'error' ? 'error' : s === 1 || s === 'warn' ? 'warn' : 'off';
};

/** Parse `<plugin> <rule>` lines (the snapshot's format) into eslint name -> oxlint name. Only the eslint
 * and typescript plugins map onto rules eslint.config.js enables by those names. */
export function parseOxlintRules(text) {
  const map = new Map();
  for (const line of text.split('\n')) {
    const m = /^\S*\s*(eslint|typescript)\s+(\S+)$/.exec(line.trim());
    if (!m) continue;
    map.set(m[1] === 'eslint' ? m[2] : `@typescript-eslint/${m[2]}`, m[1] === 'eslint' ? m[2] : `typescript/${m[2]}`);
  }
  return map;
}

/** Names the INSTALLED oxlint implements. Throws when the binary runs but lists no rules, so a
 * broken or changed `--rules` format can never silently yield an empty split. Reads the JSON list: the
 * plain listing is a table in a terminal and a different, flat list when oxlint detects an AI agent. */
export function oxlintImplemented(oxlintBin = defaultOxlintBin) {
  const r = spawnSync(oxlintBin, ['--rules', '--format', 'json'], { encoding: 'utf8' });
  let listed = [];
  try { listed = JSON.parse(r.stdout ?? ''); } catch { /* reported below as an empty list */ }
  const map = parseOxlintRules(Array.isArray(listed) ? listed.map((rule) => `${rule.scope} ${rule.value}`).join('\n') : '');
  if (map.size === 0) {
    throw new Error(`${oxlintBin} --rules listed no eslint/typescript rules (status ${String(r.status)}${r.error ? `, ${r.error.message}` : ''})`);
  }
  return map;
}

/** The snapshot text for a rule map: one `<plugin> <rule>` line per rule, sorted. */
export function formatOxlintRules(map) {
  const lines = [...map.values()].map((ox) => (ox.startsWith('typescript/') ? `typescript ${ox.slice('typescript/'.length)}` : `eslint ${ox}`)).sort();
  return `# oxlint --rules, eslint and typescript plugins only. Regenerate: node scripts/gate/lint.mjs --write-config\n${lines.join('\n')}\n`;
}

/** Names oxlint implements, from the committed snapshot (independent of node_modules). */
export function oxlintSnapshot(path = oxlintRulesPath) {
  return parseOxlintRules(readFileSync(path, 'utf8'));
}

/** Effective repo-wide eslint rules (severity only) for a plain lower-layer source file. */
export async function eslintRules() {
  const { ESLint } = await import('eslint');
  const cfg = await new ESLint({ cwd: repoRoot }).calculateConfigForFile(join(repoRoot, 'src/lib/probe.ts'));
  const rules = {};
  for (const [k, v] of Object.entries(cfg.rules)) if (sevOf(v) !== 'off') rules[k] = sevOf(v);
  return rules;
}

export function splitRules(eslintSet, implemented) {
  const covered = {};
  const kept = [];
  for (const [name, sev] of Object.entries(eslintSet)) {
    const ox = implemented.get(name);
    if (ox && !KEEP_IN_ESLINT.has(name)) covered[name] = { ox, sev };
    else kept.push(name);
  }
  return { covered, kept: kept.sort() };
}

/** The top-level `ignores`-only object of eslint.config.js. Passed to oxlint as `--ignore-pattern`
 * flags (cwd-relative; an `ignorePatterns` key in the config would resolve against scripts/gate). */
export async function eslintIgnores() {
  const mod = await import(pathToFileURL(join(repoRoot, 'eslint.config.js')).href);
  const first = mod.default.find((c) => c.ignores && Object.keys(c).length === 1);
  return [...new Set(first.ignores)];
}

export async function buildOxlintConfig() {
  const { covered } = splitRules(await eslintRules(), oxlintSnapshot());
  const rules = {};
  for (const name of Object.keys(covered).sort()) rules[covered[name].ox] = covered[name].sev;
  return {
    $schema: '../../node_modules/oxlint/configuration_schema.json',
    plugins: ['typescript'],
    categories: { correctness: 'off' },
    rules,
  };
}

export function eslintArgs(coveredNames, extra = []) {
  const args = ['.', '--cache', '--cache-strategy', 'content', '--cache-location', 'node_modules/.cache/eslint/'];
  for (const n of coveredNames) args.push('--rule', `${n}: off`);
  return [...args, ...extra];
}

function run(cmd, args) {
  return spawnSync(cmd, args, { cwd: repoRoot, stdio: 'inherit' }).status ?? 1;
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--write-config')) {
    writeFileSync(oxlintRulesPath, formatOxlintRules(oxlintImplemented(bin('oxlint'))));
    writeFileSync(oxlintConfigPath, `${JSON.stringify(await buildOxlintConfig(), null, 2)}\n`);
    return 0;
  }
  const { covered, kept } = splitRules(await eslintRules(), oxlintSnapshot());
  if (argv.includes('--print-split')) {
    console.log(`oxlint (${Object.keys(covered).length}): ${Object.keys(covered).sort().join(', ')}`);
    console.log(`eslint keeps (${kept.length}): ${kept.join(', ')}`);
    return 0;
  }
  const passthrough = argv;
  if (process.env.GIMPSHOP_LINT === 'eslint' || !existsSync(bin('oxlint'))) {
    return run(bin('eslint'), eslintArgs([], passthrough));
  }
  const ox = run(bin('oxlint'), ['-c', oxlintConfigPath, '--deny-warnings', ...(await eslintIgnores()).flatMap((p) => ['--ignore-pattern', p]), ...passthrough.filter((a) => !a.startsWith('--fix')), '.']);
  const es = run(bin('eslint'), eslintArgs(Object.keys(covered), passthrough));
  return ox === 0 && es === 0 ? 0 : 1;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  process.exitCode = await main();
}
