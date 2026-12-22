import { chmod, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ENGINE_CONNECTION_COPY } from '@/ui/automation/agentRun/generalImage/generalImageConnectionCopy';
import { engineProblemFix } from '@/ui/automation/agentRun/generalImage/engineProblemFix';
import { acceptInstalledSides, mergeEngineSettings, resolveInstalledProfiles, type EngineSettings } from './engineSettings';
import { createGeneralImageLauncherBackend, generalImageLauncherBackendConfiguration } from './launcherBackend';

// Each row starts an engine the way engine.ts does, reads the refusal, takes the command the page would copy, and starts
// again with exactly that command's flags. The tools are stand-ins that only answer --version.
let root = '';
const tool = (name: string) => join(root, name);
beforeAll(async () => {
  root = await mkdtemp(join(await realpath(tmpdir()), 'gia-accept-'));
  for (const name of ['agy', 'codex']) { await writeFile(tool(name), `#!/bin/sh\necho 1.0.0\n# ${name}\n`); await chmod(tool(name), 0o700); }
});
afterAll(() => rm(root, { recursive: true, force: true }));

const OLD = `5:${'0'.repeat(64)}:0.9`;
const commandFlags = (command: string) => (command.split(' -- ')[1] ?? '').split(' ').map(part => part.replace(/^'|'$/g, ''));

async function start(typed: readonly string[], saved: EngineSettings) {
  const merged = mergeEngineSettings(typed, saved);
  const sides = acceptInstalledSides(merged, saved);
  const { args } = await resolveInstalledProfiles(merged);
  const configuration = generalImageLauncherBackendConfiguration([...args, ...(sides.length ? ['--accept-installed', sides.join(',')] : [])]);
  const backend = createGeneralImageLauncherBackend(configuration, { OPENAI_API_KEY: 'placeholder', GEMINI_API_KEY: 'placeholder' }, 'worker', (async () => { throw new Error('no network'); }) as typeof fetch);
  try { return { status: await backend.status(new AbortController().signal), configuration }; } finally { await backend.close?.(); }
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
    expect(unsaved.status.engineProblem).toEqual({ kind: 'cli-not-accepted', tool: 'agy-cli' });
    expect(copied(unsaved.status.engineProblem)).toBeNull();
  });
});
