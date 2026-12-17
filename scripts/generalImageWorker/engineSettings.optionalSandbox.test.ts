import { describe, expect, it, vi } from 'vitest';
import { engineDoctor, parseEngineSettings, prepareEngineLaunch, type EngineDoctorPorts } from './engineSettings';

const base = ['--planner-provider', 'codex-cli', '--image-provider', 'none'];

function fakePorts(runtimeUp: boolean) {
  const dockerCalls = [] as string[][];
  const command = vi.fn(async (file: string, args: readonly string[]) => {
    if (file === 'docker') {
      dockerCalls.push([...args]);
      if (!runtimeUp) throw new Error('no runtime');
      if (args.includes('--format') && args.includes('image')) return 'sha256:abc\n';
      return 'ok';
    }
    return 'ok';
  });
  const ports: EngineDoctorPorts = {
    exists: async path => runtimeUp || !path.endsWith('.sock'),
    command, environment: {}, defaultCodexExecutable: '/opt/codex',
    loadSessionClient: async () => { throw new Error('uninjected-session-client'); },
  };
  return { ports, dockerCalls };
}

describe('sandbox: optional', () => {
  it('required keeps a missing runtime a problem', async () => {
    const { ports } = fakePorts(false);
    const checks = await engineDoctor([...base, '--sandbox', 'required'], ports);
    expect(checks.find(check => check.name === 'Container runtime')).toMatchObject({ ok: false });
    expect(checks.every(check => check.ok)).toBe(false);
  });

  it('optional with no runtime passes every check and makes no docker call after the socket miss', async () => {
    const { ports, dockerCalls } = fakePorts(false);
    const prepared = await prepareEngineLaunch([...base, '--sandbox', 'optional', '--qualified-python-tools', 'installed', '--docker-image', 'toolkit:1'], ports);
    expect(prepared.checks.every(check => check.ok)).toBe(true);
    expect(prepared.checks.find(check => check.name === 'Container runtime')?.detail).toContain('Not running');
    expect(prepared.checks.find(check => check.name === 'Sandbox image')).toMatchObject({ ok: true });
    expect(prepared.checks.find(check => check.name === 'Named helpers')).toMatchObject({ ok: true });
    expect(dockerCalls).toHaveLength(0);
  });

  it('optional with no runtime adds no qualified-python-tools, drops an installed one, and strips sandbox', async () => {
    const { ports } = fakePorts(false);
    const plain = await prepareEngineLaunch([...base, '--sandbox', 'optional'], ports);
    expect(plain.args).not.toContain('--qualified-python-tools');
    expect(plain.args).not.toContain('--sandbox');
    const installed = await prepareEngineLaunch([...base, '--sandbox', 'optional', '--qualified-python-tools', 'installed', '--docker-image', 'toolkit:1'], ports);
    expect(installed.args).not.toContain('--qualified-python-tools');
    expect(installed.args).not.toContain('--sandbox');
    expect(installed.args).toContain('--docker-image');
    // A saved `installed` with no docker-image is not a problem while the sandbox is optional and down.
    const noImage = await prepareEngineLaunch([...base, '--sandbox', 'optional', '--qualified-python-tools', 'installed'], ports);
    expect(noImage.checks.every(check => check.ok)).toBe(true);
    expect(noImage.args).not.toContain('--qualified-python-tools');
  });

  it('with the runtime answering, optional equals required apart from the stripped flag', async () => {
    const args = [...base, '--docker-image', 'toolkit:1', '--qualified-python-tools', 'installed'];
    const required = await prepareEngineLaunch([...args, '--sandbox', 'required'], fakePorts(true).ports);
    const optional = await prepareEngineLaunch([...args, '--sandbox', 'optional'], fakePorts(true).ports);
    const absent = await prepareEngineLaunch(args, fakePorts(true).ports);
    expect(optional.checks).toEqual(required.checks);
    expect(optional.args).toEqual(required.args);
    expect(optional.args).toEqual(absent.args);
    expect(optional.args).toContain('--qualified-python-tools');
  });

  it('refuses an invalid sandbox value, in a settings file and on a launch', async () => {
    expect(() => parseEngineSettings('{"sandbox":"maybe"}')).toThrow(/sandbox/);
    expect(parseEngineSettings('{"sandbox":"optional"}')).toEqual({ sandbox: 'optional' });
    await expect(prepareEngineLaunch([...base, '--sandbox', 'maybe'], fakePorts(true).ports)).rejects.toThrow(/sandbox/);
    await expect(prepareEngineLaunch([...base, '--sandbox'], fakePorts(true).ports)).rejects.toThrow(/sandbox/);
  });
});
