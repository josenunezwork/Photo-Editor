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
  INSTALLED_PROFILE, engineDoctor, engineDoctorPorts, engineDoctorReport, engineSettingsFromArgs, engineSettingsPath, installedPlannerProfile,
  installedPythonTools, mergeEngineSettings, readEngineSettings, writeEngineSettings,
} from './engineSettings';

const given = process.argv.slice(2);
if (given.includes('--smoke')) {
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
let args = mergeEngineSettings(given.filter(value => value !== '--doctor'), await readEngineSettings(path));
const doctorPorts = engineDoctorPorts(process.env, CODEX_CLI_DEFAULT_EXECUTABLE, AGY_CLI_DEFAULT_EXECUTABLE);
const checks = await engineDoctor(args, doctorPorts);
process.stdout.write(engineDoctorReport(checks));
if (given.includes('--doctor')) process.exit(checks.every(check => check.ok) ? 0 : 1);
if (!checks.every(check => check.ok)) { process.stderr.write('The engine was not started. Fix the problems above, or run the raw worker with: npm run automation:image-worker\n'); process.exit(1); }
const profileAt = args.indexOf('--planner-executable-profile');
if (profileAt >= 0 && args[profileAt + 1] === INSTALLED_PROFILE) {
  const provider = args[args.indexOf('--planner-provider') + 1] ?? '';
  const executableAt = args.indexOf('--planner-executable');
  const executable = executableAt >= 0
    ? args[executableAt + 1]!
    : provider === 'agy-cli'
      ? AGY_CLI_DEFAULT_EXECUTABLE
      : CODEX_CLI_DEFAULT_EXECUTABLE;
  const profile = await installedPlannerProfile(provider, executable);
  args = [...args.slice(0, profileAt + 1), profile, ...args.slice(profileAt + 2)];
  process.stdout.write(`Using the planner build that is installed, not the reviewed pin: ${profile.split(':').slice(0, 2).join(' bytes, sha256 ')}.\n`);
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
