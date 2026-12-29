import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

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
