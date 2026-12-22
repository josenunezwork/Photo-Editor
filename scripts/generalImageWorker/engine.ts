/**
 * `npm run engine`: the image worker with saved settings and a startup check.
 *
 *   npm run engine                         start with the saved settings
 *   npm run engine -- --save-settings ...  save the flags that follow as the settings, then exit
 *   npm run engine:doctor                  check what a start would need, then exit
 *
 * The raw `automation:image-worker` script is unchanged and reads no settings file.
 * Named Python helpers (`harmonizeSubject.py`, `defringeSubjectEdges.py`, `contactShadow.py`, …) load from host source
 * at startup, so after changing a helper restart and re-qualify the engine (no sandbox image rebuild is needed).
 */
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname } from 'node:path';

import { AGY_CLI_DEFAULT_EXECUTABLE } from './agyCliProcess';
import { CODEX_CLI_DEFAULT_EXECUTABLE } from './codexCliProcess';
import {
  ENGINE_SETTINGS_FLAGS, INSTALLED_PROFILE, engineDoctorPorts, engineDoctorReport, engineSettingsFromArgs, engineSettingsPath, installedPlannerProfile,
  installedPythonTools, mergeEngineSettings, readEngineSettings, writeEngineSettings,
  prepareEngineLaunch,
} from './engineSettings';
import { FOLLOWS_INSTALL_PREFIX, GENERAL_IMAGE_DEFAULT_PLANNER_PROVIDER } from './launcherBackend';

const given = process.argv.slice(2);
if (given.includes('--help') || given.includes('-h')) {
  process.stdout.write([
    'Usage:',
    '  npm run engine                           Start the local image engine with saved settings.',
    '  npm run engine -- --save-settings ...    Save the flags that follow as the settings, then exit.',
    '  npm run engine -- --smoke                Run the offline replay smoke check, then exit.',
    '  npm run engine:doctor                    Check what a start would need, then exit.',
    '',
    'Settings flags:',
    ...ENGINE_SETTINGS_FLAGS.map(flag => `  --${flag} VALUE`),
  ].join('\n') + '\n');
  process.exit(0);
} else if (given.includes('--bench-dry-run')) {
  const { runOfflineEvalWorker } = await import('../engine-eval/dryRunWorker');
  await runOfflineEvalWorker(given);
} else if (given.includes('--smoke')) {
  try {
    const { runEngineSmoke } = await import('./engineSmoke');
    await runEngineSmoke();
    process.stdout.write('PASS: engine smoke — discovery, pairing, planning, three replay results, cancellation and reconnection. No credentials, Docker or provider requests.\n');
  } catch {
    process.stderr.write('FAIL: engine smoke. The local replay workflow did not complete.\n');
    process.exitCode = 1;
  }
} else if (given.includes('--provider')) {
  if (given[given.indexOf('--provider') + 1] !== 'replay') throw new Error('--provider only accepts replay; real providers use --planner-provider.');
  const { runGeneralImageReplay } = await import('./replayService');
  if (given.includes('--doctor')) process.stdout.write('Replay engine — no real generation. No credentials or container runtime required.\n');
  else await runGeneralImageReplay(given);
} else {
const path = engineSettingsPath(process.env);
if (given.includes('--save-settings')) {
  const settings = engineSettingsFromArgs(given);
  await writeEngineSettings(path, settings);
  process.stdout.write(`Saved ${String(Object.keys(settings).length)} settings to ${path}. Start the engine with: npm run engine\n`);
  process.exit(0);
}
const commandLine = given.filter(value => value !== '--doctor');
const merged = mergeEngineSettings(commandLine, await readEngineSettings(path));
const doctorPorts = engineDoctorPorts(process.env, CODEX_CLI_DEFAULT_EXECUTABLE, AGY_CLI_DEFAULT_EXECUTABLE);
const prepared = await prepareEngineLaunch(merged, doctorPorts, commandLine);
let args = prepared.args;
const checks = prepared.checks;
process.stdout.write(engineDoctorReport(checks));
if (given.includes('--doctor')) process.exit(checks.every(check => check.ok) ? 0 : 1);
if (!checks.every(check => check.ok)) { process.stderr.write('The engine was not started. Fix the problems above, or run the raw worker with: npm run automation:image-worker\n'); process.exit(1); }
const profileAt = args.indexOf('--planner-executable-profile');
const plannerUsesInstalledProfile = profileAt >= 0 && args[profileAt + 1] === INSTALLED_PROFILE;
if (plannerUsesInstalledProfile) {
  const providerAt = args.indexOf('--planner-provider');
  const provider = providerAt >= 0 ? (args[providerAt + 1] ?? '') : GENERAL_IMAGE_DEFAULT_PLANNER_PROVIDER;
  const executableAt = args.indexOf('--planner-executable');
  const executable = executableAt >= 0
    ? args[executableAt + 1]!
    : provider === 'agy-cli'
      ? AGY_CLI_DEFAULT_EXECUTABLE
      : CODEX_CLI_DEFAULT_EXECUTABLE;
  const profile = await installedPlannerProfile(provider, executable);
  args = [...args.slice(0, profileAt + 1), FOLLOWS_INSTALL_PREFIX + profile, ...args.slice(profileAt + 2)];
  process.stdout.write(`Using the planner build that is installed, not the reviewed pin: ${profile.split(':').slice(0, 2).join(' bytes, sha256 ')}.\n`);
}
const criticProviderAt = args.indexOf('--critic-provider');
const criticProvider = criticProviderAt >= 0 ? (args[criticProviderAt + 1] ?? '') : '';
const criticProfileAt = args.indexOf('--critic-executable-profile');
const criticIsCli = criticProvider === 'codex-cli' || criticProvider === 'agy-cli' || criticProvider === 'claude-cli';
if (criticIsCli && ((criticProfileAt >= 0 && args[criticProfileAt + 1] === INSTALLED_PROFILE) || (criticProfileAt < 0 && plannerUsesInstalledProfile))) {
  const criticExecutableAt = args.indexOf('--critic-executable');
  const criticExecutable = criticExecutableAt >= 0
    ? args[criticExecutableAt + 1]!
    : criticProvider === 'agy-cli'
      ? AGY_CLI_DEFAULT_EXECUTABLE
      : CODEX_CLI_DEFAULT_EXECUTABLE;
  const criticProfile = await installedPlannerProfile(criticProvider, criticExecutable);
  args = criticProfileAt >= 0
    ? [...args.slice(0, criticProfileAt + 1), FOLLOWS_INSTALL_PREFIX + criticProfile, ...args.slice(criticProfileAt + 2)]
    : [...args, '--critic-executable-profile', FOLLOWS_INSTALL_PREFIX + criticProfile];
  process.stdout.write(`Using the critic build that is installed, not the reviewed pin: ${criticProfile.split(':').slice(0, 2).join(' bytes, sha256 ')}.\n`);
}
const tools = await installedPythonTools(args, { ...doctorPorts, temporaryDirectory: tmpdir() });
if (tools) {
  args = tools.args;
  // The worker reads the file once at startup; it goes when the process ends.
  process.once('exit', () => { rmSync(dirname(tools.path), { recursive: true, force: true }); });
  process.stdout.write(`Named helpers are offered for sandbox image ${tools.imageId}.\n`);
}
process.argv = [process.argv[0]!, process.argv[1]!, ...args];
await import('../general-image-worker');

}
