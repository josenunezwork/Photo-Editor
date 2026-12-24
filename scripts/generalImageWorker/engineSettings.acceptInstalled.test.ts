import { access, chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

// Where a tool is looked for when no path is set: a folder of this test, never a tool installed on this computer.
const usual = vi.hoisted(() => ({ folder: `${(process.env.TMPDIR ?? '/tmp').replace(/\/$/, '')}/gia-usual-${String(process.pid)}-${String(Date.now())}` }));
vi.mock('./agyCliProcess', async original => ({ ...await original<typeof import('./agyCliProcess')>(), AGY_CLI_DEFAULT_EXECUTABLE: `${usual.folder}/agy` }));
vi.mock('./codexCliProcess', async original => ({ ...await original<typeof import('./codexCliProcess')>(), CODEX_CLI_DEFAULT_EXECUTABLE: `${usual.folder}/codex` }));
import { DESKTOP_APP_ORIGIN } from '@/lib/platform/host/desktopBridgeContract';
import { ENGINE_CONNECTION_COPY } from '@/ui/automation/agentRun/generalImage/generalImageConnectionCopy';
import { formatGeneralImageEngineProblemHeader, parseGeneralImageEngineProblemHeader } from '@/lib/automation/generalImage/engineProblem';
import { engineProblemFix } from '@/ui/automation/agentRun/generalImage/engineProblemFix';
import { engineDoorView } from '@/ui/automation/agentRun/generalImage/engineDoorView';
import { engineProblemSentence, engineRestartNote } from '@/ui/automation/agentRun/generalImage/engineProblemCopy';
import {
  acceptInstalledSides, compareResolvedSetups, installedPlannerProfile, mergeEngineSettings, prepareEngineLaunch, recordEngineLaunch,
  RESOLVED_SETUP_RULES, resolveEngineSetup, resolveInstalledProfiles, restartFlags,
  type EngineDoctorPorts, type EngineSettings,
} from './engineSettings';
import { createGeneralImageLauncherBackend, generalImageLauncherBackendConfiguration, generalImageLauncherRestart } from './launcherBackend';

// Each row starts an engine the way engine.ts does, reads the refusal, takes the command the page would copy, and starts
// again with exactly that command's flags. The tools are stand-ins that only answer --version.
let root = '';
const tool = (name: string) => join(root, name);
beforeAll(async () => {
  root = await mkdtemp(join(await realpath(tmpdir()), 'gia-accept-'));
  for (const name of ['agy', 'codex', 'claude', 'agy2', 'codex2', 'claude2']) await place(tool(name));
});
afterAll(async () => { for (const folder of [root, usual.folder]) await rm(folder, { recursive: true, force: true }); });
afterEach(() => vi.unstubAllGlobals());
const place = async (path: string) => { await writeFile(path, `#!/bin/sh\necho 1.0.0\n# ${path}\n`); await chmod(path, 0o700); };

const OLD = `5:${'0'.repeat(64)}:0.9`;
const OLD_CLAUDE = `5:${'0'.repeat(64)}`;
const commandFlags = (command: string) => (command.split(' -- ')[1] ?? '').split(' ').filter(Boolean).map(part => part.replace(/^'|'$/g, ''));

/** Offline launcher ports: never runs Docker or touches real keys. */
function testPorts(keys: Readonly<{ hasGeminiKey: boolean; hasOpenAIKey: boolean }> = { hasGeminiKey: true, hasOpenAIKey: true }, extra?: Partial<EngineDoctorPorts>): EngineDoctorPorts {
  return {
    exists: path => access(path).then(() => true, () => false),
    command: async () => { throw new Error('no docker in test'); },
    environment: {
      ...(keys.hasOpenAIKey ? { OPENAI_API_KEY: 'placeholder' } : {}),
      ...(keys.hasGeminiKey ? { GEMINI_API_KEY: 'placeholder' } : {}),
    },
    defaultCodexExecutable: `${usual.folder}/codex`,
    defaultAgyExecutable: `${usual.folder}/agy`,
    sessionInstalled: async () => false,
    ...extra,
  };
}

/** What a start hands the restart comparison. Once it is handed over, the live ports refuse to answer: only the record may be read. */
async function launched(typed: readonly string[], activeSaved: EngineSettings, usualSaved: EngineSettings, live: EngineDoctorPorts, resolveProfile = installedPlannerProfile) {
  let over = false;
  const late: string[] = [];
  const guard = <A extends unknown[], T>(name: string, probe: (...args: A) => Promise<T>) => (...args: A): Promise<T> => {
    if (over) { late.push(name); return Promise.reject(new Error(`${name} after the start`)); }
    return probe(...args);
  };
  const launch = recordEngineLaunch({
    ...live,
    exists: guard('exists', live.exists), command: guard('command', live.command),
    ...(live.sessionInstalled ? { sessionInstalled: guard('sessionInstalled', live.sessionInstalled) } : {}),
    ...(live.loadSessionClient ? { loadSessionClient: guard('loadSessionClient', live.loadSessionClient) } : {}),
  });
  const prepared = await prepareEngineLaunch(mergeEngineSettings(typed, activeSaved), launch.ports, typed);
  const { args } = await resolveInstalledProfiles(prepared.args, resolveProfile);
  over = true;
  return { late, args, input: { commandLine: typed, activeSaved, usualSaved, launch, runningArgs: args } };
}

async function startWith(
  typed: readonly string[],
  activeSaved: EngineSettings,
  usualSaved: EngineSettings = activeSaved,
  keys: Readonly<{ hasGeminiKey: boolean; hasOpenAIKey: boolean }> = { hasGeminiKey: true, hasOpenAIKey: true },
  whileRunning?: () => Promise<void>,
) {
  const { args, input, late } = await launched(typed, activeSaved, usualSaved, testPorts(keys));
  const flags = await restartFlags(input);
  expect(late).toEqual([]);
  const started = [...args, ...flags], configuration = generalImageLauncherBackendConfiguration(started);
  const backend = createGeneralImageLauncherBackend(
    configuration,
    { OPENAI_API_KEY: keys.hasOpenAIKey ? 'placeholder' : undefined, GEMINI_API_KEY: keys.hasGeminiKey ? 'placeholder' : undefined },
    'worker',
    (async () => { throw new Error('no network'); }) as typeof fetch,
  );
  try {
    await whileRunning?.();
    const status = await backend.status(new AbortController().signal);
    // As the page reads it: the service adds what a copied command does with typed settings.
    const problem = status.engineProblem && parseGeneralImageEngineProblemHeader(formatGeneralImageEngineProblemHeader({ ...status.engineProblem, ...generalImageLauncherRestart(started) }));
    return { status: { ...status, engineProblem: problem }, configuration };
  } finally { await backend.close?.(); }
}
const start = (typed: readonly string[], saved: EngineSettings, whileRunning?: () => Promise<void>) =>
  startWith(typed, saved, saved, { hasGeminiKey: true, hasOpenAIKey: true }, whileRunning);

const copied = (problem: Awaited<ReturnType<typeof start>>['status']['engineProblem']) => {
  const [fix] = problem ? engineProblemFix(problem, { desktop: false, now: 0 }) : [];
  return fix?.kind === 'copy-command' ? fix.command : null;
};

const rows = (): ReadonlyArray<readonly [string, EngineSettings, 'planner' | 'critic']> => {
  const agyCritic = { 'critic-provider': 'agy-cli', 'critic-executable': tool('agy') };
  return [
    ['agy plans, fixed pin', { 'planner-provider': 'agy-cli', 'planner-executable': tool('agy'), 'planner-executable-profile': OLD }, 'planner'],
    ['agy plans on the reviewed pin', { 'planner-provider': 'agy-cli', 'planner-executable': tool('agy') }, 'planner'],
    ['agy plans, gemini reviews', { 'planner-provider': 'agy-cli', 'planner-executable': tool('agy'), 'critic-provider': 'gemini' }, 'planner'],
    ['codex plans, agy reviews on its own fixed pin', { 'planner-provider': 'codex-cli', 'planner-executable': tool('codex'), 'planner-executable-profile': OLD, ...agyCritic, 'critic-executable-profile': OLD }, 'critic'],
    ['codex plans, agy reviews on the reviewed pin', { 'planner-provider': 'codex-cli', 'planner-executable': tool('codex'), 'planner-executable-profile': OLD, ...agyCritic }, 'critic'],
    ['gemini plans, agy reviews on its own fixed pin', { 'planner-provider': 'gemini', ...agyCritic, 'critic-executable-profile': OLD }, 'critic'],
    ['gemini plans, agy reviews on the reviewed pin', { 'planner-provider': 'gemini', ...agyCritic }, 'critic'],
    ['openai plans, agy reviews on its own fixed pin', { 'planner-provider': 'openai', ...agyCritic, 'critic-executable-profile': OLD }, 'critic'],
    ['openai plans, agy reviews on the reviewed pin', { 'planner-provider': 'openai', ...agyCritic }, 'critic'],
  ];
};

describe('the start command copied for an engine set to one fixed version', () => {
  it.each([0, 1, 2, 3, 4, 5, 6, 7, 8])('clears the refusal on its own side and leaves the other as it was: row %i', async index => {
    const [name, saved, side] = rows()[index]!;
    const before = await start([], saved);
    expect(before.status.engineProblem, name).toEqual({ kind: 'cli-not-accepted', tool: 'agy-cli', pin: side });
    const command = copied(before.status.engineProblem);
    expect(command, name).toBe(ENGINE_CONNECTION_COPY.acceptInstalledCommand(side));
    const after = await start(commandFlags(command!), saved);
    expect(after.status.engineProblem, name).toBeUndefined();
    const other = side === 'planner' ? 'criticExecutableProfile' : 'plannerExecutableProfile';
    expect(after.configuration[other], name).toEqual(before.configuration[other]);
    expect([after.configuration.plannerProvider, after.configuration.criticProvider, after.configuration.plannerExecutable, after.configuration.criticExecutable], name)
      .toEqual([before.configuration.plannerProvider, before.configuration.criticProvider, before.configuration.plannerExecutable, before.configuration.criticExecutable]);
  });

  it('offers no command when it could change the other side, or when the saved settings are not what is running', async () => {
    // A reviewing codex without its own pin would follow an installed planner.
    const both: EngineSettings = { 'planner-provider': 'agy-cli', 'planner-executable': tool('agy'), 'planner-executable-profile': OLD, 'critic-provider': 'codex-cli', 'critic-executable': tool('codex') };
    expect((await start([], both)).status.engineProblem).toEqual({ kind: 'cli-not-accepted', tool: 'agy-cli' });
    // With its own pin it does not.
    const pinnedBoth = { ...both, 'critic-executable-profile': OLD };
    expect(await acceptInstalledSides((await launched([], pinnedBoth, pinnedBoth, testPorts())).input)).toEqual(['planner', 'critic']);
    // Typed once and never saved: the copied command would start another engine.
    const typed = ['--planner-provider', 'gemini', '--critic-provider', 'agy-cli', '--critic-executable', tool('agy')];
    const unsaved = await start(typed, {});
    expect(unsaved.status.engineProblem).toEqual({ kind: 'cli-not-accepted', tool: 'agy-cli', omits: 'models' });
    expect(copied(unsaved.status.engineProblem)).toBeNull();
  });

  const OLD_FOR = (provider: string) => provider === 'claude-cli' ? OLD_CLAUDE : OLD;
  it.each([['no tool at the usual place', false], ['a tool at the usual place', true]] as const)('starts for every pair of planner and critic, with a path of its own on neither, one or both sides: %s', async (_name, present) => {
    await rm(usual.folder, { recursive: true, force: true });
    if (present) { await mkdir(usual.folder); for (const name of ['agy', 'codex']) await place(join(usual.folder, name)); }
    const providers = ['agy-cli', 'codex-cli', 'claude-cli', 'gemini', 'openai'] as const, cli = (provider: string) => provider.endsWith('-cli');
    const cases: { saved: Record<string, string>; planner: string; critic: string }[] = [];
    for (const planner of providers) for (const given of [undefined, ...providers]) for (const paths of ['neither', 'planner', 'critic', 'both']) for (const pins of ['neither', 'planner', 'both']) {
      const critic = given ?? planner, on = (which: string, side: string) => which === side || which === 'both';
      if (planner !== 'agy-cli' && critic !== 'agy-cli') continue;
      if ((on(paths, 'planner') || on(pins, 'planner')) && !cli(planner) || (on(paths, 'critic') || pins === 'both') && !cli(critic)) continue;
      cases.push({ planner, critic, saved: {
        'planner-provider': planner, ...(given ? { 'critic-provider': given } : {}),
        ...(on(paths, 'planner') ? { 'planner-executable': tool(planner.replace('-cli', '')) } : {}), ...(on(paths, 'critic') ? { 'critic-executable': tool(critic.replace('-cli', '2')) } : {}),
        ...(on(pins, 'planner') ? { 'planner-executable-profile': OLD_FOR(planner) } : {}), ...(pins === 'both' ? { 'critic-executable-profile': OLD_FOR(critic) } : {}),
      } });
    }
    let offered = 0, sameTool = 0;
    for (const { saved, planner, critic } of cases) {
      const name = JSON.stringify(saved).replaceAll(root, '');
      // A second Claude needs a path; without one no engine runs, so no page asks.
      const before = await start([], saved).catch((error: unknown) => { expect(String(error), name).toContain('needs --'); return null; });
      const problem = before?.status.engineProblem;
      if (problem?.kind !== 'cli-not-accepted') continue;
      const follows = planner === 'agy-cli' && critic !== planner && cli(critic) && !('critic-executable-profile' in saved);
      expect(problem.pin, name).toBe(follows ? undefined : planner === 'agy-cli' ? 'planner' : 'critic');
      if (!problem.pin) continue;
      offered += 1; if (planner === critic) sameTool += 1;
      const after = await start(commandFlags(copied(problem)!), saved).catch((error: unknown) => { throw new Error(`${name}: ${String(error)}`); });
      expect(after.status.engineProblem?.kind === 'cli-not-accepted' && after.status.engineProblem.pin === problem.pin, name).toBe(false);
      // What the page may offer next follows from what was typed, so it differs too.
      const others = (configuration: object) => ({ ...configuration, acceptInstalled: null, [`${problem.pin!}ExecutableProfile`]: null });
      expect(others(after.configuration), name).toEqual(others(before!.configuration));
    }
    expect(offered).toBeGreaterThan(20); expect(sameTool).toBeGreaterThan(5);
  }, 120_000);

  it('ignores a reviewer version on an engine whose one tool does both jobs, in place of looking for a second tool', async () => {
    await rm(usual.folder, { recursive: true, force: true });
    for (const critic of [[], ['--critic-provider', 'agy-cli']]) {
      const { args, notes } = await resolveInstalledProfiles(['--planner-provider', 'agy-cli', '--planner-executable', tool('agy'), '--planner-executable-profile', 'installed', ...critic, '--critic-executable-profile', 'installed']);
      expect(args).not.toContain('--critic-executable-profile');
      expect(notes).toHaveLength(1);
      expect(() => generalImageLauncherBackendConfiguration(args)).not.toThrow();
    }
  });

  it('images through agy beside another planner use the agy that is installed, and one that cannot be read never stops the start', async () => {
    const saved = (path: string): EngineSettings => ({ 'planner-provider': 'claude-cli', 'planner-executable': tool('claude'), 'planner-executable-profile': 'installed', 'image-provider': 'agy', 'agy-image-executable': path, 'agy-image-choice-file': '/nonexistent/engine-preferences.json' });
    const start = async (path: string) => {
      const launch = await prepareEngineLaunch(mergeEngineSettings([], saved(path)), testPorts(), []);
      const { args, notes } = await resolveInstalledProfiles(launch.args);
      return { notes, detail: launch.checks.find(check => check.name === 'Image service')!.detail, setup: generalImageLauncherBackendConfiguration(args) };
    };
    const good = await start(tool('agy'));
    expect(good.setup).toMatchObject({ plannerProvider: 'claude-cli', imageProvider: 'agy', imageCost: 1, agyImageChoiceFile: '/nonexistent/engine-preferences.json', agyImageExecutable: tool('agy'), agyImageExecutableProfile: { versionLine: '1.0.0', followsInstall: true } });
    // The stand-in calls itself 1.0.0, which was never tried: the start says so by name, and the image service refuses it.
    expect(good.notes.at(-1)).toBe('Antigravity 1.0.0 hasn’t been checked with this app, so it can’t make pictures here. Checked versions: 1.6.4.');
    expect(good.detail).toMatch(/your own Antigravity plan\. This app charges nothing for it and cannot see whether Google counts it/u);
    expect(good.detail).not.toMatch(/not billed|free/iu);
    const bad = await start(tool('no-such-agy'));
    expect(bad.setup).toMatchObject({ imageProvider: 'agy', agyImageExecutable: tool('no-such-agy') });
    expect(bad.setup).not.toHaveProperty('agyImageExecutableProfile');
    expect(bad.notes.at(-1)).toMatch(/could not be checked/u);
    // Another image service, or none, never carries it.
    for (const other of [['--image-provider', 'none'], ['--image-provider', 'gemini'], ['--image-providers', 'gemini,openai']]) expect(mergeEngineSettings(other, saved(tool('agy'))).join(' ')).not.toContain('--agy-image');
  });

  const agyPlans = (): EngineSettings => ({ 'planner-provider': 'agy-cli', 'planner-executable': tool('agy') });
  it.each([
    ['a time limit', ['--planner-turn-timeout-sec', '60'], true, undefined],
    ['reasoning effort', ['--routine-reasoning-effort', 'medium', '--expert-critic-reasoning-effort', 'high'], true, undefined],
    ['no image service', ['--image-provider', 'none'], true, undefined],
    ['a task time limit that cannot be carried', ['--task-timeout-sec', '120'], true, 'other'],
    ['another image service and limit', ['--image-provider', 'gemini', '--image-cost-micros', '1700000'], false, 'models'],
    ['an image limit and a sandbox', ['--image-cost-micros', '1700000', '--docker-image', 'example', '--planner-turn-timeout-sec', '60'], false, 'models'],
    ['the page address', ['--origin', 'http://127.0.0.1:5173', '--port', '48917'], true, undefined],
  ] as const)('carries, notes, or refuses what was typed and never saved: %s', async (_name, typed, offered, omits) => {
    const saved = { ...agyPlans(), 'image-provider': 'gemini', 'image-cost-micros': '1500000' };
    const before = await start(typed, saved), problem = before.status.engineProblem!;
    expect(problem).toMatchObject({ kind: 'cli-not-accepted', ...(offered ? { pin: 'planner' } : {}) });
    expect(problem.omits).toBe(omits);
    const command = copied(problem);
    if (!offered) {
      expect(command).toBeNull();
      return;
    }
    const after = await start(commandFlags(command!), saved);
    expect(after.status.engineProblem).toBeUndefined();
    expect([after.configuration.reasoningEffort, after.configuration.plannerTurnTimeoutSec]).toEqual([before.configuration.reasoningEffort, before.configuration.plannerTurnTimeoutSec]);
    // A spending limit comes only from the saved settings, and images turned off for this start stay off.
    expect(command).not.toMatch(/cost|gemini|openai|docker/);
    expect(after.configuration.imageCost).toBe(typed.includes('none' as never) ? null : 1_500_000);
    const plain = engineProblemSentence({ kind: 'cli-not-accepted', tool: 'agy-cli', pin: 'planner' }, { desktop: false });
    expect(engineProblemSentence(problem, { desktop: false }) === plain).toBe(omits === undefined);
    expect(engineProblemSentence(problem, { desktop: true })).toBe(plain);
  });

  // Money: turning images off for one start must survive the command either button copies, and a changed image limit refuses a command.
  it.each(['Copy Start Command', 'Copy Restart Command'])('%s keeps images off when they were turned off for this start, and refuses a changed image limit', async label => {
    const path = tool('agy-updated'), restarts = label === 'Copy Restart Command';
    await place(path);
    const saved: EngineSettings = { 'planner-provider': 'agy-cli', 'planner-executable': path, ...(restarts ? { 'planner-executable-profile': 'installed' } : {}), 'image-provider': 'gemini', 'image-cost-micros': '1500000' };
    const update = restarts ? () => writeFile(path, '#!/bin/sh\necho 2.0.0\n') : undefined;
    // Images turned off for this start: carried and stays off.
    const offBefore = await start(['--image-provider', 'none', '--planner-turn-timeout-sec', '60', '--critic-reasoning-effort', 'low'], saved, update);
    const offProblem = offBefore.status.engineProblem!;
    expect(offProblem.kind).toBe(restarts ? 'cli-updated' : 'cli-not-accepted');
    expect(engineProblemFix(offProblem, { desktop: false, now: 0 })).toMatchObject([{ label }]);
    const offCommand = copied(offProblem)!, offAfter = await start(commandFlags(offCommand), saved);
    expect(offAfter.configuration.imageCost).toBeNull();
    expect(offCommand).not.toMatch(/cost|gemini|openai/);
    expect([offAfter.configuration.reasoningEffort, offAfter.configuration.plannerTurnTimeoutSec]).toEqual([{ critic: 'low' }, 60]);
    expect(offProblem.omits).toBeUndefined();
    // Image limit changed on the command line (either higher or lower than saved): no command offered.
    for (const cost of ['1700000', '1000000']) {
      if (restarts) await place(path);
      const changed = await start(['--image-provider', 'gemini', '--image-cost-micros', cost, '--planner-turn-timeout-sec', '60'], saved, update);
      expect(changed.status.engineProblem?.omits).toBe('models');
      expect(copied(changed.status.engineProblem)).toBeNull();
    }
  });

  it('the engine door’s Copy Restart Command keeps images off too, and says so when it cannot know', () => {
    const door = (problem?: Parameters<typeof engineRestartNote>[0]) => {
      const { action, sentence } = engineDoorView({ state: 'provider-limited', surface: 'browser', startCommand: '', checkCommand: '', restartCommand: ENGINE_CONNECTION_COPY.restartCommand(problem), restartNote: engineRestartNote(problem) });
      return { command: action.kind === 'copy-command' ? action.command.copy : null, sentence };
    };
    expect(door({ kind: 'usage-limit', carry: 'image-provider:none' }).command).toContain(' --image-provider none');
    expect(door({ kind: 'usage-limit', omits: 'models' })).toMatchObject({ command: null, sentence: expect.stringContaining('the command you used') });
    expect(door({ kind: 'usage-limit', omits: 'image' }).sentence).toContain('leaves out');
    expect(door().sentence).toContain('turning images off');
  });

  it('a restart repeats a typed "installed" version, but no effort or time limit meant for a planner it does not start', async () => {
    const restart = async (typed: string[], saved: EngineSettings) => generalImageLauncherRestart(
      await restartFlags((await launched(typed, saved, saved, testPorts())).input),
    );
    const agy = { 'planner-provider': 'agy-cli', 'planner-executable': tool('agy') } as const;
    expect(await restart([], agy)).toEqual({});
    expect(await restart(['--planner-executable-profile', 'installed'], agy)).toEqual({ carry: 'planner-executable-profile:installed' });
    expect(await restart(['--planner-provider', 'agy-cli', '--planner-executable', tool('agy'), '--planner-executable-profile', 'installed', '--routine-reasoning-effort', 'max', '--planner-turn-timeout-sec', '60', '--image-provider', 'none'], { 'planner-provider': 'gemini' }))
      .toEqual({ omits: 'models' });
    // The raw worker reads no settings file, so a start with the saved ones could be any engine.
    expect(generalImageLauncherRestart(['--planner-provider', 'agy-cli'])).toEqual({ omits: 'models' });
  });

  it('after Copy Start Command and then an update, Copy Restart Command starts ready', async () => {
    const path = tool('agy-again');
    await place(path);
    const saved: EngineSettings = { 'planner-provider': 'agy-cli', 'planner-executable': path, 'planner-executable-profile': OLD };
    const first = await start([], saved), typed = commandFlags(copied(first.status.engineProblem)!);
    const updated = await start(typed, saved, () => writeFile(path, '#!/bin/sh\necho 2.0.0\n'));
    expect(updated.status.engineProblem).toMatchObject({ kind: 'cli-updated' });
    const again = await start(commandFlags(copied(updated.status.engineProblem)!), saved);
    expect(again.status).toMatchObject({ providerReady: true, engineProblem: undefined });
  });

  it('gives the desktop app, at its own address, no command and no error', () => {
    vi.stubGlobal('window', { location: { origin: DESKTOP_APP_ORIGIN } });
    for (const pin of ['planner', 'critic', undefined] as const) expect(engineProblemFix({ kind: 'cli-not-accepted', tool: 'agy-cli', checked: true, ...(pin ? { pin } : {}) }, { desktop: true, now: 0 })).toEqual([]);
  });

  // Reviewer round-3b attacks (review-3-agy-neon.report.md)
  it('review-3b #1: alternate settings file with images off never turns usual-file paid images back on', async () => {
    const agy = tool('agy-r3b-1');
    await place(agy);
    const usualSaved: EngineSettings = {
      'planner-provider': 'agy-cli', 'planner-executable': agy, 'planner-executable-profile': 'installed',
      'image-provider': 'gemini', 'image-cost-micros': '1500000', 'routine-reasoning-effort': 'max', 'planner-turn-timeout-sec': '60',
    };
    const altSaved: EngineSettings = { 'planner-provider': 'agy-cli', 'planner-executable': agy, 'planner-executable-profile': 'installed' };
    const before = await startWith([], altSaved, usualSaved, { hasGeminiKey: false, hasOpenAIKey: false }, () => writeFile(agy, '#!/bin/sh\necho 2.0.0\n'));
    expect(before.configuration.imageCost).toBeNull();
    expect(before.status.engineProblem?.kind).toBe('cli-updated');
    const command = copied(before.status.engineProblem);
    if (command !== null) {
      const after = await startWith(commandFlags(command), usualSaved, usualSaved, { hasGeminiKey: true, hasOpenAIKey: true });
      expect(after.configuration.imageCost).toBeNull();
      expect(before.status.engineProblem?.omits).toBe('other');
      expect(engineProblemSentence(before.status.engineProblem!, { desktop: false })).toContain('leaves out');
    }
  });

  it('review-3b #2: carrying installed planner never drops a typed fixed critic pin', async () => {
    const agy = tool('agy-r3b-2');
    await place(agy);
    const saved: EngineSettings = { 'planner-provider': 'agy-cli', 'planner-executable': agy, 'critic-provider': 'codex-cli', 'critic-executable': tool('codex') };
    const before = await start(['--planner-executable-profile', 'installed', '--critic-executable-profile', OLD], saved, () => writeFile(agy, '#!/bin/sh\necho 2.0.0\n'));
    expect(before.configuration.criticExecutableProfile?.followsInstall).toBeUndefined();
    expect(before.status.engineProblem?.kind).toBe('cli-updated');
    expect(copied(before.status.engineProblem)).toBeNull();
    expect(before.status.engineProblem?.omits).toBe('models');
  });

  it('review-3b #3: alternate settings file on reviewed pin refuses silent switch to usual-file installed profile', async () => {
    const usualSaved: EngineSettings = { 'planner-provider': 'agy-cli', 'planner-executable': tool('agy'), 'planner-executable-profile': 'installed' };
    const altSaved: EngineSettings = { 'planner-provider': 'agy-cli', 'planner-executable': tool('agy') };
    const flags = await restartFlags((await launched([], altSaved, usualSaved, testPorts())).input);
    const problem = { kind: 'key-missing', tool: 'gemini', ...generalImageLauncherRestart(flags) } as const;
    expect(engineProblemSentence(problem, { desktop: false })).toMatch(/command you used/);
    expect(copied(problem)).toBeNull();
  });

  // Property over every setting and saved value the launcher accepts, plus a second settings file (GIMPSHOP_ENGINE_SETTINGS).
  it('property: across every launcher setting, saved value, and second settings file, every offered command resolves to the same setup under the rules, never spends more, and never loosens a pin', async () => {
    // Fast deterministic resolver so hundreds of setups run offline without spawning any real CLI or Docker.
    const fakeProfile = async (provider: string, executable: string) => {
      const tag = executable.split('/').at(-1) ?? 'bin';
      const bytes = 100 + tag.length;
      const hash = tag.charCodeAt(0).toString(16).padStart(2, '0').repeat(32);
      return provider === 'claude-cli' ? `${String(bytes)}:${hash}` : `${String(bytes)}:${hash}:1.0.0`;
    };
    const fakePorts = (keys: Readonly<{ hasGeminiKey: boolean; hasOpenAIKey: boolean }>, sessionInstalled = false): EngineDoctorPorts => ({
      exists: async () => true,
      command: async () => { throw new Error('no docker'); },
      environment: {
        ...(keys.hasOpenAIKey ? { OPENAI_API_KEY: 'sk-test-secret' } : {}),
        ...(keys.hasGeminiKey ? { GEMINI_API_KEY: 'AIza-test-secret' } : {}),
      },
      defaultCodexExecutable: tool('codex'),
      defaultAgyExecutable: tool('agy'),
      sessionInstalled: async () => sessionInstalled,
      loadSessionClient: async () => ({
        SESSION_CACHE_ONLY_PROTOCOL: 'ready-only-v1',
        getCachedSessionCredentials: ({ aliases }: { aliases: readonly string[] }) =>
          Object.fromEntries(aliases.map(alias => [alias, 'session-secret'])),
      }),
    });

    const agyBase: EngineSettings = { 'planner-provider': 'agy-cli', 'planner-executable': tool('agy') };
    const splitBase: EngineSettings = { 'planner-provider': 'codex-cli', 'planner-executable': tool('codex'), 'critic-provider': 'agy-cli', 'critic-executable': tool('agy') };
    const agyCodexBase: EngineSettings = { 'planner-provider': 'agy-cli', 'planner-executable': tool('agy'), 'critic-provider': 'codex-cli', 'critic-executable': tool('codex') };
    const apiBase: EngineSettings = { 'planner-provider': 'openai' };

    interface CaseSpec {
      readonly label: string;
      readonly typed: readonly string[];
      readonly activeSaved: EngineSettings;
      readonly usualSaved: EngineSettings;
      readonly keys: Readonly<{ hasGeminiKey: boolean; hasOpenAIKey: boolean }>;
      readonly sessionInstalled?: boolean;
    }

    const cases: CaseSpec[] = [];
    const bothKeys = { hasGeminiKey: true, hasOpenAIKey: true };
    const noKeys = { hasGeminiKey: false, hasOpenAIKey: false };
    const openaiOnly = { hasGeminiKey: false, hasOpenAIKey: true };

    // 1. Every carried setting (timeout, efforts, installed profiles, image-provider:none) over saved values.
    const carriedEntries: readonly (readonly [string, string, readonly (string | undefined)[], EngineSettings])[] = [
      ['planner-turn-timeout-sec', '60', [undefined, '60', '300', '900'], agyBase],
      ['planner-turn-timeout-sec', '900', [undefined, '60'], splitBase],
      ['routine-reasoning-effort', 'medium', [undefined, 'low', 'medium', 'max'], agyBase],
      ['repair-reasoning-effort', 'high', [undefined, 'low', 'xhigh'], agyBase],
      ['critic-reasoning-effort', 'xhigh', [undefined, 'low', 'max'], splitBase],
      ['expert-critic-reasoning-effort', 'max', [undefined, 'medium', 'max'], splitBase],
      ['planner-executable-profile', 'installed', [undefined, OLD, 'installed'], agyBase],
      ['critic-executable-profile', 'installed', [undefined, OLD, 'installed'], splitBase],
      ['image-provider', 'none', [undefined, 'none', 'gemini', 'openai'], agyBase],
    ];
    for (const [flagName, typedValue, beforeValues, base] of carriedEntries) {
      for (const before of beforeValues) {
        const saved: EngineSettings = {
          ...base,
          ...(flagName === 'image-provider' && before === 'gemini' ? { 'image-cost-micros': '1500000' } : {}),
          ...(flagName === 'image-provider' && before === 'openai' ? { 'image-cost-micros': '500000' } : {}),
          ...(before ? { [flagName]: before } : {}),
        };
        cases.push({ label: `carry ${flagName}=${typedValue} over ${String(before)}`, typed: [`--${flagName}`, typedValue], activeSaved: saved, usualSaved: saved, keys: bothKeys });
        cases.push({ label: `carry ${flagName}=${typedValue} over ${String(before)} (no keys)`, typed: [`--${flagName}`, typedValue], activeSaved: saved, usualSaved: saved, keys: noKeys });
      }
    }

    // 2. Every non-carried setting in both directions (typed over saved, AND in usualSaved while absent from activeSaved via GIMPSHOP_ENGINE_SETTINGS).
    const settingsUnderTest: readonly (readonly [string, readonly string[], EngineSettings, EngineSettings])[] = [
      ['planner-provider', ['--planner-provider', 'claude-cli', '--planner-executable', tool('claude')], agyBase, { 'planner-provider': 'claude-cli', 'planner-executable': tool('claude') }],
      ['planner-executable', ['--planner-executable', tool('agy2')], agyBase, { ...agyBase, 'planner-executable': tool('agy2') }],
      ['planner-executable-profile fixed', ['--planner-executable-profile', OLD], agyBase, { ...agyBase, 'planner-executable-profile': OLD }],
      ['planner-executable-profile installed vs fixed', ['--planner-executable-profile', OLD], { ...agyBase, 'planner-executable-profile': 'installed' }, { ...agyBase, 'planner-executable-profile': 'installed' }],
      ['planner-model', ['--planner-model', 'gemini-3-pro'], agyBase, { ...agyBase, 'planner-model': 'gemini-3-pro' }],
      ['routine-model', ['--routine-model', 'gemini-3-pro'], agyBase, { ...agyBase, 'routine-model': 'gemini-3-pro' }],
      ['critic-provider', ['--critic-provider', 'gemini'], agyBase, { ...agyBase, 'critic-provider': 'gemini' }],
      ['critic-executable', ['--critic-executable', tool('agy2')], splitBase, { ...splitBase, 'critic-executable': tool('agy2') }],
      ['critic-executable-profile fixed with installed planner', ['--planner-executable-profile', 'installed', '--critic-executable-profile', OLD], agyCodexBase, { ...agyCodexBase, 'critic-executable-profile': OLD }],
      ['critic-model', ['--critic-model', 'gemini-3-pro'], splitBase, { ...splitBase, 'critic-model': 'gemini-3-pro' }],
      ['model-service-tier', ['--model-service-tier', 'default'], splitBase, { ...splitBase, 'model-service-tier': 'default' }],
      ['model-concurrency', ['--model-concurrency', '2'], agyBase, { ...agyBase, 'model-concurrency': '2' }],
      ['model-repair-calls', ['--model-repair-calls', '8'], agyBase, { ...agyBase, 'model-repair-calls': '8' }],
      ['image-provider gemini + cost', ['--image-provider', 'gemini', '--image-cost-micros', '1700000'], { ...agyBase, 'image-provider': 'gemini', 'image-cost-micros': '1500000' }, { ...agyBase, 'image-provider': 'gemini', 'image-cost-micros': '1700000' }],
      ['image-provider lower cost', ['--image-provider', 'gemini', '--image-cost-micros', '1000000'], { ...agyBase, 'image-provider': 'gemini', 'image-cost-micros': '1500000' }, { ...agyBase, 'image-provider': 'gemini', 'image-cost-micros': '1000000' }],
      ['image-providers order', ['--image-providers', 'openai,gemini', '--image-cost-micros', '1500000'], { ...agyBase, 'image-providers': 'gemini,openai', 'image-cost-micros': '1500000' }, { ...agyBase, 'image-providers': 'openai,gemini', 'image-cost-micros': '1500000' }],
      ['agy-image-executable', ['--agy-image-executable', tool('agy2')], { ...splitBase, 'image-provider': 'agy' }, { ...splitBase, 'image-provider': 'agy', 'agy-image-executable': tool('agy2') }],
      ['image-provider openai over automatic', ['--image-provider', 'openai', '--image-cost-micros', '500000'], agyBase, { ...agyBase, 'image-provider': 'openai', 'image-cost-micros': '500000' }],
      ['gemini-image-model', ['--gemini-image-model', 'lite-first'], { ...agyBase, 'image-provider': 'gemini', 'image-cost-micros': '1500000' }, { ...agyBase, 'image-provider': 'gemini', 'image-cost-micros': '1500000' }],
      ['gemini-regional-mask', ['--gemini-regional-mask', 'hard-mask'], { ...agyBase, 'image-provider': 'gemini', 'image-cost-micros': '1500000' }, { ...agyBase, 'image-provider': 'gemini', 'image-cost-micros': '1500000' }],
      ['docker-socket', ['--docker-socket', '/tmp/alt.sock'], agyBase, { ...agyBase, 'docker-socket': '/tmp/alt.sock' }],
      ['docker-image', ['--docker-image', 'example:v2'], agyBase, { ...agyBase, 'docker-image': 'example:v2' }],
      ['qualified-python-tools', ['--qualified-python-tools', '/tmp/q.json'], agyBase, { ...agyBase, 'qualified-python-tools': '/tmp/q.json' }],
      ['credential-source', ['--credential-source', 'environment'], apiBase, { ...apiBase, 'credential-source': 'photo-editor-session' }],
      ['sam31', ['--sam31-python', '/p', '--sam31-checkpoint', '/c', '--sam31-code-root', '/r', '--sam31-coreml', 'off'], agyBase, { ...agyBase, 'sam31-python': '/p', 'sam31-checkpoint': '/c', 'sam31-code-root': '/r', 'sam31-coreml': 'off' }],
      ['lama native', ['--lama-python', '/lp', '--lama-weights', '/lw'], agyBase, { ...agyBase, 'lama-python': '/lp', 'lama-weights': '/lw' }],
      ['lama docker override', ['--lama-runner', 'docker'], { ...agyBase, 'lama-python': '/lp', 'lama-weights': '/lw' }, { ...agyBase, 'lama-python': '/lp', 'lama-weights': '/lw', 'lama-runner': 'docker' }],
      ['sandbox optional', ['--sandbox', 'optional'], agyBase, { ...agyBase, sandbox: 'optional' }],
      ['compute-slots', ['--compute-slots', '2'], agyBase, agyBase],
      ['max-active-tasks', ['--max-active-tasks', '3'], agyBase, agyBase],
      ['task-timeout-sec', ['--task-timeout-sec', '120'], agyBase, agyBase],
      ['operation-plan-reasoning-effort', ['--operation-plan-reasoning-effort', 'medium'], splitBase, splitBase],
      ['phase-timing', ['--phase-timing'], agyBase, agyBase],
      ['origin and port', ['--origin', 'http://127.0.0.1:4173', '--port', '48999'], agyBase, { ...agyBase, origin: 'http://127.0.0.1:5173' }],
      ['unknown extra flag', ['--future-setting', 'yes'], agyBase, agyBase],
    ];
    for (const [label, typed, base, alt] of settingsUnderTest) {
      // Typed on command line over base saved file.
      cases.push({ label: `typed: ${label}`, typed, activeSaved: base, usualSaved: base, keys: bothKeys, sessionInstalled: label === 'credential-source' });
      // GIMPSHOP_ENGINE_SETTINGS: active = alt, usual = base (active has extra setting).
      cases.push({ label: `alt-has: ${label}`, typed: [], activeSaved: alt, usualSaved: base, keys: bothKeys, sessionInstalled: label === 'credential-source' });
      // GIMPSHOP_ENGINE_SETTINGS: active = base, usual = alt (usual has extra setting!).
      cases.push({ label: `usual-has: ${label}`, typed: [], activeSaved: base, usualSaved: alt, keys: bothKeys, sessionInstalled: label === 'credential-source' });
    }
    // Second settings file with missing keys (Attack #1 class) and partial keys (openai-only vs automatic gemini,openai).
    cases.push({
      label: 'alt no-images no-keys vs usual paid gemini + effort + timeout',
      typed: [],
      activeSaved: { ...agyBase, 'planner-executable-profile': 'installed' },
      usualSaved: { ...agyBase, 'planner-executable-profile': 'installed', 'image-provider': 'gemini', 'image-cost-micros': '1500000', 'routine-reasoning-effort': 'max', 'planner-turn-timeout-sec': '60' },
      keys: noKeys,
    });
    cases.push({
      label: 'typed openai-only under openaiOnly keys vs usual automatic',
      typed: ['--image-provider', 'openai'],
      activeSaved: agyBase,
      usualSaved: agyBase,
      keys: openaiOnly,
    });
    cases.push({
      label: 'alt reviewed pin vs usual installed pin',
      typed: [],
      activeSaved: agyBase,
      usualSaved: { ...agyBase, 'planner-executable-profile': 'installed' },
      keys: bothKeys,
    });

    let checkedCommands = 0, refusedCommands = 0;
    for (const spec of cases) {
      const ports = fakePorts(spec.keys, spec.sessionInstalled);
      const allKeyPorts = fakePorts(bothKeys, spec.sessionInstalled);
      const running = await resolveEngineSetup(spec.typed, spec.activeSaved, ports, fakeProfile);
      const { input, late } = await launched(spec.typed, spec.activeSaved, spec.usualSaved, ports, fakeProfile);
      const flags = await restartFlags(input);
      expect(late, spec.label).toEqual([]);
      const restart = generalImageLauncherRestart(flags);
      const acceptAt = flags.indexOf('--accept-installed');
      const acceptSides = acceptAt >= 0 ? flags[acceptAt + 1]!.split(',') as ('planner' | 'critic')[] : [];

      for (const kind of ['cli-updated', 'key-missing', 'key-refused', 'cli-not-accepted'] as const) {
        const pinSides: readonly (('planner' | 'critic') | undefined)[] = kind === 'cli-not-accepted' ? (acceptSides.length ? acceptSides : [undefined]) : [undefined];
        for (const pin of pinSides) {
          const problem = { kind, tool: 'agy-cli' as const, ...(pin ? { pin } : {}), ...restart };
          // Round-trip through the real header format/parser so any malformed carry/omits fails immediately.
          const roundTripped = parseGeneralImageEngineProblemHeader(formatGeneralImageEngineProblemHeader(problem));
          expect(roundTripped, `${spec.label} (${kind})`).toEqual(problem);
          const command = copied(roundTripped);
          const sentence = engineProblemSentence(roundTripped!, { desktop: false });
          // Never put a key, path or secret in a command or message.
          for (const text of [sentence, ...(command ? [command] : [])]) {
            expect(text, spec.label).not.toContain(root);
            expect(text, spec.label).not.toMatch(/sk-test-secret|AIza-test-secret|session-secret/);
          }
          if (command === null) {
            refusedCommands += 1;
            continue;
          }
          checkedCommands += 1;
          const restartedFlags = commandFlags(command);
          const after = await resolveEngineSetup(restartedFlags, spec.usualSaved, ports, fakeProfile);
          const afterWithKeys = await resolveEngineSetup(restartedFlags, spec.usualSaved, allKeyPorts, fakeProfile);
          const acceptedKey = pin === 'planner' ? 'plannerExecutableProfile' : pin === 'critic' ? 'criticExecutableProfile' : null;
          const diff = compareResolvedSetups(running, after, acceptedKey ? new Set([acceptedKey]) : new Set());

          // Rule 2: every 'same' key matches in both directions.
          expect(diff.sameDiffer, `${spec.label} (${kind}/${String(pin)})`).toEqual([]);
          // Rule 2: any differing 'may-differ' key is announced in the message.
          if (diff.mayDiffer.length > 0) {
            expect(problem.omits, `${spec.label} (${kind})`).toBe('other');
            expect(sentence, `${spec.label} (${kind})`).toContain('leaves out');
          }
          // Spending invariant: never able to spend more, even if all keys become available later.
          if (running.imageCost === null) {
            expect(after.imageCost, `${spec.label} (${kind})`).toBeNull();
            expect(afterWithKeys.imageCost, `${spec.label} (${kind})`).toBeNull();
          } else {
            expect(after.imageCost, `${spec.label} (${kind})`).toBe(running.imageCost);
            const runningWithKeys = await resolveEngineSetup(spec.typed, spec.activeSaved, allKeyPorts, fakeProfile);
            expect(afterWithKeys.imageCost, `${spec.label} (${kind})`).toBe(runningWithKeys.imageCost);
          }
          // Pin invariant: never accepts a tool version the running engine would refuse.
          if (acceptedKey !== 'plannerExecutableProfile' && running.plannerExecutableProfile?.followsInstall !== true) {
            expect(after.plannerExecutableProfile?.followsInstall, `${spec.label} (${kind})`).toBeUndefined();
          }
          if (acceptedKey !== 'criticExecutableProfile' && running.criticExecutableProfile?.followsInstall !== true) {
            expect(after.criticExecutableProfile?.followsInstall, `${spec.label} (${kind})`).toBeUndefined();
          }
          if (acceptedKey !== null) {
            expect(after[acceptedKey]?.followsInstall, `${spec.label} (${kind}/${String(pin)})`).toBe(true);
          }
        }
      }
    }
    expect(checkedCommands).toBeGreaterThan(80);
    expect(refusedCommands).toBeGreaterThan(80);
    // Sanity check: every key of RESOLVED_SETUP_RULES has one of the three rules.
    expect(Object.values(RESOLVED_SETUP_RULES).every(rule => rule === 'same' || rule === 'may-differ' || rule === 'ignore')).toBe(true);
  }, 60_000);

  it('keeps of a key only that it was there, and offers no command from something the start never found out', async () => {
    const session = {
      sessionInstalled: async () => true,
      loadSessionClient: async () => ({ SESSION_CACHE_ONLY_PROTOCOL: 'ready-only-v1', getCachedSessionCredentials: ({ aliases }: { aliases: readonly string[] }) => Object.fromEntries(aliases.map(alias => [alias, 'fake-session-key'])) }),
    };
    const saved: EngineSettings = { 'planner-provider': 'agy-cli', 'planner-executable': tool('agy') };
    for (const live of [testPorts(), testPorts(undefined, session)]) {
      const { input } = await launched([], saved, saved, live);
      const { ports } = input.launch.replay();
      const client = await ports.loadSessionClient!() as { getCachedSessionCredentials: (request: { aliases: string[] }) => object };
      expect([...Object.values(ports.environment), ...Object.values(client.getCachedSessionCredentials({ aliases: ['openai', 'gemini'] }))].every(value => value === 'present')).toBe(true);
      expect(await restartFlags(input)).toEqual(['--accept-installed', 'planner', '--restart-settings', 'none']);
    }
    // The key source was typed, so this start never asked whether the session a restart would use is there.
    const typed = await launched(['--credential-source', 'environment'], saved, saved, testPorts(undefined, session));
    expect(await restartFlags(typed.input)).toEqual(['--restart-settings', 'omits=models']);
  });

  it('review-3c #2: non-CLI planner skips resolveProfile in resolveInstalledProfiles and never executes an unpinned CLI critic in restartFlags', async () => {
    const dir = await mkdtemp(join(await realpath(tmpdir()), 'gia-r4-noncli-'));
    try {
      const marker = join(dir, 'critic-ran.txt');
      const agy = join(dir, 'agy');
      await writeFile(agy, `#!${process.execPath}\nrequire('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran');\nconsole.log('1.0.0');\n`);
      await chmod(agy, 0o700);
      const probed: string[] = [];
      for (const provider of ['gemini', 'openai'] as const) {
        const result = await resolveInstalledProfiles(
          ['--planner-provider', provider, '--planner-executable-profile', 'installed', '--critic-provider', 'agy-cli', '--critic-executable', agy],
          async (p, exe) => { probed.push(`${p}:${exe}`); return `10:${'a'.repeat(64)}:1.0.0`; },
        );
        expect(result.args).not.toContain('--critic-executable-profile');
      }
      expect(probed).toEqual([]);

      const saved: EngineSettings = {
        'planner-provider': 'gemini',
        'critic-provider': 'agy-cli',
        'critic-executable': agy,
        sandbox: 'optional',
        'image-provider': 'none',
      };
      const flags = await restartFlags((await launched([], saved, saved, testPorts({ hasGeminiKey: true, hasOpenAIKey: false }))).input);
      expect(flags).toEqual(['--accept-installed', 'critic', '--restart-settings', 'none']);
      expect(await readFile(marker, 'utf8').catch(() => null)).toBeNull();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
