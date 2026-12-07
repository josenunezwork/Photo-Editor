import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM launcher without type declarations
import { engineLaunchCommand } from './engine-launch.mjs';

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
