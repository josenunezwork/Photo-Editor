import { chmod, lstat, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { mergeEngineSettings, readEngineSettings, type EngineSettings } from './engineSettings';
import { changeEngineSettings, engineSettingsChange, EngineSettingsSaveError, saveEngineSettings } from './engineSettingsSave';
import { GENERAL_IMAGE_DEFAULT_PLANNER_PROVIDER } from './launcherBackend';

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) { await chmod(root, 0o700); await rm(root, { recursive: true, force: true }); } });
const folder = async () => { const root = await mkdtemp(join(tmpdir(), 'engine-settings-save-')); roots.push(root); return root; };
const save = (path: string, ...args: string[]) => saveEngineSettings(path, ['--save-settings', ...args]);
const refusal = (saving: Promise<unknown>) => saving.then(() => { throw new Error('It was saved.'); }, (error: unknown) => {
  if (!(error instanceof EngineSettingsSaveError)) throw error;
  return error;
});

describe('saving engine settings', () => {
  it('changes only the settings a save names, for this person alone to read, and keeps the file before it', async () => {
    const path = join(await folder(), 'nested', 'engine.json');
    await save(path, '--planner-provider', 'codex-cli', '--sandbox', 'optional', '--docker-socket', '/run/d.sock');
    const first = await readFile(path, 'utf8');
    await save(path, '--critic-provider', 'agy-cli');
    expect(await readEngineSettings(path)).toEqual({ 'planner-provider': 'codex-cli', sandbox: 'optional', 'docker-socket': '/run/d.sock', 'critic-provider': 'agy-cli' });
    expect(await readFile(`${path}.previous`, 'utf8')).toBe(first);
    for (const file of [path, `${path}.previous`]) expect((await stat(file)).mode & 0o777).toBe(0o600);
    await save(path, '--unset', 'sandbox', '--unset', 'docker-socket', '--model-concurrency', '2');
    expect(await readEngineSettings(path)).toEqual({ 'planner-provider': 'codex-cli', 'critic-provider': 'agy-cli', 'model-concurrency': '2' });
  });

  it('writes nothing when nothing changes, so the kept copy is still the one before the last real change', async () => {
    const path = join(await folder(), 'engine.json');
    await writeFile(path, '{"sandbox":"optional"}');
    await save(path, '--sandbox', 'required');
    const saved = await stat(path);
    for (const again of [['--sandbox', 'required'], ['--unset', 'critic-model']]) await save(path, ...again);
    expect((await stat(path)).ino).toBe(saved.ino);
    expect(await readFile(`${path}.previous`, 'utf8')).toBe('{"sandbox":"optional"}');
  });

  it.each<readonly [string, readonly string[], string]>([
    ['a misspelled name', ['--planer-provider', 'openai'], '--planner-provider'],
    ['one bad name among good ones', ['--sandbox', 'required', '--port', '48732'], '--port'],
    ['a name without its value', ['--planner-model', '--sandbox', 'required'], '--planner-model needs a value'],
    ['a name at the end without its value', ['--sandbox'], '--sandbox needs a value'],
    ['an empty value', ['--docker-socket', ''], '--docker-socket needs a value'],
    ['a value the engine would refuse', ['--sandbox', 'maybe'], 'sandbox must be required or optional'],
    ['a provider that does not exist', ['--planner-provider', 'codex'], 'codex-cli'],
    ['a name written with =', ['--planner-model=gpt'], 'space'],
    ['a name twice', ['--sandbox', 'required', '--sandbox', 'optional'], 'twice'],
    ['a name both set and unset', ['--sandbox', 'required', '--unset', 'sandbox'], 'both set and unset'],
    ['a misspelled name to unset', ['--unset', 'planer-model'], '--planner-model'],
    ['--unset with no name', ['--unset'], '--unset needs'],
    ['a stray word', ['planner-model', 'gpt'], '--name value'],
    ['no setting at all', [], 'at least one'],
  ])('refuses %s with 64 and leaves the file alone', async (_name, args, says) => {
    const path = join(await folder(), 'engine.json'), before = '{ "planner-provider": "codex-cli" }';
    await writeFile(path, before);
    const error = await refusal(save(path, ...args));
    expect(error.exitCode).toBe(64);
    expect(error.message).toContain(says);
    expect(await readFile(path, 'utf8')).toBe(before);
    await expect(stat(`${path}.previous`)).rejects.toThrow();
  });

  it('never repeats what was typed as a value in a refusal, because it may be a key', async () => {
    const path = join(await folder(), 'engine.json');
    for (const args of [['--openai-api-key', 'SECRET'], ['--openai-api-key=SECRET'], ['--sandbox', 'optional', 'SECRET'], ['--sandbox=SECRET'], ['--planner-provider', 'SECRET']]) {
      expect((await refusal(save(path, ...args))).message).not.toContain('SECRET');
    }
  });

  it('does not take a file it cannot read, or cannot replace, for an empty one', async () => {
    const root = await folder(), path = join(root, 'engine.json');
    for (const broken of ['', '{"sandbox":"optional"', '{"unheard-of":"x"}']) {
      await writeFile(path, broken);
      expect((await refusal(save(path, '--sandbox', 'required'))).exitCode).toBe(1);
      expect(await readFile(path, 'utf8')).toBe(broken);
    }
    await writeFile(path, '{"sandbox":"optional"}');
    await chmod(path, 0o000);
    expect((await refusal(save(path, '--critic-provider', 'openai'))).exitCode).toBe(1);
    await chmod(path, 0o600);
    await chmod(root, 0o500);
    expect((await refusal(save(path, '--critic-provider', 'openai'))).exitCode).toBe(1);
    expect(await readFile(path, 'utf8')).toBe('{"sandbox":"optional"}');
  });

  it('replaces the file a linked settings file points to, and keeps the link', async () => {
    const root = await folder(), path = join(root, 'engine.json'), real = join(root, 'real.json');
    await writeFile(real, '{"sandbox":"optional"}');
    await symlink(real, path);
    await save(path, '--critic-provider', 'openai');
    expect((await lstat(path)).isSymbolicLink()).toBe(true);
    expect(await readEngineSettings(real)).toEqual({ sandbox: 'optional', 'critic-provider': 'openai' });
  });

  it('says what it removed besides the settings it was asked about', async () => {
    const path = join(await folder(), 'engine.json');
    await writeFile(path, '{"planner-provider":"codex-cli","planner-model":"gpt-6.2-sol"}');
    expect(await save(path, '--planner-provider', 'openai')).toMatch(/planner-model.*gpt-6\.2-sol.*codex-cli/);
  });
});

describe('a save that changes a provider', () => {
  const PIN = `5:${'0'.repeat(64)}:0.9`;
  const codex: EngineSettings = {
    'docker-socket': '/run/d.sock', 'planner-provider': 'codex-cli', 'planner-executable': '/opt/codex', 'planner-executable-profile': PIN, 'planner-model': 'gpt-6.2-sol',
    'routine-reasoning-effort': 'low', 'repair-reasoning-effort': 'high', 'critic-reasoning-effort': 'medium', 'expert-critic-reasoning-effort': 'high',
  };
  const agyCritic: EngineSettings = { 'critic-provider': 'agy-cli', 'critic-executable': '/opt/agy', 'critic-executable-profile': PIN, 'critic-model': 'gemini-4-carbon', 'critic-reasoning-effort': 'low' };
  const { 'critic-reasoning-effort': _critic, 'expert-critic-reasoning-effort': _expert, ...codexPlanner } = codex;

  it.each<readonly [string, EngineSettings, readonly string[], EngineSettings]>([
    ['takes the old planner’s program, model and efforts away, and those of the critic that follows it', codex, ['--planner-provider', 'agy-cli'],
      { 'docker-socket': '/run/d.sock', 'planner-provider': 'agy-cli' }],
    ['keeps what the same save says about the new planner', codex, ['--planner-provider', 'agy-cli', '--planner-model', 'gemini-4-neon-high', '--critic-reasoning-effort', 'low'],
      { 'docker-socket': '/run/d.sock', 'planner-provider': 'agy-cli', 'planner-model': 'gemini-4-neon-high', 'critic-reasoning-effort': 'low' }],
    ['keeps a critic of its own when only the planner changes', { ...codexPlanner, ...agyCritic }, ['--planner-provider', 'gemini'],
      { 'docker-socket': '/run/d.sock', 'planner-provider': 'gemini', ...agyCritic }],
    ['takes only the critic’s own settings away when the critic changes', { ...codexPlanner, ...agyCritic }, ['--critic-provider', 'openai'],
      { ...codexPlanner, 'critic-provider': 'openai' }],
    ['keeps `installed`, which accepts any program, for another program but not for an online model', { 'planner-provider': 'codex-cli', 'planner-executable-profile': 'installed', 'critic-provider': 'agy-cli', 'critic-executable-profile': 'installed' },
      ['--planner-provider', 'agy-cli', '--critic-provider', 'openai'], { 'planner-provider': 'agy-cli', 'planner-executable-profile': 'installed', 'critic-provider': 'openai' }],
    ['counts going back to the usual planner as a change', codex, ['--unset', 'planner-provider'], { 'docker-socket': '/run/d.sock' }],
    ['counts the usual planner as the old one when none was saved', { 'planner-model': 'gemini-4-hydrogen-low' }, ['--planner-provider', 'codex-cli'], { 'planner-provider': 'codex-cli' }],
    ['changes nothing else when the usual planner is named for the first time', { 'planner-model': 'a' }, ['--planner-provider', GENERAL_IMAGE_DEFAULT_PLANNER_PROVIDER], { 'planner-model': 'a', 'planner-provider': GENERAL_IMAGE_DEFAULT_PLANNER_PROVIDER }],
    ['changes nothing else when the same provider is named again', { ...codexPlanner, ...agyCritic }, ['--planner-provider', 'codex-cli', '--critic-provider', 'agy-cli'], { ...codexPlanner, ...agyCritic }],
    ['changes nothing else when the critic is named as the planner it already followed', codex, ['--critic-provider', 'codex-cli'], { ...codex, 'critic-provider': 'codex-cli' }],
  ])('%s', (_name, saved, args, expected) => {
    expect(changeEngineSettings(saved, engineSettingsChange(args)).settings).toEqual(expected);
  });

  it('replaces the other spelling of one choice, which the engine refuses to start beside it', () => {
    const after = (saved: EngineSettings, ...args: string[]) => changeEngineSettings(saved, engineSettingsChange(args)).settings;
    expect(after({ 'image-providers': 'gemini,openai', 'image-cost-micros': '1500000' }, '--image-provider', 'openai')).toEqual({ 'image-provider': 'openai', 'image-cost-micros': '1500000' });
    expect(after({ 'image-provider': 'gemini' }, '--image-providers', 'openai,gemini')).toEqual({ 'image-providers': 'openai,gemini' });
    expect(after({ 'routine-model': 'a' }, '--planner-model', 'b')).toEqual({ 'planner-model': 'b' });
  });

  it('keeps the spending ceiling while images are off, and starts without it', () => {
    const { settings } = changeEngineSettings({ 'image-provider': 'openai', 'image-cost-micros': '250000' }, engineSettingsChange(['--image-provider', 'none']));
    expect(settings).toEqual({ 'image-provider': 'none', 'image-cost-micros': '250000' });
    expect(mergeEngineSettings([], settings)).toEqual(['--image-provider', 'none']);
    expect(mergeEngineSettings(['--image-provider', 'openai'], settings)).toEqual(['--image-provider', 'openai', '--image-cost-micros', '250000']);
  });
});
