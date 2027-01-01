// What the person's own claude command really sends beside our question, with its own program and a stand-in for the provider on this Mac. Home folder,
// account and sign-in are made up. It needs the command; elsewhere it is reported as skipped. No header of a request is read or kept.
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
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
const ROADS = ['desktop/src/claudeAlone.ts', 'desktop/src/sections/ai.ts', 'desktop/scripts/askHarness/chainPorts.ts', 'scripts/generalImageWorker/claudeCliProcess.ts', 'scripts/generalImageWorker/chainService.ts'];
const REAL = spawnSync('/bin/sh', ['-c', 'command -v claude'], { encoding: 'utf8' }).stdout.trim();
const NOTES = ['NOTE-GLOBAL', 'NOTE-RULE', 'NOTE-MEMORY', 'NOTE-LANGUAGE'], put = (path: string, text: string): void => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };

it.runIf(process.platform === 'darwin' && REAL !== '')('sends none of the person’s notes, settings or folders on any road, and no more than the cards say', async () => {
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
    expect([road, asked.length > 0, [...NOTES, 'claude-alone-', 'working directory', 'OS Version', 'Today\'s date'].filter((one) => all.includes(one))]).toEqual([road, true, []]);
  };
  // Without these the same command does send them: the stand-in sees what it has to see.
  const bare = spawn(command, ['-p', '--model', model, '--tools', '', '--no-session-persistence', 'where?'], { cwd: temp, stdio: 'ignore' });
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
  expect(readdirSync(temp).filter((one) => one.startsWith('ask-claude-'))).toEqual([]);
}, 240_000);
