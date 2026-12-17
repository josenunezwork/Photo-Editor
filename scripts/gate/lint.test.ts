import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs module without declarations
import * as lint from './lint.mjs';

const lintScript = join(__dirname, 'lint.mjs');
const tmps: string[] = [];
afterEach(() => { for (const d of tmps.splice(0)) rmSync(d, { recursive: true, force: true }); });

/** Fake oxlint/eslint binaries that append their argv (one JSON line) to a log and exit with a code. */
function fakeBins(oxExit: number, esExit: number) {
  const dir = mkdtempSync(join(tmpdir(), 'lint-fake-'));
  tmps.push(dir);
  const log = join(dir, 'calls.log');
  for (const [name, code] of [['oxlint', oxExit], ['eslint', esExit]] as const) {
    writeFileSync(join(dir, name), `#!/bin/sh\nnode -e 'require("fs").appendFileSync(process.argv[1], JSON.stringify([process.argv[2], process.argv.slice(3)])+"\\n")' "${log}" ${name} "$@"\nexit ${code}\n`);
    chmodSync(join(dir, name), 0o755);
  }
  return { dir, calls: () => { try { return readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as [string, string[]]); } catch { return []; } } };
}

function runLint(fake: ReturnType<typeof fakeBins>, env: Record<string, string> = {}) {
  const r = spawnSync(process.execPath, [lintScript], { env: { ...process.env, GIMPSHOP_LINT: '', GIMPSHOP_LINT_BIN_DIR: fake.dir, ...env }, encoding: 'utf8' });
  return r.status;
}

describe('lint rule split', () => {
  it('assigns every enabled eslint rule to exactly one of oxlint or eslint', async () => {
    const all = await lint.eslintRules();
    const { covered, kept } = lint.splitRules(all, lint.oxlintSnapshot());
    const names = Object.keys(all).sort();
    expect([...Object.keys(covered), ...kept].sort()).toEqual(names);
    expect(Object.keys(covered).filter((n) => kept.includes(n))).toEqual([]);
    expect(Object.keys(covered).length).toBeGreaterThan(20);
    for (const keep of lint.KEEP_IN_ESLINT) expect(covered[keep]).toBeUndefined();
    // custom/scoped rules the config relies on stay in eslint
    for (const n of ['no-restricted-syntax', 'no-restricted-imports', 'quotes', 'react-hooks/exhaustive-deps']) expect(kept).toContain(n);
  });

  it('keeps the committed oxlintrc.json in step with eslint.config.js', async () => {
    const committed = JSON.parse(readFileSync(join(__dirname, 'oxlintrc.json'), 'utf8'));
    expect(committed).toEqual(await lint.buildOxlintConfig());
  });

  it('keeps the committed oxlint-rules.txt in step with the installed oxlint --rules', (ctx) => {
    if (!existsSync(lint.defaultOxlintBin)) ctx.skip();
    const live: Map<string, string> = lint.oxlintImplemented();
    expect(live.size).toBeGreaterThan(100);
    expect(readFileSync(lint.oxlintRulesPath, 'utf8')).toBe(lint.formatOxlintRules(live));
  });

  it('reads the same rules from a terminal as from an AI agent session', (ctx) => {
    if (!existsSync(lint.defaultOxlintBin)) ctx.skip();
    const agentKeys = ['AI_AGENT', 'CLAUDECODE'];
    const saved = agentKeys.map((key) => [key, process.env[key]] as const);
    try {
      for (const key of agentKeys) delete process.env[key];
      const terminal = lint.oxlintImplemented();
      process.env['AI_AGENT'] = 'test';
      expect(lint.oxlintImplemented()).toEqual(terminal);
      expect(terminal.size).toBeGreaterThan(100);
    } finally {
      for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    }
  });

  it('fails loudly when oxlint --rules lists nothing, instead of an empty split', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lint-empty-'));
    tmps.push(dir);
    writeFileSync(join(dir, 'oxlint'), '#!/bin/sh\necho "## Rules (0 total)"\n');
    chmodSync(join(dir, 'oxlint'), 0o755);
    expect(() => lint.oxlintImplemented(join(dir, 'oxlint'))).toThrow(/listed no eslint\/typescript rules/);
    expect(() => lint.oxlintImplemented(join(dir, 'missing-oxlint'))).toThrow(/listed no/);
  });

  it('round-trips the snapshot format', () => {
    const snap: Map<string, string> = lint.oxlintSnapshot();
    expect(snap.get('no-var')).toBe('no-var');
    expect(snap.get('@typescript-eslint/no-explicit-any')).toBe('typescript/no-explicit-any');
    expect(lint.parseOxlintRules(lint.formatOxlintRules(snap))).toEqual(snap);
  });

  it('keeps the same severities as eslint for covered rules', async () => {
    const all = await lint.eslintRules();
    const { covered } = lint.splitRules(all, lint.oxlintSnapshot());
    const committed = JSON.parse(readFileSync(join(__dirname, 'oxlintrc.json'), 'utf8'));
    for (const [name, { ox, sev }] of Object.entries(covered) as [string, { ox: string; sev: string }][]) {
      expect(committed.rules[ox], name).toBe(sev);
    }
  });

  it('turns every covered rule off in the eslint pass and keeps the cache flags', async () => {
    const args: string[] = lint.eslintArgs(['no-var', 'no-empty']);
    expect(args).toContain('--cache');
    expect(args).toContain('node_modules/.cache/eslint/');
    expect(args.filter((a) => a.endsWith(': off'))).toEqual(['no-var: off', 'no-empty: off']);
  });
});

describe('lint.mjs runner', () => {
  it('runs oxlint with the eslint ignores, then eslint with covered rules off; both must pass', () => {
    const f = fakeBins(0, 0);
    expect(runLint(f)).toBe(0);
    const [ox, es] = f.calls();
    expect(ox[0]).toBe('oxlint');
    expect(ox[1]).toContain('--ignore-pattern');
    expect(ox[1]).toContain('public/**');
    expect(es[0]).toBe('eslint');
    expect(es[1]).toContain('no-var: off');
  });

  it('fails when oxlint fails, and still runs eslint', () => {
    const f = fakeBins(1, 0);
    expect(runLint(f)).toBe(1);
    expect(f.calls().map((c) => c[0])).toEqual(['oxlint', 'eslint']);
  });

  it('fails when eslint fails', () => {
    expect(runLint(fakeBins(0, 1))).toBe(1);
  });

  it('GIMPSHOP_LINT=eslint falls back to plain eslint with no rules switched off', () => {
    const f = fakeBins(1, 0);
    expect(runLint(f, { GIMPSHOP_LINT: 'eslint' })).toBe(0);
    const calls = f.calls();
    expect(calls.map((c) => c[0])).toEqual(['eslint']);
    expect(calls[0][1].some((a) => a.endsWith(': off'))).toBe(false);
  });
});
