import { mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CodexAppServerRunner, codexAppServerCanFallBack, codexAppServerRefusalCause, codexLimitNotice } from './codexAppServerProcess';

const runners: CodexAppServerRunner[] = [], roots: string[] = [];
type Fault = 'wrong-account' | 'durable-fork' | 'tool-call' | 'wrong-turn' | 'tool-approval' | 'hang'
  | 'rpc-error-once' | 'upstream-retry' | 'upstream-retry-exhausted' | 'usage-limit' | 'billing' | 'unauthorized-rpc' | 'unauthorized-stream' | 'schema-rejected'
  | 'rate-limit' | 'http-429' | 'scripted';
async function fixture(fault?: Fault) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'gia-codex-app-test-'));
  roots.push(root);
  const executable = join(root, 'codex-fixture'), log = join(root, 'rpc.jsonl'), authFile = join(root, 'auth.json');
  await writeFile(authFile, '{}', { mode: 0o600 });
  await writeFile(executable, `#!${process.execPath}
    const { appendFileSync, existsSync, lstatSync, readlinkSync, statSync } = require('node:fs');
    const { join } = require('node:path');
    const readline = require('node:readline');
    const fault = ${JSON.stringify(fault ?? '')};
    const log = ${JSON.stringify(log)};
    const home = process.env.CODEX_HOME;
    const record = event => appendFileSync(log, JSON.stringify(event) + '\\n');
    const firstProcess = !existsSync(log);
    record({ startup: true, pid: process.pid, cwd: process.cwd(), home,
      envKeys: ['OPENAI_API_KEY','CODEX_API_KEY','OPENAI_BASE_URL','GEMINI_API_KEY','NODE_OPTIONS'].filter(key => process.env[key]),
      codexConfigExists: existsSync(join(home, 'config.toml')),
      authTarget: readlinkSync(join(home, 'auth.json')), homeMode: statSync(home).mode & 511, searchFirst: process.env.PATH.split(':')[0], argv: process.argv.slice(2) });
    let sequence = 0;
    const forks = new Set();
    const send = event => console.log(JSON.stringify(event));
    readline.createInterface({ input: process.stdin }).on('line', line => {
      const { id, method, params } = JSON.parse(line);
      record({ pid: process.pid, method, params });
      const reply = result => send({ id, result });
      if (method === 'initialize') return reply({});
      if (method === 'account/read') return reply({ account: { type: fault === 'wrong-account' ? 'apiKey' : 'chatgpt' } });
      if (method === 'thread/start' || method === 'thread/fork') {
        const fork = method === 'thread/fork';
        if (fork && fault === 'rpc-error-once' && firstProcess) {
          return send({ id, error: { code: -32603, message: 'private fixture detail', data: 'private fixture payload' } });
        }
        if (fork && fault === 'unauthorized-rpc') {
          return send({ id, error: { code: -32603, data: { codexErrorInfo: 'unauthorized' } } });
        }
        const threadId = (fork ? 'fork-' : 'anchor-') + ++sequence;
        if (fork) forks.add(threadId);
        return reply({
          thread: { id: threadId, ephemeral: fork, forkedFromId: params.threadId ?? null, turns: [], path: fork && fault === 'durable-fork' ? '/durable' : null },
          instructionSources: [], model: params.model, modelProvider: params.modelProvider, serviceTier: params.serviceTier,
          cwd: params.cwd, approvalPolicy: params.approvalPolicy, sandbox: { type: 'readOnly' },
        });
      }
      if (method === 'thread/unsubscribe') return reply({ status: forks.delete(params.threadId) ? 'unsubscribed' : 'notSubscribed' });
      if (method !== 'turn/start' || !forks.has(params.threadId)) return;
      const identity = { threadId: params.threadId, turnId: 'turn-' + ++sequence };
      const notify = (method, extra = {}) => send({ method, params: { ...identity, ...extra } });
      const attachment = params.input.find(part => part.type === 'localImage');
      if (attachment) record({ path: attachment.path, mode: lstatSync(attachment.path).mode & 511 });
      notify('turn/started', { turn: { id: identity.turnId } });
      reply({ turn: { id: fault === 'wrong-turn' ? 'unbound' : identity.turnId } });
      if (fault === 'hang' && params.input.at(-1).text === 'Hang') return;
      if (fault === 'tool-call') return notify('item/started', { item: { type: 'commandExecution', id: 'tool' } });
      if (fault === 'tool-approval') return send({ id: 999, method: 'item/commandExecution/requestApproval', params: identity });
      if (fault === 'usage-limit') {
        // Field names and seconds from Codex's own protocol text; that the notice comes before the error is assumed.
        send({ method: 'account/rateLimits/updated', params: { rateLimits: { limitId: 'codex', primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 1794380400 }, secondary: { usedPercent: 41, windowDurationMins: 10080, resetsAt: 1794900000 } } } });
        return notify('error', { willRetry: true, error: { codexErrorInfo: 'usageLimitExceeded' } });
      }
      if (fault === 'scripted') {
        const script = JSON.parse(params.input.at(-1).text);
        for (const rateLimits of script.notices ?? []) send({ method: 'account/rateLimits/updated', params: { rateLimits } });
        if (script.error) return notify('error', { willRetry: false, error: script.error });
      }
      if (fault === 'schema-rejected') return notify('error', { willRetry: false, error: { codexErrorInfo: 'other', message: "HTTP 400 invalid_json_schema: Missing 'within'" } });
      if (fault === 'rate-limit') return notify('error', { willRetry: false, error: { codexErrorInfo: 'rateLimitExceeded' } });
      if (fault === 'http-429') return notify('error', { willRetry: false, error: { codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 429 } } } });
      if (fault === 'billing') return notify('error', { willRetry: true, error: { codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 402 } } } });
      if (fault === 'upstream-retry-exhausted') {
        const error = { codexErrorInfo: { responseStreamDisconnected: { httpStatusCode: 403 } } };
        notify('error', { willRetry: true, error });
        return notify('error', { willRetry: false, error });
      }
      if (fault === 'upstream-retry' || fault === 'unauthorized-stream') {
        const terminal = fault === 'unauthorized-stream';
        notify('error', { willRetry: !terminal, error: { codexErrorInfo: { responseStreamDisconnected: { httpStatusCode: terminal ? 401 : 403 } } } });
      }
      const text = '{"proposal":{"kind":"finish","summary":"Vision ✓"}}';
      notify('item/started', { item: { type: 'agentMessage', id: 'msg_answer' } });
      notify('item/agentMessage/delta', { itemId: 'msg_answer', delta: text });
      notify('item/completed', { item: { type: 'agentMessage', id: 'msg_answer', text } });
      notify('thread/tokenUsage/updated', { tokenUsage: { last: { inputTokens: 2048, cachedInputTokens: 1024, outputTokens: 20, reasoningOutputTokens: 0 } } });
      notify('turn/completed', { turn: { id: identity.turnId, status: 'completed' } });
    });
  `, { mode: 0o700 });
  const info = await stat(executable);
  const identity = {
    path: executable, requestedPath: executable,
    identity: [info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs, info.mode].join(':'),
  };
  const events = async () => {
    const text = await readFile(log, 'utf8').catch(() => '');
    return text.trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  };
  const runner = new CodexAppServerRunner(2);
  runners.push(runner);
  const run = (options: { role?: 'planner' | 'critic'; prompt?: string; signal?: AbortSignal; beforeDispatch?: () => void; inactivityTimeoutMs?: number } = {}) =>
    runner.run({
      executable: identity, authFile, model: 'gpt-6.2-sol', effort: 'low', serviceTier: 'fast',
      role: options.role ?? 'planner', baseInstructions: 'Image engine instructions', prompt: options.prompt ?? 'Task evidence',
      schemaText: '{"type":"object"}', images: [{ name: 'image-01.png', bytes: Buffer.from([1, 2, 3]) }],
      deadline: performance.now() + 12000, beforeDispatch: options.beforeDispatch, inactivityTimeoutMs: options.inactivityTimeoutMs,
    }, options.signal ?? new AbortController().signal);
  return { authFile, run, runner, events };
}

afterEach(async () => {
  vi.unstubAllEnvs();
  for (const runner of runners.splice(0)) await runner.close();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

describe('Codex app-server lifecycle', () => {
  it('keeps one empty anchor per role, dispatches fresh forks, and removes each attachment', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'fixture-only');
    vi.stubEnv('CODEX_API_KEY', 'fixture-only');
    vi.stubEnv('OPENAI_BASE_URL', 'https://fixture.invalid');
    const { authFile, run, runner, events } = await fixture();
    const first = await run({ prompt: 'Task one' });
    const followUp = await run({ prompt: 'Task two' });
    const critic = await run({ role: 'critic', prompt: 'Review task three' });
    expect(first.receipt).toMatchObject({ transport: 'app-server', dispatched: true, cacheRouteReused: false, failure: null });
    expect(followUp.receipt).toMatchObject({ pid: first.receipt.pid, cacheRouteReused: true, failure: null });
    expect(critic.receipt).toMatchObject({ pid: first.receipt.pid, cacheRouteReused: false, failure: null });
    expect(Buffer.from(followUp.stdout).toString()).toContain('"cached_input_tokens":1024');
    expect(followUp.lastMessage).toEqual(first.lastMessage);
    const observed = await events();
    expect(observed.filter(event => event.startup)).toEqual([expect.objectContaining({
      homeMode: 0o700, searchFirst: await realpath(roots.at(-1)!), authTarget: authFile, envKeys: [], codexConfigExists: false,
      argv: expect.arrayContaining(['--stdio', '--strict-config', 'forced_login_method="chatgpt"', 'approval_policy="never"', 'web_search="disabled"', expect.stringContaining('type="in_memory"')]),
    })]);
    expect(observed.filter(event => event.method === 'thread/start').map(event => event.params)).toEqual(Array.from({ length: 2 }, () =>
      expect.objectContaining({ ephemeral: false, environments: [], baseInstructions: 'GIMPshop image engine cache anchor.' })));
    expect(observed.filter(event => event.method === 'thread/fork').map(event => event.params)).toEqual(['anchor-1', 'anchor-1', 'anchor-6'].map(threadId =>
      expect.objectContaining({ threadId, ephemeral: true, excludeTurns: true, sandbox: 'read-only', approvalPolicy: 'never', baseInstructions: 'Image engine instructions' })));
    const turns = observed.filter(event => event.method === 'turn/start').map(event => event.params);
    expect(new Set(turns.map(turn => turn.threadId)).size).toBe(3);
    expect(turns.map(turn => turn.input.at(-1).text)).toEqual(['Task one', 'Task two', 'Review task three']);
    expect(turns.every(turn => turn.environments.length === 0)).toBe(true);
    expect(observed.filter(event => event.method === 'thread/unsubscribe').map(event => event.params.threadId)).toEqual(turns.map(turn => turn.threadId));
    for (const file of observed.filter(event => event.path)) {
      expect(file.mode).toBe(0o600);
      await expect(stat(file.path)).rejects.toMatchObject({ code: 'ENOENT' });
    }
    await runner.close();
    expect(basename(observed[0].cwd)).toMatch(new RegExp(`^gimpshop-photo-scratch-codex-app-${String(process.pid)}-[A-Za-z0-9_-]{6}$`));
    await expect(stat(observed[0].cwd)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(stat(authFile)).resolves.toMatchObject({ size: 2 });
  });

  it.each(['wrong-account', 'durable-fork'] as const)('refuses %s before sending any task evidence', async fault => {
    const { run, events } = await fixture(fault);
    const beforeDispatch = vi.fn();
    const result = await run({ beforeDispatch });
    expect(result.receipt).toMatchObject({ dispatched: false, failure: 'protocol-error', groupAbsent: true, workspaceRemoved: true });
    expect(await events()).not.toContainEqual(expect.objectContaining({ method: 'turn/start' }));
    expect(beforeDispatch).not.toHaveBeenCalled();
  });

  it('runs the dispatch guard on a cached route before sending the next turn', async () => {
    const { run, events } = await fixture();
    expect((await run()).receipt.failure).toBeNull();
    const result = await run({ beforeDispatch: () => { throw new Error('Consent changed'); } });
    expect(result.receipt).toMatchObject({ dispatched: false, failure: 'protocol-error', groupAbsent: true, workspaceRemoved: true, protocolFailure: { category: 'dispatch-guard' } });
    expect(result.restartAfter).toBeUndefined();
    expect((await events()).filter(event => event.method === 'turn/start')).toHaveLength(1);
  });

  it('keeps the server and its cache route when Codex is retrying the bound turn', async () => {
    const { run, events } = await fixture('upstream-retry');
    const first = await run();
    const followUp = await run();
    expect(first.receipt).toMatchObject({ failure: null, upstreamRetries: { responseStreamDisconnected: 1 } });
    expect(followUp.receipt).toMatchObject({ failure: null, pid: first.receipt.pid, cacheRouteReused: true, upstreamRetries: { responseStreamDisconnected: 1 } });
    expect(followUp.lastMessage).toEqual(first.lastMessage);
    expect((await events()).filter(event => event.startup)).toHaveLength(1);
  });

  it('collects and restarts the failed process once, retaining only the sanitized RPC category', async () => {
    const { run, events } = await fixture('rpc-error-once');
    const beforeDispatch = vi.fn();
    const result = await run({ beforeDispatch });
    const launches = (await events()).filter(event => event.startup);
    expect(launches).toHaveLength(2);
    expect(result.receipt).toMatchObject({ pid: launches[1].pid, failure: null, cacheRouteReused: false });
    expect(result.restartAfter).toMatchObject({
      pid: launches[0].pid, failure: 'protocol-error', dispatched: false, groupAbsent: true, workspaceRemoved: true,
      protocolFailure: { category: 'rpc-error', rpc: 'thread/fork', rpcCode: -32603 },
    });
    expect(JSON.stringify(result.restartAfter)).not.toContain('private fixture');
    await expect(stat(launches[0].cwd)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(beforeDispatch).toHaveBeenCalledOnce();
    expect((await run()).receipt).toMatchObject({ failure: null, pid: launches[1].pid, cacheRouteReused: true });
  });

  it('refuses a terminal subscription usage limit without restarting', async () => {
    const { run, events } = await fixture('usage-limit');
    const result = await run();
    expect(result.usageLimited).toBe(true);
    expect(result.quotaExhausted).toBe(true);
    expect(result.quotaResetsAtMs).toBe(1_794_380_400_000);
    expect(codexAppServerRefusalCause(result)).toBe('provider-quota');
    expect(result.receipt).toMatchObject({ failure: 'protocol-error', protocolFailure: { category: 'error', serverError: 'usageLimitExceeded', serverWillRetry: true } });
    expect(result.restartAfter).toBeUndefined();
    expect((await events()).filter(event => event.startup)).toHaveLength(1);
  });

  it('takes the reset only from a used-up window, and from the last one when both are', () => {
    const window = (usedPercent: number, resetsAt?: number) => ({ usedPercent, windowDurationMins: 300, ...(resetsAt === undefined ? {} : { resetsAt }) });
    const read = (primary: unknown, secondary: unknown = null) => codexLimitNotice({ rateLimits: { primary, secondary } }).resetsAtMs;
    expect(read(window(100, 50), window(104, 70))).toBe(70_000);
    expect(read(window(99, 50), window(100, 70))).toBe(70_000);
    for (const value of [read(window(99, 50), window(41, 70)), read(window(100, 50), window(100)), read(null), codexLimitNotice(null).resetsAtMs, codexLimitNotice({}).resetsAtMs]) expect(value).toBeNull();
  });

  describe('the reset of the limit that stopped the turn', () => {
    // Field names and sentences from Codex's own program text: it names any limit but the plan's own in its sentence.
    const used = (resetsAt: number, usedPercent = 100) => ({ usedPercent, windowDurationMins: 10080, resetsAt });
    const plan = { limitId: 'codex', limitName: null, primary: { ...used(1_794_380_400), windowDurationMins: 300 }, secondary: used(1_794_900_000, 41) };
    const other = { limitId: 'codex_other', limitName: 'GPT-6.2-Mini', primary: used(1_794_900_000), secondary: null };
    const stopped = (message?: string) => ({ codexErrorInfo: 'usageLimitExceeded', ...(message ? { message } : {}) });
    const billing = { codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 402 } } };
    const own = stopped('You\u2019ve hit your usage limit. Upgrade to Pro or try again at 3:40 PM.');
    const named = (name: string) => stopped(`You\u2019ve hit your usage limit for ${name}. Switch to another model now, or try again at 3:40 PM.`);

    it.each<[string, unknown[], unknown, number | undefined]>([
      ['the plan\u2019s own limit beside a later notice for another one', [plan, other], own, 1_794_380_400_000],
      ['the plan\u2019s own limit beside a nameless one that is not used up', [plan, { ...other, limitName: null, primary: used(1_794_900_000, 12) }], own, 1_794_380_400_000],
      ['the limit the sentence names', [other, plan], named('gpt-6.2-mini'), 1_794_900_000_000],
      ['the latest notice of that limit', [plan, { ...plan, primary: used(1_794_390_000) }, other], own, 1_794_390_000_000],
      ['no time for a named limit without a notice', [plan, other], named('GPT-6.1 Spark'), undefined],
      ['no time when the name in the sentence cannot be made out', [plan], stopped('You\u2019ve hit your usage limit for GPT-6.2-Mini, so switch to another model'), undefined],
      ['no time when only another limit is used up', [{ ...plan, primary: used(1_794_380_400, 80) }, other], own, undefined],
      ['no time when another used-up limit had no name to give', [plan, { ...other, limitName: null }], own, undefined],
      ['no time when the error has no words and two limits are used up', [other, plan], stopped(), undefined],
      ['no time for a billing stop beside a used-up plan', [plan], billing, undefined],
    ])('is %s', async (_name, notices, error, expected) => {
      const { run } = await fixture('scripted');
      const result = await run({ prompt: JSON.stringify({ notices, error }) });
      expect(result.quotaExhausted).toBe(true);
      expect(result.quotaResetsAtMs).toBe(expected);
    });

    it.each([['a billing stop', billing], ['a limit stop with no notice of its own', stopped()]])('is not carried from an earlier turn into %s', async (_name, error) => {
      const { run } = await fixture('scripted');
      const first = await run({ prompt: JSON.stringify({ notices: [plan] }) }), second = await run({ prompt: JSON.stringify({ error }) });
      expect(first.receipt.failure).toBeNull();
      expect(second.receipt.pid).toBe(first.receipt.pid);
      expect(second.quotaExhausted).toBe(true);
      expect(second).not.toHaveProperty('quotaResetsAtMs');
    });
  });

  it('classifies checkout or billing HTTP 402 as terminal even when the event says it will retry', async () => {
    const { run, events } = await fixture('billing');
    const result = await run();
    expect(result).not.toHaveProperty('quotaResetsAtMs');
    expect(result.receipt.protocolFailure).toMatchObject({ httpStatus: 402, serverWillRetry: true });
    expect(codexAppServerRefusalCause(result)).toBe('provider-quota');
    expect(result.restartAfter).toBeUndefined();
    expect((await events()).filter(event => event.startup)).toHaveLength(1);
  });

  it.each(['rate-limit', 'http-429'] as const)('keeps a transient %s apart from a used-up quota so Try Again stays offered', async fault => {
    const { run } = await fixture(fault);
    const result = await run();
    expect(result.usageLimited).toBe(true);
    expect(result.quotaExhausted).toBeUndefined();
    expect(codexAppServerRefusalCause(result)).toBe('provider-rate-limited');
    expect(result.restartAfter).toBeUndefined();
  });

  it('keeps exhausted stream reconnects distinct from terminal authorization', async () => {
    const { run } = await fixture('upstream-retry-exhausted');
    const result = await run();
    expect(result.receipt).toMatchObject({
      failure: 'protocol-error', upstreamRetries: { responseStreamDisconnected: 1 },
      protocolFailure: { serverError: 'responseStreamDisconnected', httpStatus: 403, serverWillRetry: false },
    });
    expect(codexAppServerRefusalCause(result)).toBe('provider-unavailable');
  });

  it('does not restart after a structured authorization refusal', async () => {
    const { run, events } = await fixture('unauthorized-rpc');
    const result = await run();
    expect(result.receipt).toMatchObject({
      dispatched: false, failure: 'protocol-error',
      protocolFailure: { category: 'rpc-error', rpc: 'thread/fork', rpcCode: -32603, serverError: 'unauthorized' },
    });
    expect(result.restartAfter).toBeUndefined();
    expect((await events()).filter(event => event.startup)).toHaveLength(1);
  });

  it('refuses a terminal stream authorization error', async () => {
    const { run, events } = await fixture('unauthorized-stream');
    const result = await run();
    expect(result.receipt).toMatchObject({
      dispatched: true, failure: 'protocol-error',
      protocolFailure: { category: 'error', serverError: 'responseStreamDisconnected', httpStatus: 401, serverWillRetry: false },
    });
    expect(codexAppServerRefusalCause(result)).toBe('provider-auth');
    expect(result.restartAfter).toBeUndefined();
    expect((await events()).filter(event => event.startup)).toHaveLength(1);
  });

  it.each(['tool-call', 'tool-approval', 'wrong-turn'] as const)('discards a turn with %s and collects its app server', async fault => {
    const { run } = await fixture(fault);
    const result = await run();
    expect(result.receipt).toMatchObject({ dispatched: true, failure: 'protocol-error', groupAbsent: true, workspaceRemoved: true });
    expect(result.stdout).toHaveLength(0);
    expect(result.lastMessage).toHaveLength(0);
  });

  it('interrupts Stop without collecting the concurrently running slot', async () => {
    const { run, events } = await fixture('hang');
    const controller = new AbortController();
    const stopped = run({ prompt: 'Hang', signal: controller.signal });
    for (let i = 0; i < 100 && !(await events()).some(event => event.method === 'turn/start'); i += 1) await delay(20);
    expect(await events()).toContainEqual(expect.objectContaining({ method: 'turn/start' }));
    const concurrent = run({ role: 'critic', prompt: 'Concurrent' });
    controller.abort();
    const [cancelled, completed] = await Promise.all([stopped, concurrent]);
    expect(cancelled.receipt).toMatchObject({ dispatched: true, failure: 'aborted', groupAbsent: true, workspaceRemoved: true });
    expect(completed.receipt).toMatchObject({ failure: null, dispatched: true, groupAbsent: null, workspaceRemoved: null });
    expect(completed.receipt.pid).not.toBe(cancelled.receipt.pid);
    const followUp = await run({ role: 'critic' });
    expect(followUp.receipt).toMatchObject({ pid: completed.receipt.pid, cacheRouteReused: true, failure: null });
  });

  it('collects a silent turn within the inactivity budget', async () => {
    const { run } = await fixture('hang');
    const result = await run({ prompt: 'Hang', inactivityTimeoutMs: 800 });
    expect(result.receipt).toMatchObject({ dispatched: true, failure: 'inactivity', groupAbsent: true, workspaceRemoved: true });
  });

  it('classifies a strict-schema 400 as schema-rejected without falling back to codex exec', async () => {
    const { run } = await fixture('schema-rejected');
    const result = await run({});
    expect(result.receipt.protocolFailure).toMatchObject({ category: 'error', httpStatus: 400, schemaRejected: true });
    expect(codexAppServerRefusalCause(result)).toBe('schema-rejected');
    expect(codexAppServerCanFallBack(result)).toBe(false);
  });
});
