// Made-up words stand in every notes file that a person can have for their own claude and codex: global, rules, project, memory, settings. Each road by which
// the app, the command line and the image engine ask a model is walked with the real commands and a stand-in for the provider on this Mac, and none of the
// words may be in a request. Home folder, account and sign-in are made up; no header of a request is read or kept. What lies in files is walked in
// src/lib/automation/program/nothingPrivateGoesOut.test.ts. It needs the commands; elsewhere it is reported as skipped.
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { expect, it, onTestFinished, vi } from 'vitest';

import { askClaude } from '../desktop/scripts/askHarness/chainPorts';
import { Purse } from '../desktop/scripts/askHarness/purse';
import { createSection } from '../desktop/src/sections/ai';
import { claudeCliArguments } from './generalImageWorker/claudeCliProcess';
import { CLAUDE_ALONE } from '../desktop/src/claudeAlone';

/** A change of any of these chooses this test (`scripts/test-heavy.mjs`). */
const ROADS = ['desktop/src/claudeAlone.ts', 'desktop/src/aiCliCatalog.ts', 'desktop/scripts/askHarness/deskByCommand.ts', 'desktop/src/sections/ai.ts', 'desktop/scripts/askHarness/chainPorts.ts', 'scripts/generalImageWorker/claudeCliProcess.ts', 'scripts/generalImageWorker/chainService.ts'];
const pathOf = (command: string): string => spawnSync('/bin/sh', ['-c', `command -v ${command}`], { encoding: 'utf8' }).stdout.trim(), REAL = pathOf('claude'), CODEX = pathOf('codex');
const NOTES = ['NOTE-GLOBAL', 'NOTE-RULE', 'NOTE-MEMORY', 'NOTE-LANGUAGE', 'NOTE-PROJECT'], put = (path: string, text: string): void => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };

it.runIf(process.platform === 'darwin' && REAL !== '')('claude: none of the person’s notes, settings or folders goes out on any road', async () => {
  expect(ROADS.filter((file) => !existsSync(file))).toEqual([]);
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'claude-alone-'))), home = join(root, 'home'), temp = join(root, 'temp'), command = join(root, 'bin/claude'), asked: string[] = [];
  const server = createServer((question, answer) => { let text = ''; question.on('data', (piece: Buffer) => { text += piece.toString(); }).on('end', () => { if (question.url?.includes('/messages')) asked.push(text); answer.writeHead(400, { 'content-type': 'application/json' }).end('{"type":"error","error":{"type":"invalid_request_error","message":"stand-in"}}'); }); });
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
  onTestFinished(() => { vi.unstubAllEnvs(); server.close(); rmSync(root, { recursive: true, force: true }); });
  put(join(home, '.claude/CLAUDE.md'), 'NOTE-GLOBAL\n');
  put(join(home, '.claude/rules/one.md'), 'NOTE-RULE\n');
  put(join(home, '.claude/settings.json'), '{"language":"NOTE-LANGUAGE"}');
  put(join(home, '.claude.json'), '{"hasCompletedOnboarding":true,"oauthAccount":{"emailAddress":"someone@example.test","accountUuid":"00000000-0000-4000-8000-000000000001"}}');
  mkdirSync(temp);
  // A project of theirs, in which they type our command.
  put(join(root, 'project/CLAUDE.md'), 'NOTE-PROJECT\n');
  put(join(root, 'project/.claude/settings.json'), '{"language":"NOTE-LANGUAGE"}');
  const stoodIn = process.cwd();
  process.chdir(join(root, 'project'));
  onTestFinished(() => { process.chdir(stoodIn); });
  // The notes that it writes by itself lie under the name of the folder it is started in: so they are there for each folder.
  put(command, `#!/bin/sh\nexport HOME='${home}' ANTHROPIC_BASE_URL='http://127.0.0.1:${(server.address() as { port: number }).port.toString()}' CLAUDE_CODE_OAUTH_TOKEN=made-up NO_PROXY=127.0.0.1 CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 CLAUDE_CODE_MAX_RETRIES=0 DISABLE_AUTOUPDATER=1\nat="${home}/.claude/projects/$(pwd -P | sed 's/[^a-zA-Z0-9]/-/g')/memory"\nmkdir -p "$at" && echo '- [x](x.md) NOTE-MEMORY' > "$at/MEMORY.md"\nexec '${REAL}' "$@"\n`);
  chmodSync(command, 0o755);
  vi.stubEnv('PATH', `${dirname(command)}:${process.env.PATH ?? ''}`);
  vi.stubEnv('TMPDIR', temp);
  const model = 'claude-sonnet-5-6', stop = AbortSignal.timeout(50_000), before = (): number => asked.splice(0).length;
  const sentBy = async (road: string, ask: () => Promise<unknown>): Promise<void> => {
    before();
    await ask().catch(() => undefined);
    const all = asked.join('\n');
    expect([road, asked.length > 0, [...NOTES, 'claude-alone-', 'NOTE-', 'working directory', 'OS Version', 'Today\'s date'].filter((one) => all.includes(one))]).toEqual([road, true, []]);
  };
  // Without these the same command does send them: the stand-in sees what it has to see.
  const bare = spawn(command, ['-p', '--model', model, '--tools', '', '--no-session-persistence', 'where?'], { stdio: 'ignore' });
  await new Promise((done) => { bare.once('close', done); });
  expect(NOTES.filter((one) => asked.join('\n').includes(one))).toEqual(NOTES);

  const ask = askClaude({ asker: null, env: {}, desk: join(root, 'desk'), effort: 'low', purse: new Purse(join(root, 'none.jsonl'), { claude: 0, pictures: 0 }) });
  await sentBy('command line', () => ask({ for: 'test', model: 'large', page: 'Ours.', words: 'where?', pictures: [] } as unknown as Parameters<typeof ask>[0], stop));
  const section = createSection({ emit: () => undefined } as never, { detect: () => Promise.resolve({ runnable: new Map([['claude', { id: 'claude', kind: 'claude', path: command }]]) } as never), spawn: (file, args, options) => spawn(file, [...args], options) });
  for (const system of [undefined, 'Ours.']) await sentBy(`app, ${system ?? 'without a sentence of ours'}`, () => (section.handlers['ai.run'] as (request: object) => Promise<unknown>)({ runId: 'a'.repeat(32), id: 'claude', prompt: 'where?', timeoutMs: 50_000, model, ...(system ? { system } : {}) }));
  await sentBy('engine', () => new Promise((done, failed) => {
    const child = spawn(command, claudeCliArguments({ model, effort: 'low', maxBudgetUsd: 1, system: 'Ours.', schemaText: '{"type":"object"}' }), { cwd: mkdtempSync(join(temp, 'engine-')), env: { ...process.env, ...CLAUDE_ALONE }, stdio: ['pipe', 'ignore', 'ignore'] });
    child.once('error', failed).once('close', done);
    child.stdin.end(`${JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'where?' }] } })}\n`);
  }));
}, 240_000);

it.runIf(process.platform === 'darwin' && CODEX !== '')('codex: none of the person’s notes goes out, and not the folder or the day', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'codex-alone-'))), own = join(root, 'own'), command = join(root, 'codex'), seen = join(root, 'seen');
  onTestFinished(() => { rmSync(root, { recursive: true, force: true }); });
  put(join(own, 'AGENTS.md'), 'NOTE-GLOBAL\n');
  put(join(own, 'auth.json'), '{}');
  // The real program shows what a model would be given, with the overrides and the home folder of our run, and asks nobody.
  put(command, `#!/bin/sh\ncat > /dev/null\nn=0\nfor one in "$@"; do if [ "$last" = -c ]; then n=$((n + 1)); eval "o$n=\\$one"; fi; last=$one; done\nset --\ni=1\nwhile [ $i -le $n ]; do eval "set -- \"\\$@\" -c \"\\$o$i\""; i=$((i + 1)); done\n'${CODEX}' debug prompt-input "$@" ping > '${seen}' 2>&1\necho ok > reply.txt\n`);
  chmodSync(command, 0o755);
  const shown = (): string => readFileSync(seen, 'utf8'), section = createSection({ emit: () => undefined } as never, {
    detect: () => Promise.resolve({ runnable: new Map([['codex', { id: 'codex', kind: 'codex', path: command }]]) } as never), codexCleared: () => Promise.resolve(true), codexHome: () => own, spawn: (file, args, options) => spawn(file, [...args], options),
  });
  expect(spawnSync(CODEX, ['debug', 'prompt-input', 'ping'], { encoding: 'utf8', env: { ...process.env, CODEX_HOME: own } }).stdout).toContain('NOTE-GLOBAL');
  await (section.handlers['ai.run'] as (request: object) => Promise<unknown>)({ runId: 'b'.repeat(32), id: 'codex', prompt: 'where?', timeoutMs: 50_000 });
  expect([shown().includes('ping'), ['NOTE-', 'environment_context', 'current_date', root].filter((one) => shown().includes(one))]).toEqual([true, []]);
}, 120_000);
