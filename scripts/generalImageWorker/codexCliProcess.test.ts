import { createHash } from 'node:crypto';
import { chmod, chown, mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CODEX_CLI_DISABLED_FEATURES, CODEX_CLI_INACTIVITY_TIMEOUT_MS, codexCliArguments, codexCliEnvironment, codexProcessRefusalCause, codexProviderStatusCause, resolveOwnPath, runCodexCliProcess, verifyCodexExecutable, type VerifiedClaudeExecutable } from './codexCliProcess';
import { OWN_PATH_CASES } from './__fixtures__/ownPathCases';
const observed = vi.hoisted(() => ({ children: [] as { closed: boolean }[], delayClose: 0 }));
vi.mock('node:child_process', async importOriginal => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return { ...actual, spawn: (...args: Parameters<typeof actual.spawn>) => {
    const child = actual.spawn(...args), entry = { closed: false }; observed.children.push(entry);
    if (observed.delayClose) {
      const emit = child.emit.bind(child);
      const delay = observed.delayClose;
      child.emit = ((event: string, ...values: unknown[]) => { if (event === 'close') { setTimeout(() => emit(event, ...values), delay); return true; } return emit(event, ...values); }) as typeof child.emit;
    }
    child.once('close', () => { entry.closed = true; }); return child;
  } };
});
const roots: string[] = [];
async function fixture(body: string): Promise<VerifiedClaudeExecutable> {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'gia-codex-fixture-')); roots.push(root);
  const path = join(root, 'fake'); await writeFile(path, `#!${process.execPath}\n${body}`); await chmod(path, 0o700);
  const s = await stat(path); return { path, requestedPath: path, identity: [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs, s.mode].join(':') };
}
beforeEach(() => { vi.stubEnv('CODEX_HOME', '/fixture/none'); });
afterEach(async () => { vi.unstubAllEnvs(); for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
const args = { model: 'gpt-6-astra', effort: 'low' as const, workspace: '/tmp/gia-codex-fastAB', schemaPath: '/tmp/gia-codex-fastAB/schema.json', lastMessagePath: '/tmp/gia-codex-fastAB/last-message.json', imagePaths: ['/tmp/gia-codex-fastAB/image-01.png'] };
const invoke = (executable: VerifiedClaudeExecutable, controller = new AbortController(), duration = 6000, onStart?: (pid: number) => void) => runCodexCliProcess({ executable, model: args.model, effort: args.effort, prompt: 'fixture-only', schemaText: '{}', images: [{ name: 'image-01.png', bytes: Buffer.from('pixels') }], deadline: performance.now() + duration, onStart }, controller.signal);
describe('Codex process owner', () => {
  it('defaults to fast tier (codex ultrafast) and refuses forbidden model or effort values while allowing fast workspace paths', () => {
    const actual = codexCliArguments(args);
    expect(actual).toContain('service_tier="ultrafast"'); expect(actual).toContain('--ignore-user-config'); expect(actual).toContain('--ephemeral');
    expect(actual).not.toContain('fast_mode'); expect(actual).not.toContain('ultrafast_mode');
    for (const feature of CODEX_CLI_DISABLED_FEATURES.filter(f => f !== 'fast_mode' && f !== 'ultrafast_mode')) expect(actual.slice(actual.indexOf(feature) - 1, actual.indexOf(feature) + 1)).toEqual(['--disable', feature]);
    expect(actual.slice(-2)).toEqual(['--image', args.imagePaths[0]]);
    for (const model of ['gpt-fast', 'gpt-flex', 'gpt-priority']) expect(() => codexCliArguments({ ...args, model })).toThrow();
    for (const effort of ['fast', 'ultra', 'minimal']) expect(() => codexCliArguments({ ...args, effort: effort as never })).toThrow();
    expect(() => codexCliArguments({ ...args, schemaPath: '/tmp/elsewhere' })).toThrow();
  });
  it('supports explicit serviceTier default (standard speed) and fast, and refuses unknown tiers', () => {
    const standard = codexCliArguments({ ...args, serviceTier: 'default' });
    expect(standard).toContain('service_tier="default"');
    expect(standard).toContain('fast_mode');
    expect(standard).toContain('ultrafast_mode');
    for (const feature of CODEX_CLI_DISABLED_FEATURES) {
      expect(standard.slice(standard.indexOf(feature) - 1, standard.indexOf(feature) + 1)).toEqual(['--disable', feature]);
    }
    const fast = codexCliArguments({ ...args, serviceTier: 'fast' });
    expect(fast).toContain('service_tier="ultrafast"');
    expect(fast).not.toContain('service_tier="default"');
    expect(fast).not.toContain('fast_mode');
    expect(fast).not.toContain('ultrafast_mode');
    for (const feature of CODEX_CLI_DISABLED_FEATURES.filter(f => f !== 'fast_mode' && f !== 'ultrafast_mode')) {
      expect(fast.slice(fast.indexOf(feature) - 1, fast.indexOf(feature) + 1)).toEqual(['--disable', feature]);
    }
    expect(() => codexCliArguments({ ...args, serviceTier: 'fast', model: 'gpt-fast' })).toThrow();
    expect(() => codexCliArguments({ ...args, serviceTier: 'turbo' as never })).toThrow();
  });
  it('uses a private workspace, exact argv and input, and an allow-listed environment', async () => {
    for (const key of ['OPENAI_API_KEY', 'CODEX_API_KEY', 'OPENAI_BASE_URL', 'GEMINI_API_KEY', 'ANTHROPIC_API_KEY', 'NODE_OPTIONS']) vi.stubEnv(key, 'fixture-secret');
    vi.stubEnv('CODEX_HOME', '/fixture/codex');
    const executable = await fixture(`const fs=require('node:fs');const a=process.argv.slice(2);let input='';process.stdin.on('data',x=>input+=x);process.stdin.on('end',()=>{const schema=a[a.indexOf('--output-schema')+1], image=a[a.indexOf('--image')+1], last=a[a.indexOf('-o')+1];fs.writeFileSync(last,'{}',{mode:0o600}); console.log(JSON.stringify({a,cwd:process.cwd(),mode:fs.statSync(process.cwd()).mode&511,schema:fs.readFileSync(schema,'utf8'),schemaMode:fs.statSync(schema).mode&511,image:fs.readFileSync(image,'utf8'),imageMode:fs.statSync(image).mode&511,input,keys:['OPENAI_API_KEY','CODEX_API_KEY','OPENAI_BASE_URL','GEMINI_API_KEY','ANTHROPIC_API_KEY','NODE_OPTIONS'].filter(k=>process.env[k]),home:process.env.CODEX_HOME}));});`);
    const result = await invoke(executable), value = JSON.parse(Buffer.from(result.stdout).toString());
    expect(value).toMatchObject({ mode: 0o700, schema: '{}', schemaMode: 0o600, image: 'pixels', imageMode: 0o600, input: 'fixture-only', keys: [], home: '/fixture/codex' });
    expect(value.a).toEqual(codexCliArguments({ ...args, workspace: value.cwd, schemaPath: join(value.cwd, 'schema.json'), lastMessagePath: join(value.cwd, 'last-message.json'), imagePaths: [join(value.cwd, 'image-01.png')] }));
    expect(basename(value.cwd)).toMatch(new RegExp(`^gimpshop-photo-scratch-codex-cli-${String(process.pid)}-[A-Za-z0-9_-]{6}$`));
    expect(Buffer.from(result.lastMessage).toString()).toBe('{}'); expect(result.receipt).toMatchObject({ failure: null, groupAbsent: true, workspaceRemoved: true }); await expect(stat(value.cwd)).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it('reads the engine instructions from a private file and retains the execution guards', async () => {
    const executable = await fixture(`
      const fs = require('node:fs'), argv = process.argv.slice(2);
      const setting = argv.find(arg => arg.startsWith('model_instructions_file='));
      const path = JSON.parse(setting.slice(setting.indexOf('=') + 1));
      fs.writeFileSync(argv[argv.indexOf('-o') + 1], '{}');
      console.log(JSON.stringify({ argv, cwd: process.cwd(), instructions: fs.readFileSync(path, 'utf8'), mode: fs.statSync(path).mode & 511 }));
    `);
    const signal = new AbortController().signal;
    const result = await runCodexCliProcess({
      executable, model: args.model, effort: args.effort, subscriptionOnly: true, baseInstructions: 'Engine role rules',
      prompt: 'Task data', schemaText: '{}', images: [], deadline: performance.now() + 6000,
    }, signal);
    const value = JSON.parse(Buffer.from(result.stdout).toString());
    expect(value).toMatchObject({ instructions: 'Engine role rules', mode: 0o600 });
    expect(value.argv).toEqual(expect.arrayContaining(['include_environment_context=false', 'forced_login_method="chatgpt"', '--sandbox', 'read-only', 'approval_policy="never"', '--ephemeral']));
    expect(value.argv).not.toContain('Engine role rules');
    expect(result.receipt).toMatchObject({ groupAbsent: true, workspaceRemoved: true });
    await expect(stat(value.cwd)).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it('binds fallback to the same native ChatGPT file store in a disposable home', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'fixture-key');
    vi.stubEnv('OPENAI_BASE_URL', 'https://fixture.invalid');
    const executable = await fixture(`
      const fs = require('node:fs'), { join } = require('node:path'), argv = process.argv.slice(2);
      const home = process.env.CODEX_HOME;
      fs.writeFileSync(argv[argv.indexOf('-o') + 1], '{}');
      console.log(JSON.stringify({ argv, home, mode: fs.statSync(home).mode & 511,
        target: fs.readlinkSync(join(home, 'auth.json')),
        overrides: ['OPENAI_API_KEY', 'OPENAI_BASE_URL'].filter(key => key in process.env) }));
    `);
    const authFile = join(dirname(executable.path), 'auth.json');
    await writeFile(authFile, '{}', { mode: 0o600 });
    const result = await runCodexCliProcess({
      executable, model: args.model, effort: args.effort, authFile,
      prompt: 'Task data', schemaText: '{}', images: [], deadline: performance.now() + 6000,
    }, new AbortController().signal);
    const value = JSON.parse(Buffer.from(result.stdout).toString());
    expect(value).toMatchObject({ mode: 0o700, target: authFile, overrides: [] });
    expect(value.argv).toEqual(expect.arrayContaining([
      'model_provider="openai"', 'cli_auth_credentials_store="file"', 'forced_login_method="chatgpt"', '--ignore-user-config', '--ephemeral',
      'analytics.enabled=false', 'skills.bundled.enabled=false', 'suppress_unstable_features_warning=true', '--enable', 'skip_host_skill_discovery',
    ]));
    expect(result.receipt).toMatchObject({ groupAbsent: true, workspaceRemoved: true });
    await expect(stat(value.home)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(stat(authFile)).resolves.toMatchObject({ size: 2 });
  });
  it('leaves the person’s own notes out of each run, also where nobody names their sign-in, and sends nothing where it cannot', async () => {
    const executable = await fixture(`const fs=require('node:fs');const a=process.argv.slice(2);fs.writeFileSync(a[a.indexOf('-o')+1],'{}');console.log(JSON.stringify(['auth.json','AGENTS.md'].filter(name=>fs.existsSync(process.env.CODEX_HOME+'/'+name))));`), own = join(dirname(executable.path), 'own');
    await mkdir(own); await writeFile(join(own, 'AGENTS.md'), 'a note');
    vi.stubEnv('CODEX_HOME', own);
    expect((await invoke(executable)).receipt).toMatchObject({ pid: null, failure: 'spawn-error', workspaceRemoved: true });
    await writeFile(join(own, 'auth.json'), '{}', { mode: 0o600 });
    expect(JSON.parse(Buffer.from((await invoke(executable)).stdout).toString())).toEqual(['auth.json']);
  });
  it('runs a codex script with the node beside it, for the version check and the turn', async () => {
    const root = await mkdtemp(join(await realpath(tmpdir()), 'gia-codex-fixture-')); roots.push(root);
    const bin = join(root, 'bin'), lib = join(root, 'lib'), path = join(bin, 'codex'), script = join(lib, 'codex.js');
    await mkdir(bin, { mode: 0o755 }); await mkdir(lib, { mode: 0o755 });
    await writeFile(script, '#!/usr/bin/env node\n'); await chmod(script, 0o755); await symlink(script, path);
    await writeFile(join(bin, 'node'), '#!/bin/sh\necho "own node"\n'); await chmod(join(bin, 'node'), 0o755);
    const bytes = await readFile(script), profile = { version: '1', versionLine: 'own node', bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
    const verified = await verifyCodexExecutable(path, new AbortController().signal, performance.now() + 4000, profile);
    const result = await invoke(verified);
    expect(result.receipt).toMatchObject({ failure: null, exitCode: 0 });
    expect(Buffer.from(result.stdout).toString()).toBe('own node\n');
    const source = { PATH: '/usr/bin:/bin' };
    expect(codexCliEnvironment(source).PATH).toBe('/usr/bin:/bin');
    expect(codexCliEnvironment(source, path).PATH).toBe(`${bin}:/usr/bin:/bin`);
    expect(codexCliEnvironment({}, path).PATH).toBeUndefined();
    for (const open of [bin, join(bin, 'node'), root]) {
      await chmod(open, 0o775);
      expect(codexCliEnvironment(source, path).PATH, open).toBe('/usr/bin:/bin');
      await chmod(open, 0o755);
    }
  });
  it.each(OWN_PATH_CASES.filter(entry => !entry.macOnly || process.platform === 'darwin'))('follows every link: $name', async ({ build }) => {
    const root = await mkdtemp(join(await realpath(tmpdir()), 'gia-codex-fixture-')); roots.push(root);
    const { path, real } = build(root);
    expect(resolveOwnPath(path)).toBe(real);
  });
  it('lets the group that may already replace a program tree write there, and only there', async () => {
    const root = await mkdtemp(join(await realpath(tmpdir()), 'gia-codex-fixture-')); roots.push(root);
    const cli = join(root, 'tree/bin/cli'), outside = join(root, 'other/cli'), gid = process.getgid!();
    for (const path of [cli, outside]) { await mkdir(dirname(path), { recursive: true }); await writeFile(path, ''); await chown(dirname(path), -1, gid); await chmod(dirname(path), 0o775); }
    const tree = { prefixes: [join(root, 'tree')], group: gid };
    expect(resolveOwnPath(cli)).toBeNull();
    expect(resolveOwnPath(cli, tree)).toBe(cli);
    expect(resolveOwnPath(outside, tree)).toBeNull();
    expect(resolveOwnPath(cli, { ...tree, group: gid + 1 })).toBeNull();
    await chmod(dirname(cli), 0o777);
    expect(resolveOwnPath(cli, tree)).toBeNull();
  });
  it('a dangling node link keeps the folder off the front of the search path', async () => {
    const root = await mkdtemp(join(await realpath(tmpdir()), 'gia-codex-fixture-')); roots.push(root);
    expect(codexCliEnvironment({ PATH: '/usr/bin' }, join(root, 'codex')).PATH).toBe(`${root}:/usr/bin`);
    await symlink(join(root, 'missing'), join(root, 'node'));
    expect(codexCliEnvironment({ PATH: '/usr/bin' }, join(root, 'codex')).PATH).toBe('/usr/bin');
  });
  it('verifies digest and exact version', async () => {
    const executable = await fixture("console.log('fixture 1')"), bytes = await readFile(executable.path);
    const profile = { version: '1', versionLine: 'fixture 1', bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
    await expect(verifyCodexExecutable(executable.path, new AbortController().signal, performance.now() + 2000, profile)).resolves.toMatchObject({ path: executable.path });
    await expect(verifyCodexExecutable(executable.path, new AbortController().signal, performance.now() + 2000, { ...profile, sha256: '0'.repeat(64) })).rejects.toThrow();
    await expect(verifyCodexExecutable(executable.path, new AbortController().signal, performance.now() + 2000, { ...profile, versionLine: 'wrong' })).rejects.toThrow();
  });
  it.each(['deadline', 'abort'] as const)('collects a hanging version child before returning on %s', async cause => {
    const executable = await fixture('setInterval(()=>{},1000)'), bytes = await readFile(executable.path);
    const profile = { version: '1', versionLine: 'fixture', bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
    const controller = new AbortController(); observed.children.length = 0; observed.delayClose = 30;
    const timer = cause === 'abort' ? setTimeout(() => controller.abort(), 80) : null;
    try { await expect(verifyCodexExecutable(executable.path, controller.signal, performance.now() + 500, profile)).rejects.toThrow(); }
    finally { if (timer) clearTimeout(timer); observed.delayClose = 0; }
    expect(observed.children).toHaveLength(1); expect(observed.children[0].closed).toBe(true);
  });
  it('collects an aborted process', async () => { const executable = await fixture('setInterval(()=>{},1000)'), controller = new AbortController(); const result = await invoke(executable, controller, 6000, () => controller.abort()); expect(result.receipt).toMatchObject({ failure: 'aborted', groupAbsent: true, workspaceRemoved: true }); });
  it('collects the process group on deadline', async () => { const executable = await fixture("require('node:child_process').spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});setInterval(()=>{},1000)"); const result = await invoke(executable, new AbortController(), 5500); expect(result.receipt).toMatchObject({ failure: 'deadline', groupAbsent: true, workspaceRemoved: true }); }, 9000);
  it('refuses oversized stdout', async () => { const executable = await fixture('process.stdout.write(Buffer.alloc(4194305));setInterval(()=>{},1000)'); const result = await invoke(executable); expect(result.receipt).toMatchObject({ failure: 'output-limit', workspaceRemoved: true }); expect(result.stdout.length).toBe(0); });
  it('refuses an oversized last message', async () => { const executable = await fixture("require('node:fs').writeFileSync(process.argv[process.argv.indexOf('-o')+1],Buffer.alloc(262145))"); const result = await invoke(executable); expect(result.receipt).toMatchObject({ failure: 'last-message-limit', workspaceRemoved: true }); expect(result.lastMessage.length).toBe(0); });
  it('returns no output on nonzero exit', async () => { const executable = await fixture("console.log('private');process.exitCode=1"); const result = await invoke(executable); expect(result.receipt).toMatchObject({ exitCode: 1, workspaceRemoved: true }); expect(result.stdout.length).toBe(0); });
  it('defaults the inactivity watchdog to 120 s, aborts a silent hung turn, and lets a slow-streaming turn finish', async () => {
    expect(CODEX_CLI_INACTIVITY_TIMEOUT_MS).toBe(120_000);
    const silent = await fixture('setInterval(()=>{},1000)');
    const hung = await runCodexCliProcess({ executable: silent, model: args.model, effort: args.effort, prompt: 'fixture-only', schemaText: '{}', images: [], deadline: performance.now() + 8000, inactivityTimeoutMs: 350 }, new AbortController().signal);
    expect(hung.receipt).toMatchObject({ failure: 'inactivity', groupAbsent: true, workspaceRemoved: true });
    expect(hung.receipt.seconds).toBeLessThan(3);
    const slow = await fixture("const fs=require('node:fs');const last=process.argv[process.argv.indexOf('-o')+1];let n=0;process.stdout.write(JSON.stringify({tick:0})+'\\n');const t=setInterval(()=>{n+=1;process.stdout.write(JSON.stringify({tick:n})+'\\n');if(n>=6){clearInterval(t);fs.writeFileSync(last,'{}',{mode:0o600});}},100);");
    const streamed = await runCodexCliProcess({ executable: slow, model: args.model, effort: args.effort, prompt: 'fixture-only', schemaText: '{}', images: [], deadline: performance.now() + 8000, inactivityTimeoutMs: 350 }, new AbortController().signal);
    expect(streamed.receipt).toMatchObject({ failure: null, exitCode: 0, groupAbsent: true, workspaceRemoved: true });
    expect(streamed.receipt.seconds).toBeGreaterThanOrEqual(0.5);
    expect(Buffer.from(streamed.lastMessage).toString()).toBe('{}');
  });
});

describe('Codex quota cause', () => {
  const receipt = { pid: 1, exitCode: 1, seconds: 1, stdoutBytes: 0, stderrBytes: 0, lastMessageBytes: 0, signalFailures: 0, groupAbsent: true, workspaceRemoved: true, retainedWorkspace: null, failure: null } as const;
  it('names a billing 402 and a usage limit as a used-up quota, and keeps 429 a rate limit', () => {
    expect(codexProviderStatusCause(402)).toBe('provider-quota');
    expect(codexProviderStatusCause(429)).toBe('provider-rate-limited');
    expect(codexProcessRefusalCause({ stdout: new Uint8Array(), lastMessage: new Uint8Array(), receipt, usageLimited: true })).toBe('provider-quota');
    expect(codexProcessRefusalCause({ stdout: new Uint8Array(), lastMessage: new Uint8Array(), receipt, providerHttpStatus: 402 })).toBe('provider-quota');
    expect(codexProcessRefusalCause({ stdout: new Uint8Array(), lastMessage: new Uint8Array(), receipt, providerHttpStatus: 429 })).toBe('provider-rate-limited');
  });
});
