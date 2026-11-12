/**
 * `npm run engine`: the image worker with saved settings and a startup check.
 *
 *   npm run engine                         start with the saved settings
 *   npm run engine -- --save-settings ...  save the flags that follow as the settings, then exit
 *   npm run engine:doctor                  check what a start would need, then exit
 *
 * The raw `automation:image-worker` script is unchanged and reads no settings file.
 */
import { CODEX_CLI_DEFAULT_EXECUTABLE } from './codexCliProcess';
import {
  INSTALLED_PROFILE, engineDoctor, engineDoctorPorts, engineDoctorReport, engineSettingsFromArgs, engineSettingsPath, installedPlannerProfile,
  mergeEngineSettings, readEngineSettings, writeEngineSettings,
} from './engineSettings';

const given = process.argv.slice(2);
const path = engineSettingsPath(process.env);
if (given.includes('--save-settings')) {
  const settings = engineSettingsFromArgs(given);
  await writeEngineSettings(path, settings);
  process.stdout.write(`Saved ${String(Object.keys(settings).length)} settings to ${path}. Start the engine with: npm run engine\n`);
  process.exit(0);
}
let args = mergeEngineSettings(given.filter(value => value !== '--doctor'), await readEngineSettings(path));
const checks = await engineDoctor(args, engineDoctorPorts(process.env, CODEX_CLI_DEFAULT_EXECUTABLE));
process.stdout.write(engineDoctorReport(checks));
if (given.includes('--doctor')) process.exit(checks.every(check => check.ok) ? 0 : 1);
if (!checks.every(check => check.ok)) { process.stderr.write('The engine was not started. Fix the problems above, or run the raw worker with: npm run automation:image-worker\n'); process.exit(1); }
const profileAt = args.indexOf('--planner-executable-profile');
if (profileAt >= 0 && args[profileAt + 1] === INSTALLED_PROFILE) {
  const provider = args[args.indexOf('--planner-provider') + 1] ?? '';
  const executableAt = args.indexOf('--planner-executable');
  const executable = executableAt >= 0 ? args[executableAt + 1]! : CODEX_CLI_DEFAULT_EXECUTABLE;
  const profile = await installedPlannerProfile(provider, executable);
  args = [...args.slice(0, profileAt + 1), profile, ...args.slice(profileAt + 2)];
  process.stdout.write(`Using the planner build that is installed, not the reviewed pin: ${profile.split(':').slice(0, 2).join(' bytes, sha256 ')}.\n`);
}
process.argv = [process.argv[0]!, process.argv[1]!, ...args];
await import('../general-image-worker');
