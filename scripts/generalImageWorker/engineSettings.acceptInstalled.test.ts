import { chmod, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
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
import { restartFlags, acceptInstalledSides, defaultEngineImageService, mergeEngineSettings, resolveInstalledProfiles, type EngineSettings } from './engineSettings';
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
const commandFlags = (command: string) => (command.split(' -- ')[1] ?? '').split(' ').map(part => part.replace(/^'|'$/g, ''));

async function start(typed: readonly string[], saved: EngineSettings, whileRunning?: () => Promise<void>) {
  const merged = mergeEngineSettings(typed, saved);
  const { args } = await resolveInstalledProfiles(defaultEngineImageService(merged, { hasGeminiKey: true, hasOpenAIKey: true }));
  const started = [...args, ...restartFlags(merged, saved)], configuration = generalImageLauncherBackendConfiguration(started);
  const backend = createGeneralImageLauncherBackend(configuration, { OPENAI_API_KEY: 'placeholder', GEMINI_API_KEY: 'placeholder' }, 'worker', (async () => { throw new Error('no network'); }) as typeof fetch);
  try {
    await whileRunning?.();
    const status = await backend.status(new AbortController().signal);
    // As the page reads it: the service adds what a copied command does with typed settings.
    const problem = status.engineProblem && parseGeneralImageEngineProblemHeader(formatGeneralImageEngineProblemHeader({ ...status.engineProblem, ...generalImageLauncherRestart(started) }));
    return { status: { ...status, engineProblem: problem }, configuration };
  } finally { await backend.close?.(); }
}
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
    expect(acceptInstalledSides(mergeEngineSettings([], { ...both, 'critic-executable-profile': OLD }), { ...both, 'critic-executable-profile': OLD })).toEqual(['planner', 'critic']);
    // Typed once and never saved: the copied command would start another engine.
    const typed = ['--planner-provider', 'gemini', '--critic-provider', 'agy-cli', '--critic-executable', tool('agy')];
    const unsaved = await start(typed, {});
    expect(unsaved.status.engineProblem).toEqual({ kind: 'cli-not-accepted', tool: 'agy-cli', omits: 'models' });
    expect(copied(unsaved.status.engineProblem)).toBeNull();
  });

  const OLD_FOR = (provider: string) => provider === 'claude-cli' ? OLD.split(':').slice(0, 2).join(':') : OLD;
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

  const agyPlans = (): EngineSettings => ({ 'planner-provider': 'agy-cli', 'planner-executable': tool('agy') });
  it.each([
    ['a time limit', ['--planner-turn-timeout-sec', '60'], undefined],
    ['reasoning effort', ['--routine-reasoning-effort', 'medium', '--expert-critic-reasoning-effort', 'high'], undefined],
    ['no image service', ['--image-provider', 'none'], undefined],
    ['another image service and limit', ['--image-provider', 'gemini', '--image-cost-micros', '1700000'], 'image'],
    ['an image limit and a sandbox', ['--image-cost-micros', '1700000', '--docker-image', 'example', '--planner-turn-timeout-sec', '60'], 'image,other'],
    ['the page address', ['--origin', 'http://127.0.0.1:5173', '--port', '48917'], undefined],
  ] as const)('carries or names what was typed and never saved: %s', async (_name, typed, omits) => {
    const saved = { ...agyPlans(), 'image-provider': 'gemini', 'image-cost-micros': '1500000' };
    const before = await start(typed, saved), problem = before.status.engineProblem!;
    expect(problem).toMatchObject({ kind: 'cli-not-accepted', pin: 'planner' });
    expect(problem.omits).toBe(omits);
    const command = copied(problem)!, after = await start(commandFlags(command), saved);
    expect(after.status.engineProblem).toBeUndefined();
    expect([after.configuration.reasoningEffort, after.configuration.plannerTurnTimeoutSec]).toEqual([before.configuration.reasoningEffort, before.configuration.plannerTurnTimeoutSec]);
    // A spending limit comes only from the saved settings, and images turned off for this start stay off.
    expect(command).not.toMatch(/cost|gemini|openai|docker/);
    expect(after.configuration.imageCost).toBe(typed.includes('none' as never) ? null : 1_500_000);
    const plain = engineProblemSentence({ kind: 'cli-not-accepted', tool: 'agy-cli', pin: 'planner' }, { desktop: false });
    expect(engineProblemSentence(problem, { desktop: false }) === plain).toBe(omits === undefined);
    expect(engineProblemSentence(problem, { desktop: true })).toBe(plain);
  });

  // Money: turning images off for one start must survive the command either button copies.
  it.each(['Copy Start Command', 'Copy Restart Command'])('%s keeps images off when they were turned off for this start, and never adds spending', async label => {
    const path = tool('agy-updated'), restarts = label === 'Copy Restart Command';
    await place(path);
    const saved: EngineSettings = { 'planner-provider': 'agy-cli', 'planner-executable': path, ...(restarts ? { 'planner-executable-profile': 'installed' } : {}), 'image-provider': 'gemini', 'image-cost-micros': '1500000' };
    const update = restarts ? () => writeFile(path, '#!/bin/sh\necho 2.0.0\n') : undefined;
    for (const [typed, imageCost, omits] of [
      [['--image-provider', 'none', '--planner-turn-timeout-sec', '60', '--critic-reasoning-effort', 'low'], null, undefined],
      [['--image-provider', 'gemini', '--image-cost-micros', '1700000', '--planner-turn-timeout-sec', '60', '--critic-reasoning-effort', 'low'], 1_500_000, 'image'],
    ] as const) {
      if (restarts) await place(path);
      const before = await start(typed, saved, update), problem = before.status.engineProblem!;
      expect(problem.kind).toBe(restarts ? 'cli-updated' : 'cli-not-accepted');
      expect(engineProblemFix(problem, { desktop: false, now: 0 })).toMatchObject([{ label }]);
      const command = copied(problem)!, after = await start(commandFlags(command), saved);
      expect(after.configuration.imageCost).toBe(imageCost);
      expect(command).not.toMatch(/cost|gemini|openai/);
      expect([after.configuration.reasoningEffort, after.configuration.plannerTurnTimeoutSec]).toEqual([{ critic: 'low' }, 60]);
      expect(problem.omits).toBe(omits);
      expect(engineProblemSentence(problem, { desktop: false }).includes('leaves out')).toBe(omits !== undefined);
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
    const restart = (typed: string[], saved: EngineSettings) => generalImageLauncherRestart(restartFlags(mergeEngineSettings(typed, saved), saved));
    const agy = { 'planner-provider': 'agy-cli', 'planner-executable': tool('agy') } as const;
    expect(restart([], agy)).toEqual({});
    expect(restart(['--planner-executable-profile', 'installed'], agy)).toEqual({ carry: 'planner-executable-profile:installed' });
    expect(restart(['--planner-provider', 'agy-cli', '--planner-executable', tool('agy'), '--planner-executable-profile', 'installed', '--routine-reasoning-effort', 'max', '--planner-turn-timeout-sec', '60', '--image-provider', 'none'], { 'planner-provider': 'gemini' }))
      .toEqual({ omits: 'models' });
    // The raw worker reads no settings file, so a start with the saved ones could be any engine.
    expect(generalImageLauncherRestart(['--planner-provider', 'agy-cli'])).toEqual({ omits: 'models' });
  });

  const carried = [
    ...['60', '900'].map(value => ['planner-turn-timeout-sec', value]),
    ...['routine', 'repair', 'critic', 'expert-critic'].flatMap(route => ['low', 'medium', 'high', 'xhigh', 'max'].map(value => [`${route}-reasoning-effort`, value])),
    ['planner-executable-profile', 'installed'], ['critic-executable-profile', 'installed'], ['image-provider', 'none'],
  ] as [string, string][];
  it.each(['cli-updated', 'key-missing', 'key-refused'] as const)('for %s, every typed setting a command can carry survives it over every saved one, or no command is offered', kind => {
    // Agy does both jobs, or codex plans and agy reviews.
    const engines: Record<string, string>[] = [agyPlans(), { ...agyPlans(), 'planner-executable': tool('codex'), 'planner-provider': 'codex-cli', 'critic-provider': 'agy-cli', 'critic-executable': tool('agy') }];
    const command = (typed: string[], saved: EngineSettings) => {
      const problem = { kind, tool: 'agy-cli', ...generalImageLauncherRestart(restartFlags(mergeEngineSettings(typed, saved), saved)) } as const;
      const [action] = engineProblemFix(problem, { desktop: false, now: 0 });
      return action?.kind === 'copy-command' ? mergeEngineSettings(commandFlags(action.command), saved) : null;
    };
    const value = (args: readonly string[], name: string) => args[args.indexOf(`--${name}`) + 1];
    for (const engine of engines) {
      for (const [name, typed] of carried) for (const before of [undefined, ...carried.filter(([other]) => other === name).map(([, other]) => other), ...(name.endsWith('profile') ? [OLD] : name === 'image-provider' ? ['gemini'] : [])]) {
        const saved = { ...engine, ...(name === 'image-provider' && before === 'gemini' ? { 'image-cost-micros': '1500000' } : {}), ...(before ? { [name]: before } : {}) };
        const again = command([`--${name}`, typed], saved);
        expect(again && value(again, name), `${name} ${typed} over ${String(before)}`).toBe(typed);
        if (name === 'image-provider') expect(again).not.toContain('--image-cost-micros');
        // The same setting typed for a planner that was not saved belongs to another engine.
        expect(command(['--planner-provider', 'claude-cli', '--planner-executable', tool('claude'), `--${name}`, typed], saved), name).toBeNull();
      }
      const all = [...new Map(carried)].flatMap(([name, last]) => [`--${name}`, last]), again = command(all, engine)!;
      for (const [name, last] of new Map(carried)) expect(value(again, name), name).toBe(last);
    }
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
});
