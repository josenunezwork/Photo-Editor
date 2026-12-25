import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// The real command, in real processes: `engineSettingsSave.test.ts` holds the rules.
const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

describe('npm run engine -- --save-settings', () => {
  const engine = (path: string, ...args: string[]) => new Promise<{ code: number; stdout: string; stderr: string }>(resolve => {
    const child = execFile(process.execPath, ['scripts/engine-launch.mjs', ...args],
      { env: { ...process.env, PATH: `${join(process.cwd(), 'node_modules', '.bin')}:${process.env.PATH ?? ''}`, GIMPSHOP_ENGINE_KEYS: 'ambient', GIMPSHOP_ENGINE_SETTINGS: path }, timeout: 60_000 },
      (_error, stdout, stderr) => resolve({ code: child.exitCode ?? -1, stdout, stderr }));
  });

  it('keeps the settings a save does not name, and ends with 64 and an untouched file for a misspelled one', async () => {
    const root = await mkdtemp(join(tmpdir(), 'engine-settings-save-'));
    roots.push(root);
    const path = join(root, 'engine.json');
    await writeFile(path, '{"planner-provider":"codex-cli","sandbox":"optional"}');
    expect(await engine(path, '--save-settings', '--critic-provider', 'agy-cli')).toMatchObject({ code: 0, stderr: '' });
    const saved = await readFile(path, 'utf8');
    expect(JSON.parse(saved)).toEqual({ 'planner-provider': 'codex-cli', sandbox: 'optional', 'critic-provider': 'agy-cli' });
    const refused = await engine(path, '--save-settings', '--planer-provider', 'openai');
    expect(refused).toMatchObject({ code: 64, stdout: '' });
    expect(refused.stderr).toContain('--planner-provider');
    expect(await readFile(path, 'utf8')).toBe(saved);
  }, 180_000);
});
