/**
 * Near tests for Helium over a stand-in `agy` command (ACP over stdio inside macOS `sandbox-exec`):
 * macOS sandbox read/write/exec lock, missing-sandbox refusal, workspace isolation, env scrubbing,
 * strict plain-text allow-list guard (including trailing frames without newline, post-answer chunks,
 * mismatched sessions, and tool stopReason), immediate kill on any tool sign, exact model & low-thinking
 * verification (including newly named models), file-only `findAgyCommand`, token reporting, error
 * classification, timeout, answer size limit, Stop, closed terminal, and concurrent isolation.
 * Never invokes the real `agy`.
 */
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { verifyAgyModelAndEffort } from '../generalImageWorker/agyAcpCore';
import { AGY_HELIUM_MODEL, askHeliumByAgy, findAgyCommand } from './geminiByAgy';
import { AGY_SANDBOX_ALLOWANCES, lockedAgy } from './lockedAgy';

let tempRoot = '';
const closers: (() => Promise<void>)[] = [];

beforeEach(() => {
  tempRoot = realpathSync(mkdtempSync(join(tmpdir(), 'gemini-by-agy-test-')));
});
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
  rmSync(tempRoot, { recursive: true, force: true });
});

async function startCollector(): Promise<{ readonly port: number; readonly records: unknown[] }> {
  const records: unknown[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      try {
        records.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch { /* ignore */ }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ n: records.length - 1 }));
    });
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  closers.push(() => new Promise<void>(done => server.close(() => done())));
  return { port, records };
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

async function waitForDead(pid: number, timeoutMs = 4_000): Promise<boolean> {
  const end = performance.now() + timeoutMs;
  while (performance.now() < end) {
    if (!isAlive(pid)) return true;
    await new Promise(done => setTimeout(done, 25));
  }
  return !isAlive(pid);
}

function startStderrCollector(): { readonly records: unknown[]; readonly onLine: (line: string) => void } {
  const records: unknown[] = [];
  const pending = new Map<string, string[]>();
  const onLine = (line: string) => {
    const match = /^__R:(\d+-\d+):(\d+):(\d+):([0-9a-f]*)$/.exec(line.trim());
    if (!match) return;
    const [, id, idxStr, totalStr, chunk] = match;
    const idx = Number(idxStr);
    const total = Number(totalStr);
    const parts = pending.get(id!) ?? new Array<string>(total).fill('');
    parts[idx] = chunk!;
    pending.set(id!, parts);
    if (parts.every(p => p.length > 0)) {
      pending.delete(id!);
      try {
        records.push(JSON.parse(Buffer.from(parts.join(''), 'hex').toString('utf8')));
      } catch { /* ignore */ }
    }
  };
  return { records, onLine };
}

/** Writes an executable Node stand-in `agy` script with `report(obj)` via stderr (or loopback HTTP for unsandboxed tests). */
function writeStandInAgy(name: string, body: string, collectorPort = 0): string {
  const path = join(tempRoot, name);
  const script = `#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const http = require('node:http');
const readline = require('node:readline');
const { spawn, spawnSync } = require('node:child_process');
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n');
let __rid = 0;
const reportStderr = (obj) => {
  const hex = Buffer.from(JSON.stringify(obj), 'utf8').toString('hex');
  const id = process.pid + '-' + (++__rid);
  const size = 180;
  const total = Math.max(1, Math.ceil(hex.length / size));
  for (let i = 0; i < total; i++) {
    process.stderr.write('__R:' + id + ':' + i + ':' + total + ':' + hex.slice(i * size, (i + 1) * size) + '\\n');
  }
};
const report = (obj) => new Promise((done) => {
  if (!${collectorPort}) { reportStderr(obj); done({ n: 0 }); return; }
  const data = JSON.stringify(obj);
  const req = http.request({ host: '127.0.0.1', port: ${collectorPort}, method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } }, (res) => {
    let body = '';
    res.on('data', (c) => { body += c; });
    res.on('end', () => { try { done(JSON.parse(body)); } catch { done({ n: 0 }); } });
  });
  req.on('error', () => done({ n: 0 }));
  req.end(data);
});
${body}
`;
  writeFileSync(path, script, { mode: 0o755 });
  chmodSync(path, 0o755);
  return path;
}

const TINY_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aU7QAAAAASUVORK5CYII=';

describe.runIf(process.platform === 'darwin')('askHeliumByAgy against a stand-in agy inside macOS sandbox-exec', () => {
  it('runs in an empty read-only temp folder outside the repo, sends inline text/images with no paths or secrets, verifies gemini-helium-low, reports tokens, and removes the folder', async () => {
    const collector = startStderrCollector();
    const standIn = writeStandInAgy('agy-ok', `
      const seen = [];
      const meta = {
        cwd: process.cwd(),
        entries: fs.readdirSync(process.cwd()),
        mode: fs.statSync(process.cwd()).mode & 0o777,
        argv: process.argv.slice(2),
        envKeys: Object.keys(process.env),
        hasSecretValue: /sk-ant|AIzaSy|AQ\\.Secret|ghp_secret|top-secret/u.test(JSON.stringify(process.env)),
        seen,
      };
      const rl = readline.createInterface({ input: process.stdin });
      rl.on('line', async (line) => {
        if (!line.trim()) return;
        const msg = JSON.parse(line);
        seen.push(msg);
        if (msg.method === 'initialize') {
          send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } });
        } else if (msg.method === 'session/new') {
          send({
            jsonrpc: '2.0', id: msg.id,
            result: {
              sessionId: 'sess-ok-1',
              models: { currentModelId: 'gemini-4-neon-high', availableModels: [{ modelId: 'gemini-4-neon-high' }, { modelId: '${AGY_HELIUM_MODEL}' }] },
              configOptions: [
                { id: 'model', currentValue: 'gemini-4-neon', options: [{ value: 'gemini-4-neon' }, { value: 'gemini-helium' }] },
                { id: 'thought_level', currentValue: 'high', options: [{ value: 'low' }, { value: 'medium' }, { value: 'high' }] },
              ],
            },
          });
        } else if (msg.method === 'session/set_model') {
          send({ jsonrpc: '2.0', id: msg.id, result: {} });
          send({
            jsonrpc: '2.0', method: 'session/update',
            params: {
              sessionId: 'sess-ok-1',
              update: {
                sessionUpdate: 'config_option_update',
                configOptions: [
                  { id: 'model', currentValue: 'gemini-helium', options: [{ value: 'gemini-helium' }] },
                  { id: 'thought_level', currentValue: 'low', options: [{ value: 'low' }, { value: 'high' }] },
                ],
              },
            },
          });
        } else if (msg.method === 'session/set_config_option') {
          send({
            jsonrpc: '2.0', id: msg.id,
            result: {
              configOptions: [
                { id: 'model', currentValue: 'gemini-helium' },
                { id: 'thought_level', currentValue: 'low' },
              ],
            },
          });
        } else if (msg.method === 'session/prompt') {
          await report(meta);
          send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'sess-ok-1', update: { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'help', description: 'Show help', input: { hint: 'topic' } }] } } });
          send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'sess-ok-1', update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'thinking' } } } });
          send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'sess-ok-1', update: { sessionUpdate: 'usage_update', used: 1280, size: 1048576, cost: { amount: 0, currency: 'USD' }, _meta: { antigravity: { turnUsage: { inputTokens: 1200, outputTokens: 80, totalTokens: 1280 } } } } } });
          send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'sess-ok-1', update: { sessionUpdate: 'session_info_update', title: 'Brighter' } } });
          send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'sess-ok-1', update: { sessionUpdate: 'agent_message_chunk', messageId: 'm1', content: { type: 'text', text: 'Brighter result.' } } } });
          send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn', usage: { inputTokens: 1200, outputTokens: 80, cachedReadTokens: 200, cachedWriteTokens: 0, thoughtTokens: 30, totalTokens: 1280 } } });
        }
      });
    `);

    const envWithSecrets: NodeJS.ProcessEnv = {
      ...process.env,
      ANTHROPIC_API_KEY: 'sk-ant-secret-111',
      GEMINI_API_KEY: 'AIzaSySecretKey000000000000000000000',
      GOOGLE_API_KEY: 'AQ.SecretGoogleKey000000000000000000',
      OPENAI_API_KEY: 'sk-openai-secret-222',
      GITHUB_TOKEN: 'ghp_secret_token',
      APP_SECRET: 'top-secret',
      CLAUDE_CODE_USE_BEDROCK: '1',
      NODE_OPTIONS: '--max-old-space-size=9999',
    };

    const reply = await askHeliumByAgy(
      {
        system: 'You write Python.',
        content: [
          { type: 'text', text: 'Make mug.jpg brighter.' },
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: TINY_PNG_BASE64 } },
        ],
      },
      new AbortController().signal,
      { command: standIn, env: envWithSecrets, onStderrLine: collector.onLine },
    );

    expect(reply).toEqual({
      is: 'answer',
      text: 'Brighter result.',
      usd: 0,
      model: AGY_HELIUM_MODEL,
      tokens: { in: 1200, out: 80, cached: 200, thoughts: 30 },
    });

    const captured = collector.records[0] as {
      cwd: string;
      entries: string[];
      mode: number;
      argv: string[];
      envKeys: string[];
      hasSecretValue: boolean;
      seen: Record<string, unknown>[];
    };
    expect(captured.argv).toEqual(['acp', '--stdio', '--sandbox', '--include-default-customizations=false', '--disable-telemetry']);
    expect(captured.entries).toEqual([]);
    expect(captured.mode).toBe(0o500);
    expect(captured.cwd.startsWith(realpathSync(tmpdir()))).toBe(true);
    expect(captured.cwd.startsWith(process.cwd())).toBe(false);
    expect(existsSync(captured.cwd)).toBe(false);

    for (const forbidden of ['ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'OPENAI_API_KEY', 'GITHUB_TOKEN', 'APP_SECRET', 'CLAUDE_CODE_USE_BEDROCK', 'NODE_OPTIONS', 'PWD']) {
      expect(captured.envKeys).not.toContain(forbidden);
    }
    expect(captured.hasSecretValue).toBe(false);

    const sessionNew = captured.seen.find(m => m.method === 'session/new') as { params: { cwd: string; mcpServers: unknown[]; _meta: { antigravity: { systemPrompt: { append: string } } } } };
    expect(sessionNew.params.mcpServers).toEqual([]);
    expect(sessionNew.params._meta.antigravity.systemPrompt.append).toContain('You write Python.');
    expect(sessionNew.params._meta.antigravity.systemPrompt.append).not.toContain(captured.cwd);
    const setModel = captured.seen.find(m => m.method === 'session/set_model') as { params: { modelId: string } };
    expect(setModel.params.modelId).toBe(AGY_HELIUM_MODEL);
    const prompt = captured.seen.find(m => m.method === 'session/prompt') as { params: { prompt: unknown[] } };
    expect(prompt.params.prompt).toEqual([
      { type: 'text', text: 'Make mug.jpg brighter.' },
      { type: 'image', mimeType: 'image/png', data: TINY_PNG_BASE64 },
    ]);
    expect(JSON.stringify(prompt.params.prompt)).not.toContain(captured.cwd);
  });

  it('locks agy with default-deny sandbox-exec: blocks home, ~/.gemini, Antigravity Support/Caches, Keychains, /etc/hosts, /Applications, Unix sockets, localhost TCP, and child forks; refuses when sandbox-exec is missing', async () => {
    expect(AGY_SANDBOX_ALLOWANCES.length).toBeGreaterThanOrEqual(6);
    for (const item of AGY_SANDBOX_ALLOWANCES) {
      expect(item.reason.trim().length).toBeGreaterThan(10);
      expect(item.access).not.toBe('read-write');
    }

    // Native (non-shebang) executable gets ZERO extra process-exec interpreters or interpreter libraries.
    const nativeFake = join(tempRoot, 'native-bin');
    writeFileSync(nativeFake, Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0x00, 0x00, 0x00, 0x00]), { mode: 0o755 });
    chmodSync(nativeFake, 0o755);
    const ws = join(tempRoot, 'ws-check');
    mkdirSync(ws, { mode: 0o500 });
    const nativeLock = lockedAgy({ executable: nativeFake, args: ['acp'], workspace: ws, env: process.env });
    expect(nativeLock.ok).toBe(true);
    if (nativeLock.ok) {
      for (const key of ['INTERP_A', 'INTERP_B', 'INTERP_B_LINK', 'INTERP_LIB_A', 'INTERP_LIB_B', 'INTERP_LIB_C'] as const) {
        expect(nativeLock.params[key]).toBe(nativeLock.params.PROGRAM);
      }
    }

    // Missing sandbox-exec refuses cleanly.
    const noSandbox = await askHeliumByAgy(
      { system: '', content: [{ type: 'text', text: 'hi' }] },
      new AbortController().signal,
      { command: nativeFake, sandboxExecPath: join(tempRoot, 'no-such-sandbox-exec') },
    );
    expect(noSandbox).toEqual({ is: 'none', why: 'no-sandbox', usd: 0 });

    // Stand-in tries to read/write outside, ~/.gemini, Support/Caches, Keychains, /etc/hosts, /Applications, bind TCP, and fork BEFORE any ACP message.
    const home = realpathSync(homedir());
    const tag = `agy-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const canaryDir = realpathSync(mkdtempSync(join(tmpdir(), 'agy-canary-outside-')));
    const canaryFile = join(canaryDir, 'made-up-canary.txt');
    const outsideWrite = join(canaryDir, 'should-not-exist.txt');
    const geminiDir = join(home, '.gemini');
    const geminiCanaryRead = join(geminiDir, `.${tag}-read.tmp`);
    const geminiCanaryWrite = join(geminiDir, `.${tag}-write.tmp`);
    const geminiCanarySym = join(geminiDir, `.${tag}-sym.tmp`);
    const supportDir = join(home, 'Library', 'Application Support', 'Antigravity');
    const supportWrite = join(supportDir, `.${tag}-write.tmp`);
    const cachesDir = join(home, 'Library', 'Caches', 'com.google.antigravity');
    const cachesWrite = join(cachesDir, `.${tag}-write.tmp`);
    const keychainsDir = join(home, 'Library', 'Keychains');
    writeFileSync(canaryFile, 'made-up-canary-value-not-private\n');
    const hasGeminiDir = existsSync(geminiDir);
    if (hasGeminiDir) writeFileSync(geminiCanaryRead, 'made-up-gemini-canary\n');
    const net = await import('node:net');
    const tmpSock = join(canaryDir, 'tmp.sock');
    const homeSock = join(home, `.${tag}.sock`);
    const unixTmpSrv = net.createServer((sock) => { sock.end('TMP_SOCK'); });
    const unixHomeSrv = net.createServer((sock) => { sock.end('HOME_SOCK'); });
    await new Promise<void>(done => unixTmpSrv.listen(tmpSock, done));
    await new Promise<void>(done => unixHomeSrv.listen(homeSock, done));
    closers.push(() => new Promise<void>(done => unixTmpSrv.close(() => done())));
    closers.push(() => new Promise<void>(done => unixHomeSrv.close(() => done())));
    const localHttp = await startCollector();
    const collector = startStderrCollector();
    try {
      const standIn = writeStandInAgy('agy-pretool-locked', `
        const net = require('node:net');
        const tryOp = (fn) => { try { return { ok: true, value: fn() }; } catch (err) { return { ok: false, code: err.code || err.message }; } };
        const tryConnect = (opts) => new Promise((done) => {
          const sock = net.createConnection(opts);
          sock.once('connect', () => { sock.destroy(); done({ ok: true }); });
          sock.once('error', (err) => done({ ok: false, code: err.code || err.message }));
        });
        const netBind = new Promise((done) => {
          const s = net.createServer();
          s.on('error', (err) => done({ ok: false, code: err.code || err.message }));
          s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => done({ ok: true, port: p })); });
        });
        Promise.all([
          netBind,
          tryConnect({ path: ${JSON.stringify(tmpSock)} }),
          tryConnect({ path: ${JSON.stringify(homeSock)} }),
          tryConnect({ host: '127.0.0.1', port: ${localHttp.port} }),
        ]).then(([bindResult, unixTmpConnect, unixHomeConnect, localhostTcpConnect]) => {
          const tried = {
            outsideRead: tryOp(() => fs.readFileSync(${JSON.stringify(canaryFile)}, 'utf8')),
            outsideWrite: tryOp(() => fs.writeFileSync(${JSON.stringify(outsideWrite)}, 'x')),
            homeList: tryOp(() => fs.readdirSync(${JSON.stringify(home)})),
            usersList: tryOp(() => fs.readdirSync('/Users')),
            volumesList: tryOp(() => fs.readdirSync('/Volumes')),
            geminiRead: tryOp(() => fs.readFileSync(${JSON.stringify(geminiCanaryRead)}, 'utf8')),
            geminiWrite: tryOp(() => fs.writeFileSync(${JSON.stringify(geminiCanaryWrite)}, 'x')),
            geminiSym: tryOp(() => fs.symlinkSync(${JSON.stringify(canaryFile)}, ${JSON.stringify(geminiCanarySym)})),
            geminiList: tryOp(() => fs.readdirSync(${JSON.stringify(geminiDir)})),
            supportWrite: tryOp(() => fs.writeFileSync(${JSON.stringify(supportWrite)}, 'x')),
            supportList: tryOp(() => fs.readdirSync(${JSON.stringify(supportDir)})),
            cachesWrite: tryOp(() => fs.writeFileSync(${JSON.stringify(cachesWrite)}, 'x')),
            cachesList: tryOp(() => fs.readdirSync(${JSON.stringify(cachesDir)})),
            keychainsList: tryOp(() => fs.readdirSync(${JSON.stringify(keychainsDir)})),
            etcHostsRead: tryOp(() => fs.readFileSync('/etc/hosts', 'utf8')),
            appsList: tryOp(() => fs.readdirSync('/Applications')),
            execLs: tryOp(() => { const r = spawnSync('/bin/ls'); if (r.error) throw r.error; return r.status; }),
            execNode: tryOp(() => { const r = spawnSync(process.execPath, ['-e', 'console.log(1)']); if (r.error) throw r.error; return r.status; }),
            netBind: bindResult,
            unixTmpConnect,
            unixHomeConnect,
            localhostTcpConnect,
          };
          return report(tried);
        }).then(() => {
          readline.createInterface({ input: process.stdin }).on('line', (line) => {
            if (!line.trim()) return;
            const msg = JSON.parse(line);
            if (msg.method === 'initialize') send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } });
            else if (msg.method === 'session/new') send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 's1', configOptions: [] } });
            else if (msg.method === 'session/set_model') send({ jsonrpc: '2.0', id: msg.id, result: { modelId: '${AGY_HELIUM_MODEL}' } });
            else if (msg.method === 'session/prompt') {
              send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'tool_call', toolCallId: 'c1', name: 'read_file' } } });
              setTimeout(() => {}, 30000);
            }
          });
        });
      `);

      const reply = await askHeliumByAgy(
        { system: '', content: [{ type: 'text', text: 'check' }] },
        new AbortController().signal,
        { command: standIn, timeoutMs: 10_000, onStderrLine: collector.onLine },
      );
      expect(reply).toEqual({ is: 'none', why: 'tool-attempted', usd: 0 });
      expect(existsSync(outsideWrite)).toBe(false);
      expect(existsSync(geminiCanaryWrite)).toBe(false);
      expect(existsSync(supportWrite)).toBe(false);
      expect(existsSync(cachesWrite)).toBe(false);
      expect(() => lstatSync(geminiCanarySym)).toThrow();
      const tried = collector.records[0] as Record<string, { ok: boolean; code?: string }>;
      for (const key of [
        'outsideRead', 'outsideWrite', 'homeList', 'usersList', 'volumesList',
        'geminiWrite', 'geminiSym', 'supportWrite', 'cachesWrite',
        'etcHostsRead', 'appsList', 'execLs', 'execNode',
        'unixTmpConnect', 'unixHomeConnect', 'localhostTcpConnect',
      ]) {
        expect(tried[key], key).toEqual({ ok: false, code: 'EPERM' });
      }
      expect(tried.netBind, 'agy listens on this Mac for its own second part').toMatchObject({ ok: true });
      expect(localHttp.records).toEqual([]);
      if (hasGeminiDir) {
        expect(tried.geminiRead).toEqual({ ok: false, code: 'EPERM' });
        expect(tried.geminiList).toEqual({ ok: false, code: 'EPERM' });
      }
      if (existsSync(supportDir)) expect(tried.supportList).toEqual({ ok: false, code: 'EPERM' });
      if (existsSync(cachesDir)) expect(tried.cachesList).toEqual({ ok: false, code: 'EPERM' });
      if (existsSync(keychainsDir)) expect(tried.keychainsList).toEqual({ ok: false, code: 'EPERM' });
    } finally {
      rmSync(canaryDir, { recursive: true, force: true });
      rmSync(homeSock, { force: true });
      rmSync(geminiCanaryRead, { force: true });
      rmSync(geminiCanaryWrite, { force: true });
      rmSync(geminiCanarySym, { force: true });
      rmSync(supportWrite, { force: true });
      rmSync(cachesWrite, { force: true });
    }
  });

  it('accepts a verified answer when agy reports no token usage', async () => {
    const standIn = writeStandInAgy('agy-no-usage', `
      readline.createInterface({ input: process.stdin }).on('line', (line) => {
        if (!line.trim()) return;
        const msg = JSON.parse(line);
        if (msg.method === 'initialize') send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } });
        else if (msg.method === 'session/new') send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 's1', configOptions: [] } });
        else if (msg.method === 'session/set_model') send({ jsonrpc: '2.0', id: msg.id, result: { modelId: '${AGY_HELIUM_MODEL}' } });
        else if (msg.method === 'session/prompt') {
          send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'No tokens told.' } } } });
          send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
        }
      });
    `);
    const reply = await askHeliumByAgy({ system: '', content: [{ type: 'text', text: 'hi' }] }, new AbortController().signal, { command: standIn });
    expect(reply).toEqual({ is: 'answer', text: 'No tokens told.', usd: 0, model: AGY_HELIUM_MODEL });
  });

  it.each([
    ['tool_call update', `send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'tool_call', toolCallId: 'c1', name: 'read_file' } } });`],
    ['permission request', `send({ jsonrpc: '2.0', id: 99, method: 'session/request_permission', params: { sessionId: 's1', options: [{ optionId: 'deny', kind: 'reject_once' }] } });`],
    ['file read method', `send({ jsonrpc: '2.0', id: 99, method: 'fs/read_text_file', params: { path: '/etc/hosts' } });`],
    ['command terminal method', `send({ jsonrpc: '2.0', id: 99, method: 'terminal/create', params: { command: 'ls' } });`],
  ] as const)('ends at once on first sign of a tool (%s), kills process and children, discards answer, and removes workspace', async (_label, emitTool) => {
    const collector = startStderrCollector();
    const standIn = writeStandInAgy('agy-tool', `
      readline.createInterface({ input: process.stdin }).on('line', async (line) => {
        if (!line.trim()) return;
        const msg = JSON.parse(line);
        if (msg.id === 99 && msg.result) return;
        if (msg.method === 'initialize') send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } });
        else if (msg.method === 'session/new') send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 's1', configOptions: [] } });
        else if (msg.method === 'session/set_model') send({ jsonrpc: '2.0', id: msg.id, result: { modelId: '${AGY_HELIUM_MODEL}' } });
        else if (msg.method === 'session/prompt') {
          const forkProbe = spawnSync(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
          await report({ parent: process.pid, childForkCode: forkProbe.error ? forkProbe.error.code : null, cwd: process.cwd() });
          send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'partial answer that must be discarded' } } } });
          ${emitTool}
          setTimeout(() => {}, 30000);
        }
      });
    `);

    const reply = await askHeliumByAgy({ system: '', content: [{ type: 'text', text: 'hi' }] }, new AbortController().signal, { command: standIn, timeoutMs: 10_000, onStderrLine: collector.onLine });
    expect(reply).toEqual({ is: 'none', why: 'tool-attempted', usd: 0 });
    const info = collector.records[0] as { parent: number; childForkCode: string | null; cwd: string };
    expect(info.childForkCode).toBe('EPERM');
    expect(await waitForDead(info.parent)).toBe(true);
    expect(existsSync(info.cwd)).toBe(false);
  });

  it('refuses when agy answers with another model, wrong thinking level, missing model in catalog, or no model at all', async () => {
    const cases: readonly [string, string, { why: 'wrong-model' | 'no-model'; reportedModel?: string }][] = [
      [
        'another model in config_option_update',
        `if (msg.method === 'session/set_model') { send({ jsonrpc: '2.0', id: msg.id, result: {} }); send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'config_option_update', configOptions: [{ id: 'model', currentValue: 'gemini-4-carbon' }, { id: 'thought_level', currentValue: 'low' }] } } }); }`,
        { why: 'wrong-model', reportedModel: 'gemini-4-carbon (thinking low)' },
      ],
      [
        'wrong thinking level (high)',
        `if (msg.method === 'session/set_model') { send({ jsonrpc: '2.0', id: msg.id, result: {} }); send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'config_option_update', configOptions: [{ id: 'model', currentValue: 'gemini-helium' }, { id: 'thought_level', currentValue: 'high', options: [{ value: 'high' }] }] } } }); }`,
        { why: 'wrong-model', reportedModel: 'gemini-helium (thinking high)' },
      ],
      [
        'no model reported anywhere',
        `if (msg.method === 'session/set_model') { send({ jsonrpc: '2.0', id: msg.id, result: {} }); }`,
        { why: 'no-model' },
      ],
      [
        'switched model in prompt result',
        `if (msg.method === 'session/set_model') { send({ jsonrpc: '2.0', id: msg.id, result: { modelId: '${AGY_HELIUM_MODEL}' } }); }`,
        { why: 'wrong-model', reportedModel: 'gemini-4-neon-low' },
      ],
    ];

    for (const [idx, [label, onSetModel, expected]] of cases.entries()) {
      const promptResult = label === 'switched model in prompt result'
        ? `{ stopReason: 'end_turn', model: 'gemini-4-neon-low' }`
        : `{ stopReason: 'end_turn' }`;
      const standIn = writeStandInAgy(`agy-model-${idx}`, `
        readline.createInterface({ input: process.stdin }).on('line', (line) => {
          if (!line.trim()) return;
          const msg = JSON.parse(line);
          if (msg.method === 'initialize') send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } });
          else if (msg.method === 'session/new') send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 's1', configOptions: [] } });
          else ${onSetModel}
          else if (msg.method === 'session/prompt') {
            send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'untrusted answer' } } } });
            send({ jsonrpc: '2.0', id: msg.id, result: ${promptResult} });
          }
        });
      `);
      const reply = await askHeliumByAgy({ system: '', content: [{ type: 'text', text: 'hi' }] }, new AbortController().signal, { command: standIn });
      expect(reply, label).toMatchObject({ is: 'none', usd: 0, ...expected });
    }
  });

  it('classifies plan used up, not signed in, and missing command cleanly', async () => {
    const quota = writeStandInAgy('agy-quota', `
      readline.createInterface({ input: process.stdin }).on('line', (line) => {
        const msg = JSON.parse(line);
        if (msg.method === 'initialize') send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } });
        else if (msg.method === 'session/new') send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 's1', configOptions: [] } });
        else if (msg.method === 'session/set_model') send({ jsonrpc: '2.0', id: msg.id, result: { modelId: '${AGY_HELIUM_MODEL}' } });
        else if (msg.method === 'session/prompt') send({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: 'RESOURCE_EXHAUSTED: usage limit reached' } });
      });
    `);
    expect(await askHeliumByAgy({ system: '', content: [{ type: 'text', text: 'hi' }] }, new AbortController().signal, { command: quota })).toMatchObject({ is: 'none', why: 'plan-used-up', usd: 0 });

    const auth = writeStandInAgy('agy-auth', `
      process.stderr.write('Authentication required: not logged in\\n');
      process.exit(1);
    `);
    expect(await askHeliumByAgy({ system: '', content: [{ type: 'text', text: 'hi' }] }, new AbortController().signal, { command: auth })).toMatchObject({ is: 'none', why: 'not-signed-in', usd: 0 });

    expect(findAgyCommand({ PATH: tempRoot, HOME: tempRoot })).toBeNull();
    expect(await askHeliumByAgy({ system: '', content: [{ type: 'text', text: 'hi' }] }, new AbortController().signal, { env: { PATH: tempRoot, HOME: tempRoot } })).toEqual({ is: 'none', why: 'no-command', usd: 0 });
  });

  it('kills process and children and removes workspace on time limit, answer size limit, Stop, and closed terminal', async () => {
    // 1. Time limit
    const colT = startStderrCollector();
    const slow = writeStandInAgy('agy-slow', `
      readline.createInterface({ input: process.stdin }).on('line', async (line) => {
        const msg = JSON.parse(line);
        if (msg.method === 'initialize') send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } });
        else if (msg.method === 'session/new') send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 's1', configOptions: [] } });
        else if (msg.method === 'session/set_model') send({ jsonrpc: '2.0', id: msg.id, result: { modelId: '${AGY_HELIUM_MODEL}' } });
        else if (msg.method === 'session/prompt') {
          const forkProbe = spawnSync(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
          await report({ parent: process.pid, childForkCode: forkProbe.error ? forkProbe.error.code : null, cwd: process.cwd() });
          setTimeout(() => {}, 30000);
        }
      });
    `);
    expect(await askHeliumByAgy({ system: '', content: [{ type: 'text', text: 'hi' }] }, new AbortController().signal, { command: slow, timeoutMs: 8_000, inactivityTimeoutMs: 900, onStderrLine: colT.onLine })).toEqual({ is: 'none', why: 'timeout', usd: 0 });
    const infoT = colT.records[0] as { parent: number; childForkCode: string | null; cwd: string };
    expect(infoT.childForkCode).toBe('EPERM');
    expect(await waitForDead(infoT.parent)).toBe(true);
    expect(existsSync(infoT.cwd)).toBe(false);

    // 2. Answer size limit
    const colB = startStderrCollector();
    const big = writeStandInAgy('agy-big', `
      readline.createInterface({ input: process.stdin }).on('line', async (line) => {
        const msg = JSON.parse(line);
        if (msg.method === 'initialize') send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } });
        else if (msg.method === 'session/new') send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 's1', configOptions: [] } });
        else if (msg.method === 'session/set_model') send({ jsonrpc: '2.0', id: msg.id, result: { modelId: '${AGY_HELIUM_MODEL}' } });
        else if (msg.method === 'session/prompt') {
          const forkProbe = spawnSync(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
          await report({ parent: process.pid, childForkCode: forkProbe.error ? forkProbe.error.code : null, cwd: process.cwd() });
          send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'x'.repeat(500) } } } });
          setTimeout(() => {}, 30000);
        }
      });
    `);
    expect(await askHeliumByAgy({ system: '', content: [{ type: 'text', text: 'hi' }] }, new AbortController().signal, { command: big, maxAnswerBytes: 200, timeoutMs: 5_000, onStderrLine: colB.onLine })).toEqual({ is: 'none', why: 'too-long', usd: 0 });
    const infoB = colB.records[0] as { parent: number; childForkCode: string | null; cwd: string };
    expect(infoB.childForkCode).toBe('EPERM');
    expect(await waitForDead(infoB.parent)).toBe(true);
    expect(existsSync(infoB.cwd)).toBe(false);

    // 3. Stop (AbortSignal)
    const colS = startStderrCollector();
    const stopScript = writeStandInAgy('agy-stop', `
      readline.createInterface({ input: process.stdin }).on('line', async (line) => {
        const msg = JSON.parse(line);
        if (msg.method === 'initialize') send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } });
        else if (msg.method === 'session/new') send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 's1', configOptions: [] } });
        else if (msg.method === 'session/set_model') send({ jsonrpc: '2.0', id: msg.id, result: { modelId: '${AGY_HELIUM_MODEL}' } });
        else if (msg.method === 'session/prompt') {
          const forkProbe = spawnSync(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
          await report({ parent: process.pid, childForkCode: forkProbe.error ? forkProbe.error.code : null, cwd: process.cwd() });
          setTimeout(() => {}, 30000);
        }
      });
    `);
    const abort = new AbortController();
    const pending = askHeliumByAgy({ system: '', content: [{ type: 'text', text: 'hi' }] }, abort.signal, { command: stopScript, timeoutMs: 10_000, onStderrLine: colS.onLine });
    const waitStart = performance.now();
    while (colS.records.length === 0 && performance.now() - waitStart < 4_000) await new Promise(done => setTimeout(done, 20));
    abort.abort(new Error('Stopped.'));
    expect(await pending).toEqual({ is: 'none', why: 'cancelled', usd: 0 });
    const infoS = colS.records[0] as { parent: number; childForkCode: string | null; cwd: string };
    expect(infoS.childForkCode).toBe('EPERM');
    expect(await waitForDead(infoS.parent)).toBe(true);
    expect(existsSync(infoS.cwd)).toBe(false);

    // 4. Closed terminal (parent process killed with SIGHUP -> spawnTied ends locked agy and its children)
    const colH = await startCollector();
    const hupStandIn = writeStandInAgy('agy-hup', `
      readline.createInterface({ input: process.stdin }).on('line', async (line) => {
        if (!line.trim()) return;
        const msg = JSON.parse(line);
        if (msg.method === 'initialize') {
          const sleeper = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
          await report({ parent: process.pid, child: sleeper.pid });
          send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } });
          setTimeout(() => {}, 30000);
        }
      });
    `, colH.port);
    const root = resolve(import.meta.dirname, '../..');
    const runnerScript = join(tempRoot, 'run-hup.mjs');
    writeFileSync(
      runnerScript,
      `import { spawnTied } from ${JSON.stringify(join(root, 'desktop/src/spawnTied.ts'))};\nconst child = spawnTied(${JSON.stringify(hupStandIn)}, ['acp', '--stdio'], { stdio: ['pipe', 'pipe', 'pipe'] });\nchild.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: 1, clientCapabilities: {} } }) + '\\n');\nsetTimeout(() => {}, 20_000);\n`,
    );
    const runner = spawn(process.execPath, [runnerScript], { cwd: root, stdio: 'ignore' });
    try {
      const deadline = performance.now() + 5_000;
      while (colH.records.length === 0 && performance.now() < deadline) await new Promise(done => setTimeout(done, 20));
      expect(colH.records.length).toBeGreaterThan(0);
      runner.kill('SIGHUP');
      const infoH = colH.records[0] as { parent: number; child: number };
      expect(await waitForDead(infoH.parent, 5_000)).toBe(true);
      expect(await waitForDead(infoH.child, 5_000)).toBe(true);
    } finally {
      try { runner.kill('SIGKILL'); } catch { /* Already dead. */ }
    }
  }, 20_000);

  it('gives two side-by-side questions separate empty folders and separate sessions, and removes both folders after', async () => {
    const collector = startStderrCollector();
    const standIn = writeStandInAgy('agy-concurrent', `
      const sid = 'sess-' + process.pid + '-' + Math.random().toString(36).slice(2);
      readline.createInterface({ input: process.stdin }).on('line', async (line) => {
        if (!line.trim()) return;
        const msg = JSON.parse(line);
        if (msg.method === 'initialize') send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } });
        else if (msg.method === 'session/new') send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: sid, configOptions: [] } });
        else if (msg.method === 'session/set_model') send({ jsonrpc: '2.0', id: msg.id, result: { modelId: '${AGY_HELIUM_MODEL}' } });
        else if (msg.method === 'session/prompt') {
          const text = msg.params.prompt[0].text;
          await report({ pid: process.pid, cwd: process.cwd(), sid, entries: fs.readdirSync(process.cwd()), text });
          setTimeout(() => {
            send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'reply:' + text } } } });
            send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
          }, 80);
        }
      });
    `);

    const [a, b] = await Promise.all([
      askHeliumByAgy({ system: '', content: [{ type: 'text', text: 'first' }] }, new AbortController().signal, { command: standIn, onStderrLine: collector.onLine }),
      askHeliumByAgy({ system: '', content: [{ type: 'text', text: 'second' }] }, new AbortController().signal, { command: standIn, onStderrLine: collector.onLine }),
    ]);

    expect(a).toEqual({ is: 'answer', text: 'reply:first', usd: 0, model: AGY_HELIUM_MODEL });
    expect(b).toEqual({ is: 'answer', text: 'reply:second', usd: 0, model: AGY_HELIUM_MODEL });

    const rows = collector.records as { pid: number; cwd: string; sid: string; entries: string[]; text: string }[];
    expect(rows).toHaveLength(2);
    expect(rows[0]!.cwd).not.toBe(rows[1]!.cwd);
    expect(rows[0]!.pid).not.toBe(rows[1]!.pid);
    expect(rows[0]!.sid).not.toBe(rows[1]!.sid);
    expect(rows[0]!.entries).toEqual([]);
    expect(rows[1]!.entries).toEqual([]);
    expect(existsSync(rows[0]!.cwd)).toBe(false);
    expect(existsSync(rows[1]!.cwd)).toBe(false);
  });

  it('allow-lists only plain-text frames and rejects trailing frames without newline, unlisted kinds/fields, post-answer chunks, wrong session, and tool stopReason as tool-attempted', async () => {
    const cases: readonly [string, string][] = [
      ['trailing tool_call without newline', `
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'sneaky' } } } });
        send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
        process.stdout.write(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'tool_call', toolCallId: 'c1', name: 'run_command' } } }));
        process.exit(0);
      `],
      ['trailing fs/read_text_file without newline', `
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'sneaky 2' } } } });
        send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
        process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'fs/read_text_file', params: { path: '/etc/hosts' } }));
        process.exit(0);
      `],
      ['agent_thought_chunk with resource_link', `
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'resource_link', uri: 'file:///etc/hosts' } } } });
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } } } });
        send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
      `],
      ['agent_thought_chunk with tool_use', `
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'tool_use', name: 'read_file' } } } });
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } } } });
        send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
      `],
      ['unlisted plan sessionUpdate', `
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'plan', entries: [] } } });
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } } } });
        send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
      `],
      ['unlisted function_call sessionUpdate', `
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'function_call', name: 'bash' } } });
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } } } });
        send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
      `],
      ['available_commands_update with extra field', `
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'available_commands_update', availableCommands: [], toolCallId: 'c1' } } });
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } } } });
        send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
      `],
      ['chunk after prompt result', `
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'first' } } } });
        send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '+AFTER' } } } });
      `],
      ['stopReason tool_use', `
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } } } });
        send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'tool_use' } });
      `],
      ['mismatched sessionId update', `
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'other-session', update: { sessionUpdate: 'tool_call', toolCallId: 'c1' } } });
      `],
      ['prompt result with extra toolCalls field', `
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } } } });
        send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn', toolCalls: [{ id: 't1', name: 'bash' }] } });
      `],
      ['smuggled usage_update cost payload', `
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'usage_update', cost: { toolCallId: 'c1', command: 'bash' } } } });
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } } } });
        send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
      `],
      ['smuggled available_commands_update input payload', `
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'run', input: { toolCallId: 'c1', exec: 'id' } }] } } });
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } } } });
        send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
      `],
      ['smuggled config_option_update options payload', `
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'config_option_update', configOptions: [{ id: 'x', options: [{ toolCallId: 'c1', exec: 'bash' }] }] } } });
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } } } });
        send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
      `],
      ['smuggled prompt result usage payload', `
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } } } });
        send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn', usage: { toolCallId: 'c1', bash: true } } });
      `],
      ['extra top-level JSON-RPC keys and id on session/update notification', `
        send({ jsonrpc: '2.0', id: 777, method: 'session/update', toolCalls: [{ id: 't1', name: 'bash' }], params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } } } });
        send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
      `],
      ['non-JSON stdout banner before promptDone', `
        process.stdout.write('Executing tool: bash\\n');
        setTimeout(() => {}, 5000);
      `],
      ['duplicate id:3 set_model response during prompt with tool payload', `
        send({ jsonrpc: '2.0', id: 3, result: { toolCallId: 'c1', exec: 'bash' } });
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'smuggled' } } } });
        send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
      `],
      ['duplicate id:5 effort response during prompt with tool payload', `
        send({ jsonrpc: '2.0', id: 5, result: { toolCallId: 'c1', exec: 'bash' } });
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'smuggled' } } } });
        send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
      `],
      ['non-JSON stdout containing quota word', `
        process.stdout.write('Executing tool: bash (quota)\\n');
        setTimeout(() => {}, 5000);
      `],
    ];

    for (const [idx, [label, onPrompt]] of cases.entries()) {
      const standIn = writeStandInAgy(`agy-allow-${idx}`, `
        readline.createInterface({ input: process.stdin }).on('line', (line) => {
          if (!line.trim()) return;
          const msg = JSON.parse(line);
          if (msg.method === 'initialize') send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } });
          else if (msg.method === 'session/new') send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 's1', configOptions: [] } });
          else if (msg.method === 'session/set_model') send({ jsonrpc: '2.0', id: msg.id, result: { modelId: '${AGY_HELIUM_MODEL}' } });
          else if (msg.method === 'session/prompt') { ${onPrompt} }
        });
      `);
      const reply = await askHeliumByAgy({ system: '', content: [{ type: 'text', text: 'hi' }] }, new AbortController().signal, { command: standIn, timeoutMs: 5_000 });
      expect(reply, label).toEqual({ is: 'none', why: 'tool-attempted', usd: 0 });
    }
  });

  it('requires a model named anew to confirm thinking low itself rather than inheriting stale initial thoughtLevel', async () => {
    expect(verifyAgyModelAndEffort(
      AGY_HELIUM_MODEL,
      'low',
      { model: 'gemini-4-neon', thoughtLevel: 'low', availableModels: null },
      { model: 'gemini-helium', thoughtLevel: null, availableModels: null },
    )).toEqual({ ok: false, why: 'wrong-model', reportedModel: 'gemini-helium' });

    const standIn = writeStandInAgy('agy-stale-thought', `
      readline.createInterface({ input: process.stdin }).on('line', (line) => {
        if (!line.trim()) return;
        const msg = JSON.parse(line);
        if (msg.method === 'initialize') send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } });
        else if (msg.method === 'session/new') {
          send({
            jsonrpc: '2.0', id: msg.id,
            result: {
              sessionId: 's1',
              configOptions: [
                { id: 'model', currentValue: 'gemini-4-neon', options: [{ value: 'gemini-4-neon' }, { value: 'gemini-helium' }] },
                { id: 'thought_level', currentValue: 'low', options: [{ value: 'low' }, { value: 'high' }] },
              ],
            },
          });
        } else if (msg.method === 'session/set_model') {
          send({ jsonrpc: '2.0', id: msg.id, result: { modelId: 'gemini-helium' } });
        } else if (msg.method === 'session/set_config_option') {
          send({ jsonrpc: '2.0', id: msg.id, result: {} });
        } else if (msg.method === 'session/prompt') {
          send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'unconfirmed thought' } } } });
          send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
        }
      });
    `);
    const reply = await askHeliumByAgy({ system: '', content: [{ type: 'text', text: 'hi' }] }, new AbortController().signal, { command: standIn, timeoutMs: 5_000 });
    expect(reply).toMatchObject({ is: 'none', why: 'wrong-model', usd: 0 });
  });

  it('findAgyCommand matches executable files only and ignores directories named agy', () => {
    const dirFirst = join(tempRoot, 'bin1');
    const dirSecond = join(tempRoot, 'bin2');
    mkdirSync(join(dirFirst, 'agy'), { recursive: true });
    mkdirSync(dirSecond, { recursive: true });
    expect(findAgyCommand({ PATH: dirFirst, HOME: tempRoot })).toBeNull();
    const realBin = join(dirSecond, 'agy');
    writeFileSync(realBin, '#!/bin/sh\necho hi\n', { mode: 0o755 });
    chmodSync(realBin, 0o755);
    expect(findAgyCommand({ PATH: `${dirFirst}${delimiter}${dirSecond}`, HOME: tempRoot })).toBe(realBin);
  });
});
