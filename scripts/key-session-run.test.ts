import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  symlinkSync,
  existsSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it, afterEach } from 'vitest';
// @ts-expect-error plain ESM launcher without type declarations
import { keySessionCommand, parseKeySessionArgs } from './key-session-run.mjs';
// @ts-expect-error plain ESM launcher without type declarations
import { engineLaunchCommand } from './engine-launch.mjs';

const wrapper = (home: string, ...rest: string[]) => [home, '.config', 'ai-keys', ...rest].join('/');

describe('key session runner for the live aliases', () => {
  it('wraps the command exactly as the old inline alias did', () => {
    const command = keySessionCommand('gemini', ['npm', 'run', 'automation:gemini-edit', '--'], { home: '/Users/dev', exists: () => true });
    expect(command).toEqual([
      wrapper('/Users/dev', 'session-node'), wrapper('/Users/dev', 'session', 'cli.mjs'),
      'run', '--profile', 'photo-editor', '--aliases', 'gemini', '--', 'npm', 'run', 'automation:gemini-edit', '--',
    ]);
  });

  it('refuses rather than running on inherited keys when the key session is missing', () => {
    expect(keySessionCommand('openai,gemini', ['npm', 'run', 'x'], { home: '/home/ci', exists: () => false })).toBeNull();
    const partial = (path: string) => path.endsWith('session-node');
    expect(keySessionCommand('gemini', ['npm', 'run', 'x'], { home: '/home/ci', exists: partial })).toBeNull();
  });

  it('reads only --aliases <list> -- <command>', () => {
    expect(parseKeySessionArgs(['--aliases', 'openai,gemini', '--', 'npm', 'run', 'x', '--', '--live']))
      .toEqual({ aliases: 'openai,gemini', command: ['npm', 'run', 'x', '--', '--live'] });
    for (const bad of [[], ['--aliases', 'gemini', '--'], ['--aliases', '--', 'npm'], ['--aliases', 'Gem ini', '--', 'x'], ['npm', 'run']]) {
      expect(parseKeySessionArgs(bad)).toBeNull();
    }
  });

  it('exits non-zero without a key session and never starts the command', () => {
    let status = 0;
    let stderr = '';
    try {
      execFileSync(process.execPath, ['scripts/key-session-run.mjs', '--aliases', 'gemini', '--', 'node', '-e', 'process.stdout.write("RAN")'],
        { env: { ...process.env, HOME: '/nonexistent-home-for-test' }, encoding: 'utf8', stdio: 'pipe' });
    } catch (error) {
      const failure = error as { status: number; stdout: string; stderr: string };
      status = failure.status;
      stderr = failure.stderr;
      expect(failure.stdout).not.toContain('RAN');
    }
    expect(status).toBe(1);
    expect(stderr).toContain('not installed');
  });

  it('still runs when started through a symlinked folder', () => {
    const root = mkdtempSync(join(tmpdir(), 'ksr-'));
    mkdirSync(join(root, 'real'));
    copyFileSync('scripts/key-session-run.mjs', join(root, 'real', 'k.mjs'));
    symlinkSync(join(root, 'real'), join(root, 'link'));
    let status = 0;
    let stderr = '';
    try {
      execFileSync(process.execPath, [join(root, 'link', 'k.mjs'), '--aliases', 'gemini', '--', 'node', '-e', '0'],
        { env: { ...process.env, HOME: '/nonexistent-home-for-test' }, encoding: 'utf8', stdio: 'pipe' });
    } catch (error) {
      ({ status, stderr } = error as { status: number; stderr: string });
    }
    expect(status).toBe(1);
    expect(stderr).toContain('not installed');
  });
});

describe('engine-launch', () => {
  const engine = ['vite-node', 'scripts/generalImageWorker/engine.ts', '--', '--doctor'];

  describe('engine launcher keys', () => {
    it('starts the engine under the photo-editor key wrapper when the key session is installed', () => {
      const command = engineLaunchCommand(['--doctor'], { home: '/Users/dev', exists: () => true, env: {} });
      expect(command).toEqual([
        ['/Users/dev', '.config', 'ai-keys', 'session-node'].join('/'), ['/Users/dev', '.config', 'ai-keys', 'session', 'cli.mjs'].join('/'),
        'run', '--profile', 'photo-editor', '--aliases', 'openai,gemini', '--', ...engine,
      ]);
    });

    it('starts the engine directly where no key session is installed', () => {
      expect(engineLaunchCommand(['--doctor'], { home: '/home/ci', exists: () => false, env: {} })).toEqual(engine);
    });

    it('keeps the caller environment when asked to', () => {
      const command = engineLaunchCommand(['--doctor'], { home: '/Users/dev', exists: () => true, env: { GIMPSHOP_ENGINE_KEYS: 'ambient' } });
      expect(command).toEqual(engine);
    });

    it('never puts a key in the command line', () => {
      const env = { OPENAI_API_KEY: 'sk-fixture-inherited', GEMINI_API_KEY: 'fixture-inherited' };
      const command = engineLaunchCommand([], { home: '/Users/dev', exists: () => true, env });
      expect(command.join(' ')).not.toMatch(/fixture-inherited/);
    });
  });
});

describe('openai-automation-cli', () => {
  const temporaryDirectories: string[] = [];

  afterEach(() => temporaryDirectories.splice(0).forEach((directory) => rmSync(directory, { force: true, recursive: true })));

  function runCli(script: string, args: string[]) {
    return spawnSync(process.execPath, [
      resolve(process.cwd(), 'node_modules/vite-node/vite-node.mjs'),
      resolve(process.cwd(), script),
      ...args,
    ], {
      cwd: process.cwd(),
      encoding: 'utf8',
      env: {
        ...process.env,
        GEMINI_API_KEY: '',
        GOOGLE_API_KEY: '',
        OPENAI_API_KEY: '',
      },
    });
  }

  describe('Gemini-first automation CLIs', () => {
    it('advertises the photo-editor key wrapper rather than the shared-profile run.zsh or load.zsh', () => {
      const result = runCli('scripts/openai-automation-edit.ts', ['--help']);
      const output = result.stderr + result.stdout;

      expect(result.status).toBe(0);
      expect(output).toContain('<your own key wrapper> run --profile photo-editor --aliases gemini -- npm run automation:ai-edit');
      expect(output).not.toMatch(/run\.zsh|load\.zsh/);
    });

    it('fails closed instead of silently selecting OpenAI when the edit CLI lacks Gemini credentials', () => {
      const result = runCli('scripts/openai-automation-edit.ts', [
        '--live',
        '--allow-remote-content',
        '--instruction',
        'Denoise this image.',
      ]);

      expect(result.status).toBe(1);
      expect(result.stderr + result.stdout).toContain('GEMINI_API_KEY or GOOGLE_API_KEY is required');
      expect(result.stderr + result.stdout).toContain('--provider openai');
    });

    it('fails closed instead of silently selecting OpenAI when the smoke CLI lacks Gemini credentials', () => {
      const result = runCli('scripts/openai-automation-smoke.ts', ['--live', '--allow-remote-content']);

      expect(result.status).toBe(1);
      expect(result.stderr + result.stdout).toContain('GEMINI_API_KEY or GOOGLE_API_KEY is required');
      expect(result.stderr + result.stdout).toContain('--provider openai');
    });

    it('clears a prior queue handoff before a later same-id attempt fails', () => {
      const directory = mkdtempSync(join(tmpdir(), 'gimpshop-ai-edit-queue-'));
      temporaryDirectories.push(directory);
      const outputDirectory = join(directory, 'runs');
      const successQueuePath = join(directory, 'success-queue.json');
      const failureQueuePath = join(directory, 'failure-queue.json');

      writeFileSync(successQueuePath, JSON.stringify({ jobs: [{ id: 'shared-job', instruction: 'Denoise this image.' }], mock: true }), 'utf8');
      writeFileSync(failureQueuePath, JSON.stringify({ jobs: [{ id: 'shared-job', instruction: 'Denoise this image.', model: 'gpt-4.1' }], mock: true }), 'utf8');

      const success = runCli('scripts/openai-automation-edit.ts', ['--queue', successQueuePath, '--out-dir', outputDirectory, '--provider', 'openai']);
      const agentCommandPath = join(outputDirectory, 'shared-job', 'agent-command.json');

      expect(success.status).toBe(0);
      expect(readFileSync(agentCommandPath, 'utf8')).toContain('apply-photo-action');

      const failure = runCli('scripts/openai-automation-edit.ts', ['--queue', failureQueuePath, '--out-dir', outputDirectory]);

      expect(failure.status).toBe(1);
      expect(failure.stderr + failure.stdout).toContain('is an OpenAI model');
      expect(existsSync(agentCommandPath)).toBe(false);
    });
  });
});
