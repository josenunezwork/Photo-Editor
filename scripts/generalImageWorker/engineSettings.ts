/**
 * Saved settings and a startup check for `npm run engine`.
 *
 * The worker takes its configuration as flags, and a real run needs about ten of them. A settings file holds the
 * same flags so the command is just `npm run engine`; a flag given on the command line still wins. The file holds
 * paths and choices only — never a key: credentials stay in the environment or the session source, as before.
 */
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { access, mkdir, mkdtemp, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';

import { GENERAL_IMAGE_DOCKER_IMAGE } from './dockerRunner';
import { GEMINI_IMAGE_MIN_RESERVATION_MICROS } from './geminiImageService';
import { GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, parseGeneralImagePythonToolQualificationJson, type GeneralImagePythonToolQualification } from './pythonToolContext';

const run = promisify(execFile);

/** Every flag a settings file may carry: the worker's own value flags, by name. */
export const ENGINE_SETTINGS_FLAGS = Object.freeze([
  'docker-socket', 'docker-image', 'qualified-python-tools', 'origin', 'credential-source',
  'planner-provider', 'planner-executable', 'planner-executable-profile', 'routine-model', 'model-concurrency', 'model-repair-calls',
  'image-provider', 'image-cost-micros', 'sam31-python', 'sam31-checkpoint', 'sam31-code-root',
] as const);
export type EngineSettings = Readonly<Partial<Record<(typeof ENGINE_SETTINGS_FLAGS)[number], string>>>;

/** `planner-executable-profile` value that approves whatever build is installed, for this run. */
export const INSTALLED_PROFILE = 'installed';
/** `qualified-python-tools` value that qualifies the named helpers for the `docker-image` the container runtime holds now. */
export const INSTALLED_PYTHON_TOOLS = 'installed';

export function engineSettingsPath(environment: NodeJS.ProcessEnv): string {
  return environment.GIMPSHOP_ENGINE_SETTINGS || join(homedir(), '.config', 'gimpshop', 'engine.json');
}

export function parseEngineSettings(text: string): EngineSettings {
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new Error('The engine settings file is not valid JSON.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('The engine settings file must be one JSON object.');
  const settings: Record<string, string> = {};
  for (const [key, raw] of Object.entries(value)) {
    if (!(ENGINE_SETTINGS_FLAGS as readonly string[]).includes(key)) throw new Error(`The engine settings file has an unknown setting: ${key}.`);
    const entry = typeof raw === 'number' && Number.isSafeInteger(raw) ? String(raw) : raw;
    if (typeof entry !== 'string' || entry.length === 0 || entry.length > 1024 || entry.startsWith('-')) throw new Error(`The engine setting ${key} must be a non-empty value.`);
    settings[key] = entry;
  }
  return Object.freeze(settings) as EngineSettings;
}

/** Adds each saved setting the command line did not give. */
export function mergeEngineSettings(args: readonly string[], settings: EngineSettings): string[] {
  const merged = [...args];
  // The planner the run will use: the command line's, else the saved one. Settings that only a CLI planner takes are
  // left out for an API planner, so overriding the provider for one run does not trip over a saved CLI path.
  const at = args.indexOf('--planner-provider');
  const provider = (at >= 0 ? args[at + 1] : settings['planner-provider']) ?? 'openai';
  const cliPlanner = provider === 'codex-cli' || provider === 'claude-cli';
  for (const flag of ENGINE_SETTINGS_FLAGS) {
    const value = settings[flag];
    if (value === undefined || args.includes('--' + flag)) continue;
    if (!cliPlanner && (flag === 'planner-executable' || flag === 'planner-executable-profile')) continue;
    merged.push('--' + flag, value);
  }
  return merged;
}

/** The settings a command line spells out, for `--save-settings`. */
export function engineSettingsFromArgs(args: readonly string[]): EngineSettings {
  const settings: Record<string, string> = {};
  for (const flag of ENGINE_SETTINGS_FLAGS) {
    const at = args.indexOf('--' + flag), value = at < 0 ? undefined : args[at + 1];
    if (value !== undefined && !value.startsWith('-')) settings[flag] = value;
  }
  return Object.freeze(settings) as EngineSettings;
}

export async function readEngineSettings(path: string): Promise<EngineSettings> {
  let text: string;
  try { text = await readFile(path, 'utf8'); } catch { return Object.freeze({}); }
  return parseEngineSettings(text);
}

export async function writeEngineSettings(path: string, settings: EngineSettings): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(settings, null, 2) + '\n', { mode: 0o600 });
}

function flag(args: readonly string[], name: string): string | null {
  const at = args.indexOf('--' + name), value = at < 0 ? undefined : args[at + 1];
  return value === undefined || value.startsWith('-') ? null : value;
}

async function sha256(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/**
 * The profile of the planner build that is installed right now, in the `--planner-executable-profile` form. The worker
 * still pins that exact build for the run and refuses it if it changes; what this skips is the reviewed-version pin.
 */
export async function installedPlannerProfile(provider: string, executable: string): Promise<string> {
  const target = await realpath(executable);
  const { size } = await stat(target), digest = await sha256(target);
  if (provider !== 'codex-cli') return `${String(size)}:${digest}`;
  const { stdout } = await run(target, ['--version'], { timeout: 15_000 });
  return `${String(size)}:${digest}:${stdout.trim().split('\n')[0] ?? ''}`;
}

export interface EngineCheck { readonly name: string; readonly ok: boolean; readonly detail: string; readonly fix?: string }
export interface EngineDoctorPorts {
  readonly exists: (path: string) => Promise<boolean>;
  /** Resolves with stdout, or rejects when the command fails. */
  readonly command: (file: string, args: readonly string[]) => Promise<string>;
  readonly environment: NodeJS.ProcessEnv;
  readonly defaultCodexExecutable: string;
}

export const engineDoctorPorts = (environment: NodeJS.ProcessEnv, defaultCodexExecutable: string): EngineDoctorPorts => ({
  exists: path => access(path).then(() => true, () => false),
  command: async (file, args) => (await run(file, [...args], { timeout: 20_000 })).stdout,
  environment, defaultCodexExecutable,
});

/** What a run with these flags needs, checked before anything starts, each with the one thing to do about it. */
export async function engineDoctor(args: readonly string[], ports: EngineDoctorPorts): Promise<EngineCheck[]> {
  const checks: EngineCheck[] = [];
  const socket = flag(args, 'docker-socket') ?? '/var/run/docker.sock';
  const runtime = await ports.exists(socket) && await ports.command('docker', ['--host', `unix://${socket}`, 'version', '--format', '{{.Server.Version}}']).then(() => true, () => false);
  checks.push(runtime ? { name: 'Container runtime', ok: true, detail: `Reachable at ${socket}.` }
    : { name: 'Container runtime', ok: false, detail: `Nothing answers at ${socket}.`, fix: 'Start the container runtime (for example: colima start --profile gimpshop-image-agent), or set docker-socket to its socket path.' });
  const image = flag(args, 'docker-image') ?? GENERAL_IMAGE_DOCKER_IMAGE;
  let imageId: string | null = null;
  if (image && runtime) {
    imageId = await ports.command('docker', ['--host', `unix://${socket}`, 'image', 'inspect', '--format', '{{.Id}}', image]).then(out => out.trim(), () => null);
    checks.push(imageId !== null ? { name: 'Sandbox image', ok: true, detail: `${image} is present.` } : { name: 'Sandbox image', ok: false, detail: `${image} is not in the container runtime.`, fix: 'Build or load that image, or set docker-image to an installed sandbox image.' });
  }
  checks.push(await namedHelpersCheck(flag(args, 'qualified-python-tools'), flag(args, 'docker-image'), runtime, imageId, ports));
  const sam = (['sam31-python', 'sam31-checkpoint', 'sam31-code-root'] as const).map(name => [name, flag(args, name)] as const);
  if (sam.every(([, value]) => value === null)) checks.push({ name: 'Object detection', ok: true, detail: 'Not configured: tasks run without detected object regions.' });
  else {
    const missing: string[] = [];
    for (const [name, value] of sam) if (value === null || !isAbsolute(value) || !await ports.exists(value)) missing.push(name);
    checks.push(missing.length === 0 ? { name: 'Object detection', ok: true, detail: 'All three paths exist.' }
      : { name: 'Object detection', ok: false, detail: `Missing or not found: ${missing.join(', ')}.`, fix: 'Set all three of sam31-python, sam31-checkpoint and sam31-code-root to absolute paths that exist, or remove all three.' });
  }
  const provider = flag(args, 'planner-provider') ?? 'openai';
  if (provider === 'codex-cli' || provider === 'claude-cli') {
    const executable = flag(args, 'planner-executable') ?? (provider === 'codex-cli' ? ports.defaultCodexExecutable : null);
    if (executable === null || !await ports.exists(executable)) checks.push({ name: 'Planner', ok: false, detail: executable === null ? 'claude-cli needs planner-executable.' : `${executable} was not found.`, fix: 'Set planner-executable to the absolute path of the installed CLI.' });
    else checks.push({ name: 'Planner', ok: true, detail: `${provider} at ${executable}. Sign-in and usage limits are checked by the first request, which names them if they fail.` });
  } else if (flag(args, 'credential-source') === 'photo-editor-session') {
    checks.push({ name: 'Planner', ok: true, detail: `${provider} with the session credential source.` });
  } else {
    const key = provider === 'gemini' ? ports.environment.GEMINI_API_KEY || ports.environment.GOOGLE_API_KEY : ports.environment.OPENAI_API_KEY;
    checks.push(key ? { name: 'Planner', ok: true, detail: `${provider} with a key in the environment.` }
      : { name: 'Planner', ok: false, detail: `${provider} has no key in the environment.`, fix: 'Start the engine through your key session, set credential-source to photo-editor-session, or choose a CLI planner (planner-provider codex-cli).' });
  }
  checks.push(imageServiceCheck(args, provider, ports));
  return checks;
}

/**
 * Whether a run offers an image service, which provider and its per-request ceiling. The problems are exactly the
 * combinations the launcher refuses (`launcherBackend.ts`); a Gemini service with no key is named but not a problem.
 */
function imageServiceCheck(args: readonly string[], planner: string, ports: EngineDoctorPorts): EngineCheck {
  const name = 'Image service';
  const raw = flag(args, 'image-cost-micros');
  if (raw === null) return { name, ok: true, detail: 'Off: tasks never send the photo to an image service.' };
  const provider = flag(args, 'image-provider') ?? 'openai', ceiling = Number(raw);
  if (provider !== 'openai' && provider !== 'gemini') return { name, ok: false, detail: `${provider} is not an image provider.`, fix: 'Set image-provider to gemini or openai, or remove image-cost-micros.' };
  const minimum = provider === 'gemini' ? GEMINI_IMAGE_MIN_RESERVATION_MICROS : 1;
  if (!Number.isSafeInteger(ceiling) || ceiling < minimum || ceiling > 100_000_000) return { name, ok: false, detail: `image-cost-micros ${raw} is not a per-request ceiling the ${provider} image service accepts.`, fix: `Set image-cost-micros to a whole number of micro-dollars from ${String(minimum)} to 100000000.` };
  if (provider === 'openai' && planner !== 'openai') return { name, ok: false, detail: `The OpenAI image service needs the OpenAI planner; this run uses ${planner}.`, fix: 'Set image-provider to gemini, set planner-provider to openai, or remove image-cost-micros.' };
  const perRequest = `up to ${dollars(ceiling)} per image request`;
  // The launcher starts without a Gemini key and every image request then fails, so this is said but does not stop the engine.
  if (provider === 'gemini' && !ports.environment.GEMINI_API_KEY?.trim() && !ports.environment.GOOGLE_API_KEY?.trim() && flag(args, 'credential-source') !== 'photo-editor-session') {
    return { name, ok: true, detail: `On: gemini, ${perRequest}, but no GEMINI_API_KEY or GOOGLE_API_KEY is in the environment, so every image request will fail. Start the engine through your key session to use it.` };
  }
  return { name, ok: true, detail: `On: ${provider}, ${perRequest}. Configured, not provider-tested. A task uses it only when the person allows it and sets an image limit.` };
}

const dollars = (micros: number): string => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 6 }).format(micros / 1_000_000);

const HOST_HELPERS_NOTE = 'Helpers load from host source: restart and re-qualify the engine after helper edits (no sandbox image rebuild required).';

/** Whether a run offers the named helpers (`recolor_to_target`, `add_contact_shadow`, …) to the planner's programs. */
async function namedHelpersCheck(tools: string | null, image: string | null, runtime: boolean, imageId: string | null, ports: EngineDoctorPorts): Promise<EngineCheck> {
  const name = 'Named helpers';
  if (tools === null) return { name, ok: true, detail: 'Not configured: tasks run with the planner’s own programs.' };
  if (tools !== INSTALLED_PYTHON_TOOLS) return await ports.exists(tools) ? { name, ok: true, detail: `Offered when the sandbox image matches ${tools}. ${HOST_HELPERS_NOTE}` }
    : { name, ok: false, detail: `${tools} was not found.`, fix: `Set qualified-python-tools to ${INSTALLED_PYTHON_TOOLS} (with docker-image), or to the path of a qualification file.` };
  if (image === null) return { name, ok: false, detail: `${INSTALLED_PYTHON_TOOLS} needs docker-image.`, fix: 'Set docker-image to the toolkit image the helpers are installed in, or remove qualified-python-tools.' };
  if (!runtime) return { name, ok: false, detail: 'The container runtime does not answer, so the image cannot be read.', fix: 'Start the container runtime first.' };
  if (imageId === null || !qualificationFor(imageId)) return { name, ok: false, detail: `${image} is not in the container runtime, or has no usable image id.`, fix: 'Build or load that image, or remove qualified-python-tools.' };
  return { name, ok: true, detail: `Offered for ${image} (${imageId}). ${HOST_HELPERS_NOTE}` };
}

const qualificationFor = (imageId: string): GeneralImagePythonToolQualification | null => parseGeneralImagePythonToolQualificationJson(JSON.stringify({ imageId, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION }));

export interface InstalledPythonTools { readonly args: string[]; readonly path: string; readonly imageId: string }
/**
 * Replaces `--qualified-python-tools installed` with the path of an owner-only qualification file for the image the
 * container runtime holds now, as the live-task tool does; any other value passes through unchanged. Returns null when
 * nothing was replaced. The worker still refuses the helpers unless its sandbox image resolves to that same id.
 */
export async function installedPythonTools(args: readonly string[], ports: Pick<EngineDoctorPorts, 'command'> & { readonly temporaryDirectory: string }): Promise<InstalledPythonTools | null> {
  const at = args.indexOf('--qualified-python-tools');
  if (at < 0 || args[at + 1] !== INSTALLED_PYTHON_TOOLS) return null;
  const image = flag(args, 'docker-image');
  if (image === null) throw new Error(`qualified-python-tools ${INSTALLED_PYTHON_TOOLS} needs docker-image.`);
  const socket = flag(args, 'docker-socket') ?? '/var/run/docker.sock';
  const imageId = (await ports.command('docker', ['--host', `unix://${socket}`, 'image', 'inspect', '--format', '{{.Id}}', image])).trim();
  const qualification = qualificationFor(imageId);
  if (!qualification) throw new Error(`The container runtime gave no usable image id for ${image}.`);
  const path = join(await mkdtemp(join(ports.temporaryDirectory, 'gimpshop-engine-')), 'python-tools.json');
  await writeFile(path, JSON.stringify(qualification) + '\n', { mode: 0o600, flag: 'wx' });
  return { args: [...args.slice(0, at + 1), path, ...args.slice(at + 2)], path, imageId };
}

export function engineDoctorReport(checks: readonly EngineCheck[]): string {
  return checks.map(check => `${check.ok ? 'ok     ' : 'PROBLEM'}  ${check.name}: ${check.detail}${check.fix ? `\n         Fix: ${check.fix}` : ''}`).join('\n') + '\n';
}
