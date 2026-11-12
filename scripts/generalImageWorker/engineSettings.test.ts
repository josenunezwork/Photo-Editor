import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  engineDoctor, engineDoctorReport, engineSettingsFromArgs, engineSettingsPath, installedPlannerProfile, mergeEngineSettings, parseEngineSettings,
  readEngineSettings, writeEngineSettings, type EngineDoctorPorts,
} from './engineSettings';

const ports = (overrides: Partial<EngineDoctorPorts> = {}): EngineDoctorPorts => ({
  exists: async () => true, command: async () => 'ok', environment: {}, defaultCodexExecutable: '/opt/codex', ...overrides,
});

describe('engine settings', () => {
  it('accepts only the worker’s own value flags and never a dash-led value', () => {
    expect(parseEngineSettings('{"planner-provider":"codex-cli","model-concurrency":2}')).toEqual({ 'planner-provider': 'codex-cli', 'model-concurrency': '2' });
    for (const text of ['[', '[]', 'null', '{"openai-api-key":"x"}', '{"port":"1"}', '{"docker-socket":""}', '{"docker-socket":"--origin"}', '{"docker-socket":true}']) {
      expect(() => parseEngineSettings(text)).toThrow();
    }
  });

  it('adds saved settings the command line did not give, and lets the command line win', () => {
    const merged = mergeEngineSettings(['--planner-provider', 'openai'], { 'planner-provider': 'codex-cli', 'docker-socket': '/run/docker.sock' });
    expect(merged).toEqual(['--planner-provider', 'openai', '--docker-socket', '/run/docker.sock']);
  });

  it('leaves CLI-only saved settings out when one run overrides the planner with an API provider', () => {
    const saved = { 'planner-provider': 'codex-cli', 'planner-executable-profile': 'installed', 'planner-executable': '/opt/codex', 'docker-socket': '/run/d.sock' } as const;
    expect(mergeEngineSettings(['--planner-provider', 'openai'], saved)).toEqual(['--planner-provider', 'openai', '--docker-socket', '/run/d.sock']);
    expect(mergeEngineSettings([], saved)).toEqual(['--docker-socket', '/run/d.sock', '--planner-provider', 'codex-cli', '--planner-executable', '/opt/codex', '--planner-executable-profile', 'installed']);
  });

  it('saves what a command line spells out and reads it back, with owner-only permissions', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'engine-settings-')), 'nested', 'engine.json');
    const settings = engineSettingsFromArgs(['--save-settings', '--docker-socket', '/run/docker.sock', '--planner-provider', 'codex-cli', '--port', '48732', '--fixture']);
    expect(settings).toEqual({ 'docker-socket': '/run/docker.sock', 'planner-provider': 'codex-cli' });
    await writeEngineSettings(path, settings);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect(await readEngineSettings(path)).toEqual(settings);
    expect(await readEngineSettings(join(tmpdir(), 'engine-settings-absent.json'))).toEqual({});
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(settings);
  });

  it('takes its path from the environment before the home directory', () => {
    expect(engineSettingsPath({ GIMPSHOP_ENGINE_SETTINGS: '/tmp/x.json' })).toBe('/tmp/x.json');
    expect(engineSettingsPath({})).toMatch(/\.config\/gimpshop\/engine\.json$/);
  });

  it('describes the installed planner build in the launcher’s own profile form', async () => {
    const file = join(await mkdtemp(join(tmpdir(), 'engine-profile-')), 'cli');
    await writeFile(file, 'abc');
    expect(await installedPlannerProfile('claude-cli', file)).toBe('3:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('engine startup check', () => {
  it('passes a complete CLI setup and says sign-in is checked by the first request', async () => {
    const checks = await engineDoctor(['--docker-socket', '/run/d.sock', '--docker-image', 'toolkit:1', '--planner-provider', 'codex-cli',
      '--sam31-python', '/s/python', '--sam31-checkpoint', '/s/w.pt', '--sam31-code-root', '/s/code'], ports());
    expect(checks.map(check => [check.name, check.ok])).toEqual([['Container runtime', true], ['Sandbox image', true], ['Object detection', true], ['Planner', true]]);
    expect(checks[3]!.detail).toContain('/opt/codex');
    expect(checks[3]!.detail).toContain('first request');
  });

  it('names each missing piece with one thing to do about it', async () => {
    const checks = await engineDoctor(['--planner-provider', 'openai', '--sam31-python', '/s/python'], ports({ exists: async path => path === '/s/python' }));
    expect(checks.map(check => [check.name, check.ok])).toEqual([['Container runtime', false], ['Object detection', false], ['Planner', false]]);
    expect(checks[0]!.detail).toContain('/var/run/docker.sock');
    expect(checks[1]!.detail).toBe('Missing or not found: sam31-checkpoint, sam31-code-root.');
    for (const check of checks) expect(check.fix).toBeTruthy();
    const report = engineDoctorReport(checks);
    expect(report.match(/PROBLEM/g)).toHaveLength(3);
    expect(report.match(/Fix: /g)).toHaveLength(3);
  });

  it('treats a runtime that does not answer, a missing image and a missing CLI as problems, and no detection as a choice', async () => {
    const dead = await engineDoctor(['--docker-image', 'toolkit:1'], ports({ command: async () => { throw new Error('refused'); }, environment: { OPENAI_API_KEY: 'present' } }));
    expect(dead.map(check => [check.name, check.ok])).toEqual([['Container runtime', false], ['Object detection', true], ['Planner', true]]);
    const noImage = await engineDoctor(['--docker-image', 'toolkit:1', '--planner-provider', 'claude-cli'], ports({ command: async (_file, args) => { if (args.includes('image')) throw new Error('absent'); return 'ok'; } }));
    expect(noImage.map(check => [check.name, check.ok])).toEqual([['Container runtime', true], ['Sandbox image', false], ['Object detection', true], ['Planner', false]]);
    const session = await engineDoctor(['--planner-provider', 'gemini', '--credential-source', 'photo-editor-session'], ports());
    expect(session.at(-1)).toMatchObject({ name: 'Planner', ok: true });
  });
});
