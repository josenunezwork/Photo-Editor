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
  ENGINE_SETTINGS_FLAGS, engineDoctorPorts, engineDoctorReport, engineSettingsFromArgs, engineSettingsPath, resolveInstalledProfiles,
  installedPythonTools, memoizeEngineDoctorPorts, memoizeProfileResolver, mergeEngineSettings, readEngineSettings, writeEngineSettings,
  prepareEngineLaunch, restartFlags,
} from './engineSettings';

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
const saved = await readEngineSettings(path);
const merged = mergeEngineSettings(commandLine, saved);
const doctorPorts = memoizeEngineDoctorPorts(engineDoctorPorts(process.env, CODEX_CLI_DEFAULT_EXECUTABLE, AGY_CLI_DEFAULT_EXECUTABLE));
const resolveProfile = memoizeProfileResolver();
const prepared = await prepareEngineLaunch(merged, doctorPorts, commandLine);
let args = prepared.args;
const checks = prepared.checks;
process.stdout.write(engineDoctorReport(checks));
if (given.includes('--doctor')) process.exit(checks.every(check => check.ok) ? 0 : 1);
if (!checks.every(check => check.ok)) { process.stderr.write('The engine was not started. Fix the problems above, or run the raw worker with: npm run automation:image-worker\n'); process.exit(1); }
const installed = await resolveInstalledProfiles(args, resolveProfile);
args = installed.args;
for (const note of installed.notes) process.stdout.write(note + '\n');
// A copied command reads the usual settings file, so this start is compared with that one, whichever it read itself.
const usualSaved = process.env.GIMPSHOP_ENGINE_SETTINGS ? await readEngineSettings(engineSettingsPath({})).catch(() => null) : saved;
args = [...args, ...(usualSaved === null
  ? ['--restart-settings', 'omits=models']
  : await restartFlags({ commandLine, activeSaved: saved, usualSaved, ports: doctorPorts, runningArgs: args, resolveProfile }))];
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
