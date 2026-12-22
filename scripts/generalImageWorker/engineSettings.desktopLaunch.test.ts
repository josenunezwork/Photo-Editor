/** The desktop app's own settings file, fed to the launcher the bundled engine runs, for each sandbox a person may have. */
import { describe, expect, it } from 'vitest';
import { engineSettingsFor, type SetupDetail } from '../../desktop/src/engineSetup';
import { GENERAL_IMAGE_DOCKER_IMAGE } from './dockerRunner';
import { INSTALLED_PYTHON_TOOLS, mergeEngineSettings, prepareEngineLaunch, type EngineDoctorPorts } from './engineSettings';
import { GENERAL_IMAGE_INPAINT_HELPER_REVISION, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION } from './pythonToolContext';

const SOCKET = '/fake/docker.sock';
const V1 = 'gimpshop/general-image-worker:experimental-toolkit-v1';
const LAMA = 'gimpshop/general-image-worker:toolkit-lama';
const id = (digit: string) => 'sha256:' + digit.repeat(64);

interface FakeImage { readonly created: string; readonly id: string; readonly label?: string; readonly toolkit: boolean }
type Images = Readonly<Record<string, FakeImage>>;
const plain: FakeImage = { created: '2026-12-01T10:00:00Z', id: id('1'), toolkit: true };
const lama: FakeImage = { created: '2026-12-02T10:00:00Z', id: id('2'), label: GENERAL_IMAGE_INPAINT_HELPER_REVISION, toolkit: true };
/** An image built before the helpers' packages were added. */
const old: FakeImage = { created: '2026-10-26T10:00:00Z', id: id('3'), toolkit: false };

/** `images` null: no runtime answers. */
function fakeDocker(images: Images | null) {
  const runs = [] as string[][];
  const ports: EngineDoctorPorts = {
    exists: async path => images !== null || !path.endsWith('.sock'),
    command: async (_file, args) => {
      if (images === null) throw new Error('no runtime');
      if (args.includes('version')) return '29.0.0\n';
      if (args.includes('ls')) return Object.keys(images).map(reference => `${reference}\n`).join('');
      if (args.includes('run')) {
        runs.push([...args]);
        const image = Object.values(images).find(entry => args.includes(entry.id));
        if (!image) throw new Error('absent');
        return image.toolkit ? `${GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION}\n` : 'missing: scipy, pymatting\n';
      }
      const image = images[args.at(-1)!];
      if (!image) throw new Error('absent');
      const format = args[args.indexOf('--format') + 1]!;
      return format === '{{.Id}}' ? `${image.id}\n` : `${format.startsWith('{{.Created}}') ? `${image.created} ` : ''}${image.id} ${image.label ?? ''}\n`;
    },
    environment: {}, defaultCodexExecutable: '/opt/codex',
    loadSessionClient: async () => { throw new Error('uninjected-session-client'); },
  };
  return { ports, runs };
}

/** What the desktop app writes before a bundled start. */
function desktopSettings(sandbox: SetupDetail['reply']['sandbox']): Record<string, string> {
  const settings = engineSettingsFor({
    reply: { runtime: 'bundled', sandbox, planner: { chosen: 'claude-cli', choices: ['claude-cli'], saved: null }, keyUse: { openai: false, gemini: false }, nativeModels: 'not-configured' },
    socket: sandbox === 'ready' || sandbox === 'image-missing' ? SOCKET : null,
    plannerExecutable: '/opt/homebrew/bin/claude',
    preferences: { planner: null, keyUse: { openai: false, gemini: false } },
  });
  if (settings === null) throw new Error('no planner');
  return settings;
}

async function launch(settings: Record<string, string>, images: Images | null) {
  const docker = fakeDocker(images);
  const prepared = await prepareEngineLaunch(mergeEngineSettings([], settings), docker.ports, []);
  const value = (name: string) => { const at = prepared.args.indexOf(name); return at < 0 ? null : prepared.args[at + 1]; };
  const detail = (name: string) => prepared.checks.find(check => check.name === name)?.detail ?? '';
  return { ...prepared, runs: docker.runs, image: value('--docker-image'), tools: value('--qualified-python-tools'), detail, problems: prepared.checks.filter(check => !check.ok) };
}

describe('the desktop app’s settings start the bundled engine', () => {
  it('with no container runtime: starts without the sandbox', async () => {
    const started = await launch(desktopSettings('stopped'), null);
    expect(started.problems).toEqual([]);
    expect(started).toMatchObject({ image: null, tools: null, runs: [] });
  });

  it('with a runtime and no sandbox image: starts without the sandbox and says how to build it', async () => {
    const started = await launch(desktopSettings('image-missing'), {});
    expect(started.problems).toEqual([]);
    expect(started).toMatchObject({ image: null, tools: null, runs: [] });
    expect(started.detail('Sandbox image')).toContain('starts without its sandbox');
  });

  it('with the image the manual builds: starts with that image and its helpers', async () => {
    const started = await launch(desktopSettings('ready'), { [GENERAL_IMAGE_DOCKER_IMAGE]: plain });
    expect(started.problems).toEqual([]);
    expect(started).toMatchObject({ image: GENERAL_IMAGE_DOCKER_IMAGE, tools: INSTALLED_PYTHON_TOOLS });
    expect(started.detail('Named helpers')).toContain(`Offered for ${GENERAL_IMAGE_DOCKER_IMAGE}`);
  });

  it('with a LaMa image, under its own tag or the default one: starts with it and needs no package check', async () => {
    for (const reference of [LAMA, GENERAL_IMAGE_DOCKER_IMAGE]) {
      const started = await launch(desktopSettings('ready'), { [reference]: lama });
      expect(started.problems).toEqual([]);
      expect(started).toMatchObject({ image: reference, tools: INSTALLED_PYTHON_TOOLS, runs: [] });
    }
  });

  it('with only another tag of our image: uses the newest of them and says so', async () => {
    const started = await launch(desktopSettings('ready'), { [V1]: plain, 'gimpshop/general-image-worker:older': { ...plain, created: '2026-11-05T10:00:00Z', id: id('4') } });
    expect(started.problems).toEqual([]);
    expect(started).toMatchObject({ image: V1, tools: INSTALLED_PYTHON_TOOLS });
    expect(started.detail('Sandbox image')).toContain(`Using ${V1}`);
  });

  it('with an image built before the helpers: starts on it without helpers and says why', async () => {
    const started = await launch(desktopSettings('ready'), { [GENERAL_IMAGE_DOCKER_IMAGE]: old });
    expect(started.problems).toEqual([]);
    expect(started).toMatchObject({ image: GENERAL_IMAGE_DOCKER_IMAGE, tools: null });
    expect(started.detail('Named helpers')).toContain('packages they need were not found');
  });

  it('when the image went away after the app looked: still starts', async () => {
    const started = await launch(desktopSettings('ready'), {});
    expect(started.problems).toEqual([]);
    expect(started).toMatchObject({ image: null, tools: null });
  });
});

describe('plain npm run engine with nothing saved about the sandbox', () => {
  const settings = { 'planner-provider': 'codex-cli', 'docker-socket': SOCKET };

  it('offers the helpers of the default image', async () => {
    const started = await launch(settings, { [GENERAL_IMAGE_DOCKER_IMAGE]: plain });
    expect(started).toMatchObject({ problems: [], image: GENERAL_IMAGE_DOCKER_IMAGE, tools: INSTALLED_PYTHON_TOOLS });
  });

  it('checks the packages in a closed container that can neither pull nor reach the network', async () => {
    const { runs } = await launch(settings, { [GENERAL_IMAGE_DOCKER_IMAGE]: plain });
    expect(runs).toHaveLength(1);
    expect(runs[0]!.slice(0, 3)).toEqual(['--host', `unix://${SOCKET}`, 'run']);
    for (const pair of [['--pull', 'never'], ['--network', 'none'], ['--cap-drop', 'ALL'], ['--user', '65534:65534']]) expect(runs[0]!.join(' ')).toContain(pair.join(' '));
    expect(runs[0]).toEqual(expect.arrayContaining(['--rm', '--read-only', plain.id]));
  });

  it('still refuses when no sandbox image is installed or its id cannot be read', async () => {
    for (const images of [{}, { [GENERAL_IMAGE_DOCKER_IMAGE]: { ...plain, id: '' } }] as Images[]) {
      const started = await launch(settings, images);
      expect(started.image).toBeNull();
      if (Object.keys(images).length === 0) expect(started.problems.map(check => check.name)).toEqual(['Sandbox image']);
    }
  });

  it('leaves a saved image without helpers exactly as saved', async () => {
    const started = await launch({ ...settings, 'docker-image': V1 }, { [V1]: plain });
    expect(started).toMatchObject({ problems: [], image: V1, tools: null, runs: [] });
  });

  it('names one command and its download size when there is no local fill', async () => {
    const started = await launch(settings, { [GENERAL_IMAGE_DOCKER_IMAGE]: plain });
    expect(started.detail('Sandbox image')).toContain('npm run engine:setup-fill');
    expect(started.detail('Sandbox image')).toContain('204 MB');
  });
});
