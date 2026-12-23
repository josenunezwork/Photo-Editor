/**
 * Saved settings and a startup check for `npm run engine`.
 *
 * The worker takes its configuration as flags, and a real run needs about ten of them. A settings file holds the
 * same flags so the command is just `npm run engine`; a flag given on the command line still wins. The file holds
 * paths and choices only — never a key: credentials come from the photo-editor session when it is installed, else
 * from the environment (credential-source chooses either explicitly).
 */
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { access, mkdir, mkdtemp, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';

import { isGeneralImageEngineCarry, type GeneralImageEnginePinSide, type GeneralImageEngineRestart } from '@/lib/automation/generalImage/engineProblem';
import { AGY_CLI_DEFAULT_EXECUTABLE, AGY_CLI_EFFORTS } from './agyCliProcess';
import { AGY_CLI_CRITIC_PROVIDER_EXPERT_EFFORT, resolveAgyCliRoutes } from './agyCliProvider';
import { CLAUDE_CLI_EFFORTS } from './claudeCliProcess';
import { resolveClaudeCliRoutes } from './claudeCliProvider';
import { CODEX_CLI_DEFAULT_EXECUTABLE, CODEX_CLI_EFFORTS, CODEX_CLI_FAST_SERVICE_TIER } from './codexCliProcess';
import { resolveCodexCliRoutes } from './codexCliProvider';
import { GENERAL_IMAGE_DOCKER_IMAGE } from './dockerRunner';
import { chooseToolkitImage, FILL_MODEL_DOWNLOAD, imageHoldsHelpers, localToolkitImages } from './toolkitImageChoice';
import { parseToolkitInspect, TOOLKIT_INSPECT_FORMAT } from './toolkitInspect';
import { GEMINI_IMAGE_MIN_RESERVATION_MICROS, GEMINI_REGIONAL_MIN_SERVICE_CEILING_MICROS } from './geminiImageService';
import {
  FOLLOWS_INSTALL_PREFIX,
  GENERAL_IMAGE_DEFAULT_MODEL_SERVICE_TIER,
  GENERAL_IMAGE_DEFAULT_PLANNER_PROVIDER,
  GENERAL_IMAGE_MAX_PLANNER_TURN_TIMEOUT_SEC,
  GENERAL_IMAGE_MIN_PLANNER_TURN_TIMEOUT_SEC,
  GENERAL_IMAGE_MODEL_SERVICE_TIERS,
  GENERAL_IMAGE_PLANNER_PROVIDERS,
  generalImageLauncherBackendConfiguration,
  generalImagePlannerUsesCli,
  parseImageProviderOrder,
  type GeneralImageLauncherBackendConfiguration,
  type GeneralImageModelServiceTier,
  type GeneralImagePlannerProvider,
} from './launcherBackend';
import { generalImageLauncherCredentials, launcherCredentialErrors, photoEditorSessionInstalled, resolveGeneralImageLauncherCredentialSource, type GeneralImageCredentialSource } from './launcherCredentials';
import { GENERAL_IMAGE_INPAINT_HELPER_REVISION, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, parseGeneralImagePythonToolQualificationJson, type GeneralImagePythonToolQualification } from './pythonToolContext';

const run = promisify(execFile);

/** Every flag a settings file may carry: the worker's own value flags, by name. */
export const ENGINE_SETTINGS_FLAGS = Object.freeze([
  'docker-socket', 'docker-image', 'qualified-python-tools', 'origin', 'credential-source',
  'planner-provider', 'planner-executable', 'planner-executable-profile', 'planner-model', 'routine-model',
  'critic-provider', 'critic-executable', 'critic-executable-profile', 'critic-model',
  'routine-reasoning-effort', 'repair-reasoning-effort', 'critic-reasoning-effort', 'expert-critic-reasoning-effort',
  'planner-turn-timeout-sec', 'model-service-tier', 'model-concurrency', 'model-repair-calls',
  'image-provider', 'image-providers', 'image-cost-micros', 'image-best-of', 'sam31-python', 'sam31-checkpoint', 'sam31-code-root', 'sam31-coreml',
  'lama-python', 'lama-weights', 'lama-runner',
  // Engine-only: never reaches the worker (prepareEngineLaunch strips it). `required` (default) or `optional`.
  'sandbox',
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
    if (key === 'sandbox') sandboxMode(['--sandbox', entry]);
    settings[key] = entry;
  }
  return Object.freeze(settings) as EngineSettings;
}

/** Adds each saved setting the command line did not give. */
export function mergeEngineSettings(args: readonly string[], settings: EngineSettings): string[] {
  const merged = [...args];
  // The planner and optional critic the run will use: the command line's, else the saved ones. CLI-only settings are
  // left out for an API provider, and provider-specific executable/model overrides are not inherited across providers.
  const at = args.indexOf('--planner-provider');
  const savedProvider = settings['planner-provider'];
  const provider = (at >= 0 ? args[at + 1] : savedProvider) ?? GENERAL_IMAGE_DEFAULT_PLANNER_PROVIDER;
  const providerOverridden = at >= 0 && savedProvider !== undefined && provider !== savedProvider;
  const criticAt = args.indexOf('--critic-provider');
  const savedCriticProvider = settings['critic-provider'];
  const explicitCriticProvider = criticAt >= 0 ? args[criticAt + 1] : savedCriticProvider;
  const effectiveCriticProvider = explicitCriticProvider ?? provider;
  const criticProviderOverridden = criticAt >= 0 && explicitCriticProvider !== (savedCriticProvider ?? savedProvider);
  const cliPlanner = provider === 'codex-cli' || provider === 'claude-cli' || provider === 'agy-cli';
  const cliCritic = effectiveCriticProvider === 'codex-cli' || effectiveCriticProvider === 'claude-cli' || effectiveCriticProvider === 'agy-cli';
  const cliSpecifiedModel = args.includes('--planner-model') || args.includes('--routine-model');
  const imageProviderOverride = flag(args, 'image-provider') ?? flag(args, 'image-providers')?.split(',')[0]?.trim();
  for (const flag of ENGINE_SETTINGS_FLAGS) {
    const value = settings[flag];
    if (value === undefined || args.includes('--' + flag)) continue;
    if ((flag === 'image-provider' && args.includes('--image-providers')) || (flag === 'image-providers' && args.includes('--image-provider'))) continue;
    if (imageProviderOverride === 'none' && (flag === 'image-cost-micros' || flag === 'image-best-of' || flag === 'image-providers')) continue;
    if (imageProviderOverride === 'openai' && flag === 'image-best-of') continue;
    if (!cliPlanner && (flag === 'planner-executable' || flag === 'planner-executable-profile')) continue;
    if (!cliCritic && (flag === 'critic-executable' || flag === 'critic-executable-profile')) continue;
    if (!cliPlanner && !cliCritic && flag === 'planner-turn-timeout-sec') continue;
    if (cliSpecifiedModel && (flag === 'planner-model' || flag === 'routine-model')) continue;
    if (providerOverridden && (
      flag === 'planner-executable'
      || flag === 'planner-model'
      || flag === 'routine-model'
      || flag === 'routine-reasoning-effort'
      || flag === 'repair-reasoning-effort'
      || (explicitCriticProvider === undefined && (flag === 'critic-reasoning-effort' || flag === 'expert-critic-reasoning-effort'))
    )) continue;
    if (criticProviderOverridden && (
      flag === 'critic-executable'
      || flag === 'critic-model'
      || flag === 'critic-reasoning-effort'
      || flag === 'expert-critic-reasoning-effort'
    )) continue;
    merged.push('--' + flag, value);
  }
  return merged;
}

/** Supplies normal-engine defaults after saved and command-line choices have been merged. */
export function defaultEngineImageService(args: readonly string[], available: Readonly<{ hasGeminiKey: boolean; hasOpenAIKey: boolean }>): string[] {
  const result = [...args];
  const configuredProvider = flag(args, 'image-provider');
  if (configuredProvider === 'none') return result;
  const automatic = !args.includes('--image-provider') && !args.includes('--image-providers');
  if (automatic) {
    if (available.hasGeminiKey && available.hasOpenAIKey) result.push('--image-providers', 'gemini,openai');
    else if (available.hasGeminiKey || available.hasOpenAIKey) result.push('--image-provider', available.hasGeminiKey ? 'gemini' : 'openai');
    else return [...result, '--image-provider', 'none'];
  }
  if (!args.includes('--image-cost-micros')) {
    // Read the route from `result`, so the provider chosen automatically above counts. Gemini refuses a whole-photo or
    // reference call below GEMINI_IMAGE_MIN_RESERVATION_MICROS, which covers the default model's price bound.
    const route = flag(result, 'image-provider') ?? flag(result, 'image-providers');
    const includesGemini = route?.split(',').some(value => value.trim() === 'gemini');
    result.push('--image-cost-micros', includesGemini ? String(GEMINI_IMAGE_MIN_RESERVATION_MICROS) : '500000');
  }
  return result;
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

/** `optional` lets the engine start with no container runtime; any value but `required` or `optional` refuses. */
export function sandboxMode(args: readonly string[]): 'required' | 'optional' {
  const at = args.indexOf('--sandbox');
  if (at < 0) return 'required';
  const value = args[at + 1];
  if (value !== 'required' && value !== 'optional') throw new Error('The engine setting sandbox must be required or optional.');
  return value;
}

/** Whether the container runtime at the configured socket answers. */
async function runtimeAnswers(args: readonly string[], ports: Pick<EngineDoctorPorts, 'exists' | 'command'>): Promise<boolean> {
  const socket = flag(args, 'docker-socket') ?? '/var/run/docker.sock';
  return await ports.exists(socket) && await ports.command('docker', ['--host', `unix://${socket}`, 'version', '--format', '{{.Server.Version}}']).then(() => true, () => false);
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
export async function installedPlannerProfile(provider: string, executable: string, env?: NodeJS.ProcessEnv): Promise<string> {
  const target = await realpath(executable);
  const { size } = await stat(target), digest = await sha256(target);
  if (provider !== 'codex-cli' && provider !== 'agy-cli') return `${String(size)}:${digest}`;
  const { stdout } = await run(target, ['--version'], { timeout: 15_000, env });
  return `${String(size)}:${digest}:${stdout.trim().split('\n')[0] ?? ''}`;
}

/** `args` with every `installed` profile replaced by the build found now, marked as read at this start, and a line to print for each. */
export async function resolveInstalledProfiles(args: readonly string[]): Promise<Readonly<{ args: string[]; notes: readonly string[] }>> {
  let resolved = [...args];
  const notes: string[] = [];
  const accept = async (side: GeneralImageEnginePinSide, provider: string) => {
    const executable = flag(resolved, `${side}-executable`) ?? (provider === 'agy-cli' ? AGY_CLI_DEFAULT_EXECUTABLE : CODEX_CLI_DEFAULT_EXECUTABLE);
    const profile = await installedPlannerProfile(provider, executable), at = resolved.indexOf(`--${side}-executable-profile`);
    resolved = at < 0
      ? [...resolved, `--${side}-executable-profile`, FOLLOWS_INSTALL_PREFIX + profile]
      : [...resolved.slice(0, at + 1), FOLLOWS_INSTALL_PREFIX + profile, ...resolved.slice(at + 2)];
    notes.push(`Using the ${side} build that is installed, not the reviewed pin: ${profile.split(':').slice(0, 2).join(' bytes, sha256 ')}.`);
  };
  const planner = flag(args, 'planner-provider') ?? GENERAL_IMAGE_DEFAULT_PLANNER_PROVIDER, plannerInstalled = flag(args, 'planner-executable-profile') === INSTALLED_PROFILE;
  if (plannerInstalled) await accept('planner', planner);
  const critic = flag(args, 'critic-provider'), criticProfile = flag(args, 'critic-executable-profile');
  if (critic === null || critic === planner) {
    // One tool does both jobs, from the planner's path and on its version: there is no second tool to look for.
    const at = criticProfile === INSTALLED_PROFILE ? resolved.indexOf('--critic-executable-profile') : -1;
    if (at >= 0) resolved.splice(at, 2);
  } else if (isCliProvider(critic) && (criticProfile === INSTALLED_PROFILE || (criticProfile === null && plannerInstalled))) await accept('critic', critic);
  return { args: resolved, notes };
}

const isCliProvider = (provider: string): boolean => provider === 'codex-cli' || provider === 'agy-cli' || provider === 'claude-cli';
const MODEL_SIDE_FLAG = /^--(?:(?:planner|critic)-(?:provider|executable|executable-profile|model)|routine-model)$/;

/** The flags that choose the planning and reviewing models, as `--flag value` entries. */
function modelSideFlags(args: readonly string[], without?: string): string[] {
  return args.flatMap((entry, at) => MODEL_SIDE_FLAG.test(entry) && entry !== without ? [`${entry} ${args[at + 1] ?? ''}`] : []).sort();
}

/**
 * What was typed for this start and is not in the saved settings, except the page's address (a command names its own).
 * `carry` goes into the copied command. A time limit, effort or `installed` version belongs to the planner and reviewer it
 * was typed for, so it is repeated only when the saved settings start those; "no image service" always is. `omits` is only
 * named: an image service or limit is a spending permission the person did not save, and paths stay on this computer.
 */
function unsavedSettings(running: readonly string[], saved: EngineSettings): GeneralImageEngineRestart {
  const alone = mergeEngineSettings([], saved), carry: string[] = [], omits = new Set<'image' | 'other'>();
  const models = (args: readonly string[]) => modelSideFlags(args).filter(entry => !entry.includes('-executable-profile ')).join('\n');
  const sameModels = models(running) === models(alone);
  running.forEach((entry, at) => {
    if (!entry.startsWith('--') || entry === '--origin' || entry === '--port') return;
    const name = entry.slice(2), value = flag(running, name);
    if (running.indexOf(entry) !== at || (alone.includes(entry) && flag(alone, name) === value)) return;
    if (isGeneralImageEngineCarry(`${name}:${String(value)}`) && (sameModels || name === 'image-provider')) carry.push(`${name}:${String(value)}`);
    else omits.add(/(?:^|-)image-/.test(name) ? 'image' : 'other');
  });
  return { ...(carry.length ? { carry: carry.join(',') } : {}), ...(omits.size ? { omits: [...omits].sort().join(',') as GeneralImageEngineRestart['omits'] } : {}) };
}

/**
 * The sides on which `npm run engine -- --<side>-executable-profile installed` starts the same planner and reviewer with
 * only that side's fixed pin dropped. A side is left out when the running engine was given model choices the saved settings do not
 * hold, when the engine would not start that way, or when the other side's pin would change with it.
 */
export function acceptInstalledSides(running: readonly string[], saved: EngineSettings): GeneralImageEnginePinSide[] {
  return (['planner', 'critic'] as const).filter(side => {
    const pin = `--${side}-executable-profile`;
    const alone = modelSideFlags(mergeEngineSettings([], saved), pin);
    if (alone.join('\n') !== modelSideFlags(running, pin).join('\n')) return false;
    const restarted = mergeEngineSettings([pin, INSTALLED_PROFILE], saved);
    const planner = flag(restarted, 'planner-provider') ?? GENERAL_IMAGE_DEFAULT_PLANNER_PROVIDER, critic = flag(restarted, 'critic-provider') ?? planner;
    if (!isCliProvider(side === 'planner' ? planner : critic)) return false;
    // One provider on both sides runs on the planner's pin; a critic without its own pin follows an installed planner.
    if (side === 'critic' ? critic === planner : critic !== planner && isCliProvider(critic) && flag(restarted, 'critic-executable-profile') === null) return false;
    const sample = (provider: string) => `1:${'0'.repeat(64)}${provider === 'claude-cli' ? '' : ':0'}`;
    const parsed = restarted.flatMap((entry, at) => MODEL_SIDE_FLAG.test(entry) ? [entry, (restarted[at + 1] === INSTALLED_PROFILE ? sample(entry.startsWith('--planner') ? planner : critic) : restarted[at + 1]) ?? ''] : []);
    try { generalImageLauncherBackendConfiguration(parsed); } catch { return false; }
    return true;
  });
}

/** The worker flags that say what a copied start or restart command does: which refused version it surely clears, and what becomes of typed settings. */
export function restartFlags(running: readonly string[], saved: EngineSettings): string[] {
  const sides = acceptInstalledSides(running, saved), { carry, omits } = unsavedSettings(running, saved);
  return [...(sides.length ? ['--accept-installed', sides.join(',')] : []),
    '--restart-settings', [carry && `carry=${carry}`, omits && `omits=${omits}`].filter(Boolean).join(';') || 'none'];
}

export interface EngineCheck { readonly name: string; readonly ok: boolean; readonly detail: string; readonly fix?: string; readonly missingImageCredentials?: true }
export interface EngineDoctorPorts {
  readonly exists: (path: string) => Promise<boolean>;
  /** Resolves with stdout, or rejects when the command fails. */
  readonly command: (file: string, args: readonly string[]) => Promise<string>;
  readonly environment: NodeJS.ProcessEnv;
  readonly defaultCodexExecutable: string;
  readonly defaultAgyExecutable?: string;
  /** Optional session client loader forwarded to `generalImageLauncherCredentials`; omitted in production runs. */
  readonly loadSessionClient?: () => Promise<unknown>;
  /**
   * Whether the photo-editor session is installed, which makes it the default credential source when no
   * credential-source is given. `engineDoctorPorts` supplies the real check; omitted, the default is the environment.
   */
  readonly sessionInstalled?: () => Promise<boolean>;
  /** Optional recorded actual charges (in micro-dollars) from the engine's own receipts, per provider; omitted when none exist. */
  readonly recordedImageChargesMicros?: Readonly<Partial<Record<'openai' | 'gemini', readonly number[]>>>;
}

export const engineDoctorPorts = (
  environment: NodeJS.ProcessEnv,
  defaultCodexExecutable: string,
  defaultAgyExecutable: string = AGY_CLI_DEFAULT_EXECUTABLE,
): EngineDoctorPorts => ({
  exists: path => access(path).then(() => true, () => false),
  command: async (file, args) => (await run(file, [...args], { timeout: 20_000 })).stdout,
  environment, defaultCodexExecutable, defaultAgyExecutable,
  sessionInstalled: () => photoEditorSessionInstalled(),
});

const UNAVAILABLE_DETAIL = new RegExp(`^${launcherCredentialErrors.unavailable.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?: \\(failed check: (?:install-metadata|client-import|cache-lookup|response-shape)\\))?$`);

interface CredentialFailure { readonly detail: string; readonly fix: string }

/** The command that starts the engine with this project's keys: `npm run engine` wraps itself in the photo-editor
 * profile whenever the local key session is installed (scripts/engine-launch.mjs), never the shared one. */
const PHOTO_EDITOR_KEYS_COMMAND = 'npm run engine';
const ENVIRONMENT_FROM_PHOTO_EDITOR_KEYS = `start the engine with the photo-editor keys in its environment: ${PHOTO_EDITOR_KEYS_COMMAND} -- --credential-source environment`;
const REFRESH_SESSION_FIX = `Unlock or refresh the local login-session cache for the photo-editor profile, or ${ENVIRONMENT_FROM_PHOTO_EDITOR_KEYS}.`;

/** Maps launcher credential errors strictly from the closed sanitized set so no arbitrary error text can leak keys. */
function credentialFailure(error: unknown): CredentialFailure {
  const message = error instanceof Error ? error.message : '';
  if (message === launcherCredentialErrors.source) {
    return { detail: message, fix: 'Set credential-source to environment or photo-editor-session.' };
  }
  if (message === launcherCredentialErrors.diagnostics) {
    return { detail: message, fix: 'Unset NODE_DEBUG, NODE_DEBUG_NATIVE, and NODE_OPTIONS, or use credential-source environment.' };
  }
  if (message === launcherCredentialErrors.protocol) {
    return { detail: message, fix: `Install or update the ready-only-v1 session cache client for the photo-editor profile, or ${ENVIRONMENT_FROM_PHOTO_EDITOR_KEYS}.` };
  }
  const detail = UNAVAILABLE_DETAIL.test(message) ? message : launcherCredentialErrors.unavailable;
  return { detail, fix: REFRESH_SESSION_FIX };
}

type ImageServiceConfig =
  | { readonly kind: 'off' }
  | { readonly kind: 'invalid'; readonly check: EngineCheck }
  | { readonly kind: 'on'; readonly provider: 'openai' | 'gemini'; readonly providers?: readonly ('openai' | 'gemini')[]; readonly ceiling: number; readonly bestOf?: number };

function parseImageServiceConfig(args: readonly string[], planner: string): ImageServiceConfig {
  const name = 'Image service';
  const singleProvider = flag(args, 'image-provider');
  const rawProviders = flag(args, 'image-providers');
  let providers: ReturnType<typeof parseImageProviderOrder> | undefined;
  if (args.includes('--image-providers')) {
    try {
      if (rawProviders === null || args.includes('--image-provider')) throw new Error();
      providers = parseImageProviderOrder(rawProviders);
    } catch {
      return { kind: 'invalid', check: { name, ok: false, detail: 'Invalid image provider order.', fix: 'Use image-provider or image-providers. For image-providers, list gemini and openai in order without duplicates.' } };
    }
  }
  const rawBestOf = flag(args, 'image-best-of');
  const bestOf = rawBestOf === null ? null : Number(rawBestOf);
  if (bestOf !== null && (!Number.isSafeInteger(bestOf) || bestOf < 1 || bestOf > 3)) {
    return { kind: 'invalid', check: { name, ok: false, detail: `image-best-of ${rawBestOf} is not valid.`, fix: 'Set image-best-of to 1, 2, or 3, or remove image-best-of.' } };
  }
  const raw = flag(args, 'image-cost-micros');
  if (singleProvider === 'none') {
    if (raw !== null) {
      return { kind: 'invalid', check: { name, ok: false, detail: 'image-cost-micros cannot be combined with image-provider none.', fix: 'Remove image-cost-micros when disabling the image service.' } };
    }
    if (bestOf !== null && bestOf >= 2) {
      return { kind: 'invalid', check: { name, ok: false, detail: 'image-best-of requires the Gemini image service with image-cost-micros.', fix: 'Set image-provider to gemini and image-cost-micros to at least 1500000, or remove image-best-of.' } };
    }
    return { kind: 'off' };
  }
  if (raw === null) {
    if (bestOf !== null && bestOf >= 2) {
      return { kind: 'invalid', check: { name, ok: false, detail: 'image-best-of requires the Gemini image service with image-cost-micros.', fix: 'Set image-provider to gemini and image-cost-micros to at least 1500000, or remove image-best-of.' } };
    }
    return { kind: 'off' };
  }
  const provider = providers?.[0] ?? singleProvider ?? 'openai', ceiling = Number(raw);
  if (provider !== 'openai' && provider !== 'gemini') {
    return { kind: 'invalid', check: { name, ok: false, detail: `${provider} is not an image provider.`, fix: 'Set image-provider to gemini or openai, or remove image-cost-micros.' } };
  }
  const minimum = (providers ?? [provider]).includes('gemini')
    ? flag(args, 'image-original-reference') === 'enabled' ? GEMINI_IMAGE_MIN_RESERVATION_MICROS : GEMINI_REGIONAL_MIN_SERVICE_CEILING_MICROS
    : 1;
  if (!Number.isSafeInteger(ceiling) || ceiling < minimum || ceiling > 100_000_000) {
    return { kind: 'invalid', check: { name, ok: false, detail: `image-cost-micros ${raw} is not a per-request ceiling the ${provider} image service accepts.`, fix: `Set image-cost-micros to a whole number of micro-dollars from ${String(minimum)} to 100000000.` } };
  }
  if (planner !== 'openai' && singleProvider === null && providers === undefined) {
    return { kind: 'invalid', check: { name, ok: false, detail: 'Select an image provider explicitly when enabling image edits with this planner.', fix: 'Set image-provider to openai or gemini, or remove image-cost-micros.' } };
  }
  if (bestOf !== null && bestOf >= 2 && provider !== 'gemini') {
    return { kind: 'invalid', check: { name, ok: false, detail: 'image-best-of requires the Gemini image service.', fix: 'Set image-provider to gemini, or remove image-best-of.' } };
  }
  return { kind: 'on', provider, ceiling, ...(providers ? { providers } : {}), ...(bestOf !== null && bestOf >= 2 ? { bestOf } : {}) };
}

interface ResolvedDoctorCredentials {
  readonly source: GeneralImageCredentialSource | null;
  readonly hasOpenAIKey: boolean;
  readonly hasGeminiKey: boolean;
  readonly failure: CredentialFailure | null;
}

/** Runs the launcher's own credential resolution and retains only boolean presence so secrets never leave this scope. */
async function resolveDoctorCredentials(
  args: readonly string[],
  planner: GeneralImagePlannerProvider | null,
  critic: GeneralImagePlannerProvider | null,
  imageConfig: ImageServiceConfig,
  ports: EngineDoctorPorts,
): Promise<ResolvedDoctorCredentials> {
  let source: GeneralImageCredentialSource;
  try {
    source = await resolveGeneralImageLauncherCredentialSource(args, ports.environment, ports.sessionInstalled ?? (() => Promise.resolve(false)));
  } catch (error) {
    return { source: null, hasOpenAIKey: false, hasGeminiKey: false, failure: credentialFailure(error) };
  }
  const configuration: GeneralImageLauncherBackendConfiguration = {
    plannerProvider: planner ?? GENERAL_IMAGE_DEFAULT_PLANNER_PROVIDER,
    ...(critic !== null && critic !== (planner ?? GENERAL_IMAGE_DEFAULT_PLANNER_PROVIDER) ? { criticProvider: critic } : {}),
    imageProvider: imageConfig.kind === 'on' ? imageConfig.provider : 'openai',
    ...(imageConfig.kind === 'on' && imageConfig.providers ? { imageProviders: imageConfig.providers } : {}),
    imageCost: imageConfig.kind === 'on' ? imageConfig.ceiling : null,
    maxRepairCallsPerTask: 24,
    maxConcurrentModelCalls: 4,
  };
  try {
    const resolved = await generalImageLauncherCredentials(source, configuration, ports.environment, ports.loadSessionClient);
    return {
      source,
      hasOpenAIKey: Boolean(resolved.OPENAI_API_KEY?.trim()),
      hasGeminiKey: Boolean(resolved.GEMINI_API_KEY?.trim() || resolved.GOOGLE_API_KEY?.trim()),
      failure: null,
    };
  } catch (error) {
    return { source, hasOpenAIKey: false, hasGeminiKey: false, failure: credentialFailure(error) };
  }
}

async function checkModelProvider(options: Readonly<{
  readonly checkName: 'Planner' | 'Critic';
  readonly provider: GeneralImagePlannerProvider;
  readonly routes: readonly ('routine' | 'repair' | 'critic' | 'expert-critic')[];
  readonly args: readonly string[];
  readonly executableFlag: 'planner-executable' | 'critic-executable';
  readonly modelForRoute: (route: 'routine' | 'repair' | 'critic' | 'expert-critic') => string | undefined;
  readonly serviceTier: GeneralImageModelServiceTier;
  readonly turnTimeoutNote: string;
  readonly credentials: ResolvedDoctorCredentials;
  readonly ports: EngineDoctorPorts;
}>): Promise<{ readonly check: EngineCheck; readonly credentialFailureReported: boolean }> {
  const { checkName, provider, routes, args, executableFlag, modelForRoute, serviceTier, turnTimeoutNote, credentials, ports } = options;
  const serviceTierNote = provider === 'codex-cli'
    ? ` Service tier: ${serviceTier}${serviceTier === 'fast' ? ` (codex ${CODEX_CLI_FAST_SERVICE_TIER})` : ''}.`
    : provider === 'agy-cli' || provider === 'claude-cli'
      ? ` Service tier: standard (not configurable for ${provider}).`
      : ` Service tier: ${serviceTier}.`;
  if (generalImagePlannerUsesCli(provider)) {
    const executable = flag(args, executableFlag) ?? (
      provider === 'codex-cli'
        ? ports.defaultCodexExecutable
        : provider === 'agy-cli'
          ? (ports.defaultAgyExecutable ?? AGY_CLI_DEFAULT_EXECUTABLE)
          : null
    );
    if (executable === null || !await ports.exists(executable)) {
      return {
        check: {
          name: checkName,
          ok: false,
          detail: executable === null ? `claude-cli needs ${executableFlag}.` : `${executable} was not found.`,
          fix: `Set ${executableFlag} to the absolute path of the installed CLI.`,
        },
        credentialFailureReported: false,
      };
    }
    const allowedEfforts: readonly string[] = provider === 'claude-cli'
      ? CLAUDE_CLI_EFFORTS
      : provider === 'codex-cli'
        ? CODEX_CLI_EFFORTS
        : AGY_CLI_EFFORTS;
    const routeEfforts: Partial<Record<'routine' | 'repair' | 'critic' | 'expert-critic', string>> = {};
    for (const route of routes) {
      const value = flag(args, `${route}-reasoning-effort`);
      if (value === null) continue;
      if (!allowedEfforts.includes(value)) {
        return {
          check: {
            name: checkName,
            ok: false,
            detail: `Invalid --${route}-reasoning-effort value (${value}) for ${provider}.`,
            fix: `Set ${route}-reasoning-effort to one of: ${allowedEfforts.join(', ')}.`,
          },
          credentialFailureReported: false,
        };
      }
      routeEfforts[route] = value;
    }
    const routeOverrideEntries = routes.flatMap(route => {
      const entry: { model?: string; effort?: string } = {};
      const routeModel = modelForRoute(route);
      if (routeModel !== undefined) entry.model = routeModel;
      const capAgyExpertCritic = provider === 'agy-cli' && route === 'expert-critic' && flag(args, 'critic-provider') === 'agy-cli';
      if (capAgyExpertCritic) entry.effort = AGY_CLI_CRITIC_PROVIDER_EXPERT_EFFORT;
      else if (routeEfforts[route] !== undefined) entry.effort = routeEfforts[route];
      return Object.keys(entry).length > 0 ? [[route, entry]] : [];
    });
    const routeOverride = routeOverrideEntries.length === 0 ? undefined : Object.fromEntries(routeOverrideEntries);
    try {
      const resolved = provider === 'claude-cli'
        ? resolveClaudeCliRoutes(routeOverride as Parameters<typeof resolveClaudeCliRoutes>[0])
        : provider === 'codex-cli'
          ? resolveCodexCliRoutes(routeOverride as Parameters<typeof resolveCodexCliRoutes>[0])
          : resolveAgyCliRoutes(routeOverride as Parameters<typeof resolveAgyCliRoutes>[0]);
      const uniqueModels = new Set(routes.map(route => resolved[route].model));
      const modelNote = uniqueModels.size === 1
        ? ` Model: ${resolved[routes[0]!].model} (${routes.map(route => `${route}/${resolved[route].effort}`).join(', ')}).`
        : ` Models: ${routes.map(route => `${route}=${resolved[route].model}/${resolved[route].effort}`).join(', ')}.`;
      return {
        check: {
          name: checkName,
          ok: true,
          detail: `${provider} at ${executable}.${modelNote}${serviceTierNote}${turnTimeoutNote} Sign-in and usage limits are checked by the first request, which names them if they fail.`,
        },
        credentialFailureReported: false,
      };
    } catch {
      const firstModel = routes.map(modelForRoute).find(value => value !== undefined) ?? '';
      const modelFlag = checkName === 'Critic' ? '--critic-model' : '--planner-model';
      return {
        check: {
          name: checkName,
          ok: false,
          detail: `Invalid model (${firstModel}) for ${provider}.`,
          fix: `Choose a valid model slug for ${provider} with ${modelFlag}.`,
        },
        credentialFailureReported: false,
      };
    }
  }
  if (credentials.failure !== null) {
    return {
      check: { name: checkName, ok: false, detail: credentials.failure.detail, fix: credentials.failure.fix },
      credentialFailureReported: true,
    };
  }
  const hasKey = provider === 'gemini' ? credentials.hasGeminiKey : credentials.hasOpenAIKey;
  if (credentials.source === 'photo-editor-session') {
    return {
      check: hasKey
        ? { name: checkName, ok: true, detail: `${provider} with the session credential source.${serviceTierNote}` }
        : { name: checkName, ok: false, detail: launcherCredentialErrors.unavailable, fix: REFRESH_SESSION_FIX },
      credentialFailureReported: false,
    };
  }
  const providerFlag = checkName === 'Critic' ? 'critic-provider' : 'planner-provider';
  return {
    check: hasKey
      ? { name: checkName, ok: true, detail: `${provider} with a key in the environment.${serviceTierNote}` }
      : { name: checkName, ok: false, detail: `${provider} has no key in the environment.`, fix: `Start the engine with the photo-editor keys (${PHOTO_EDITOR_KEYS_COMMAND}), set credential-source to photo-editor-session, or choose a CLI provider (${providerFlag} codex-cli).` },
    credentialFailureReported: false,
  };
}

/** What a run with these flags needs, checked before anything starts, each with the one thing to do about it. */
export async function engineDoctor(args: readonly string[], ports: EngineDoctorPorts): Promise<EngineCheck[]> {
  const checks: EngineCheck[] = [];
  const socket = flag(args, 'docker-socket') ?? '/var/run/docker.sock';
  const optional = sandboxMode(args) === 'optional';
  const runtime = await runtimeAnswers(args, ports);
  checks.push(runtime ? { name: 'Container runtime', ok: true, detail: `Reachable at ${socket}.` }
    : optional ? { name: 'Container runtime', ok: true, detail: 'Not running: the engine starts without its sandbox; programs it writes are refused until the sandbox runs.' }
    : { name: 'Container runtime', ok: false, detail: `Nothing answers at ${socket}.`, fix: 'Start the container runtime (for example: colima start --profile gimpshop-image-agent), or set docker-socket to its socket path.' });
  const namedImage = flag(args, 'docker-image');
  const image = namedImage ?? GENERAL_IMAGE_DOCKER_IMAGE;
  let imageId: string | null = null;
  if (image && runtime) {
    imageId = await ports.command('docker', ['--host', `unix://${socket}`, 'image', 'inspect', '--format', '{{.Id}}', image]).then(out => out.trim(), () => null);
    checks.push(imageId !== null ? { name: 'Sandbox image', ok: true, detail: `${image} is present.` }
      : optional && namedImage === null ? { name: 'Sandbox image', ok: true, detail: `${image} is not in the container runtime: the engine starts without its sandbox; programs it writes are refused until one is built. To build it with the local fill model, run: npm run engine:setup-fill (it downloads ${FILL_MODEL_DOWNLOAD.size}).` }
      : { name: 'Sandbox image', ok: false, detail: `${image} is not in the container runtime.`, fix: 'Build or load that image, or set docker-image to an installed sandbox image.' });
  }
  else if (image && optional) checks.push({ name: 'Sandbox image', ok: true, detail: 'Not checked: no container runtime.' });
  checks.push(await namedHelpersCheck(flag(args, 'qualified-python-tools'), namedImage, runtime, imageId, ports, optional));
  const sam = (['sam31-python', 'sam31-checkpoint', 'sam31-code-root'] as const).map(name => [name, flag(args, name)] as const);
  if (sam.every(([, value]) => value === null)) checks.push({ name: 'Object detection', ok: true, detail: 'Not configured: tasks run without detected object regions.' });
  else {
    const missing: string[] = [];
    for (const [name, value] of sam) if (value === null || !isAbsolute(value) || !await ports.exists(value)) missing.push(name);
    checks.push(missing.length === 0 ? { name: 'Object detection', ok: true, detail: 'All three paths exist.' }
      : { name: 'Object detection', ok: false, detail: `Missing or not found: ${missing.join(', ')}.`, fix: 'Set all three of sam31-python, sam31-checkpoint and sam31-code-root to absolute paths that exist, or remove all three.' });
  }
  const rawProvider = flag(args, 'planner-provider') ?? GENERAL_IMAGE_DEFAULT_PLANNER_PROVIDER;
  const planner: GeneralImagePlannerProvider | null = (GENERAL_IMAGE_PLANNER_PROVIDERS as readonly string[]).includes(rawProvider)
    ? rawProvider as GeneralImagePlannerProvider
    : null;
  const rawCriticProvider = flag(args, 'critic-provider');
  const criticInvalid = rawCriticProvider !== null && !(GENERAL_IMAGE_PLANNER_PROVIDERS as readonly string[]).includes(rawCriticProvider);
  const explicitCritic: GeneralImagePlannerProvider | null = rawCriticProvider !== null && !criticInvalid
    ? rawCriticProvider as GeneralImagePlannerProvider
    : null;
  const criticSplit = explicitCritic !== null && planner !== null && explicitCritic !== planner;
  const rawServiceTier = flag(args, 'model-service-tier');
  const serviceTier: GeneralImageModelServiceTier | null = rawServiceTier === null
    ? GENERAL_IMAGE_DEFAULT_MODEL_SERVICE_TIER
    : (GENERAL_IMAGE_MODEL_SERVICE_TIERS as readonly string[]).includes(rawServiceTier)
      ? rawServiceTier as GeneralImageModelServiceTier
      : null;
  const rawTurnTimeoutSec = flag(args, 'planner-turn-timeout-sec');
  const parsedTurnTimeoutSec = rawTurnTimeoutSec === null ? null : Number(rawTurnTimeoutSec);
  const anyCliModelProvider = (planner !== null && generalImagePlannerUsesCli(planner))
    || (explicitCritic !== null && generalImagePlannerUsesCli(explicitCritic));
  const turnTimeoutValid = rawTurnTimeoutSec === null
    || (anyCliModelProvider
      && parsedTurnTimeoutSec !== null
      && Number.isSafeInteger(parsedTurnTimeoutSec)
      && parsedTurnTimeoutSec >= GENERAL_IMAGE_MIN_PLANNER_TURN_TIMEOUT_SEC
      && parsedTurnTimeoutSec <= GENERAL_IMAGE_MAX_PLANNER_TURN_TIMEOUT_SEC);
  const turnTimeoutNote = parsedTurnTimeoutSec !== null && turnTimeoutValid
    ? ` Turn timeout: ${String(parsedTurnTimeoutSec)}s.`
    : '';
  const imageConfig = parseImageServiceConfig(args, rawProvider);
  const credentials = await resolveDoctorCredentials(args, planner, explicitCritic, imageConfig, ports);
  let credentialFailureReported = false;
  const plannerModel = flag(args, 'planner-model');
  const routineModel = flag(args, 'routine-model');
  const criticModel = flag(args, 'critic-model') ?? undefined;
  if (planner === null) {
    checks.push({ name: 'Planner', ok: false, detail: `Invalid --planner-provider value; select ${GENERAL_IMAGE_PLANNER_PROVIDERS.join(', ')}.`, fix: `Set planner-provider to one of: ${GENERAL_IMAGE_PLANNER_PROVIDERS.join(', ')}.` });
  } else if (serviceTier === null) {
    checks.push({ name: 'Planner', ok: false, detail: `Invalid --model-service-tier value (${rawServiceTier}); select ${GENERAL_IMAGE_MODEL_SERVICE_TIERS.join(', ')}.`, fix: `Set model-service-tier to ${GENERAL_IMAGE_MODEL_SERVICE_TIERS.join(' or ')}, or remove model-service-tier.` });
  } else if (!turnTimeoutValid) {
    checks.push({
      name: 'Planner',
      ok: false,
      detail: `Invalid --planner-turn-timeout-sec value (${rawTurnTimeoutSec ?? ''}).`,
      fix: `Set planner-turn-timeout-sec to an integer from ${String(GENERAL_IMAGE_MIN_PLANNER_TURN_TIMEOUT_SEC)} to ${String(GENERAL_IMAGE_MAX_PLANNER_TURN_TIMEOUT_SEC)} with a CLI planner or critic provider, or remove planner-turn-timeout-sec.`,
    });
  } else if (plannerModel !== null && routineModel !== null && plannerModel !== routineModel) {
    checks.push({ name: 'Planner', ok: false, detail: `Conflicting --planner-model (${plannerModel}) and --routine-model (${routineModel}).`, fix: 'Pass only --planner-model (or matching values).' });
  } else {
    const selectedPlannerModel = plannerModel ?? routineModel ?? undefined;
    const plannerRoutes: readonly ('routine' | 'repair' | 'critic' | 'expert-critic')[] = criticSplit || criticInvalid
      ? ['routine', 'repair']
      : ['routine', 'repair', 'critic', 'expert-critic'];
    const result = await checkModelProvider({
      checkName: 'Planner',
      provider: planner,
      routes: plannerRoutes,
      args,
      executableFlag: 'planner-executable',
      modelForRoute: route => (route === 'critic' || route === 'expert-critic' ? (criticModel ?? selectedPlannerModel) : selectedPlannerModel),
      serviceTier,
      turnTimeoutNote,
      credentials,
      ports,
    });
    if (result.credentialFailureReported) credentialFailureReported = true;
    checks.push(result.check);
  }
  if (criticInvalid) {
    checks.push({
      name: 'Critic',
      ok: false,
      detail: `Invalid --critic-provider value; select ${GENERAL_IMAGE_PLANNER_PROVIDERS.join(', ')}.`,
      fix: `Set critic-provider to one of: ${GENERAL_IMAGE_PLANNER_PROVIDERS.join(', ')}.`,
    });
  } else if (criticSplit && explicitCritic !== null && serviceTier !== null) {
    const result = await checkModelProvider({
      checkName: 'Critic',
      provider: explicitCritic,
      routes: ['critic', 'expert-critic'],
      args,
      executableFlag: 'critic-executable',
      modelForRoute: () => criticModel,
      serviceTier,
      turnTimeoutNote,
      credentials,
      ports,
    });
    if (result.credentialFailureReported) credentialFailureReported = true;
    checks.push(result.check);
  }
  const imageCheck = imageServiceCheck(imageConfig, credentials, ports.recordedImageChargesMicros);
  if (imageConfig.kind === 'on' && credentials.failure !== null) credentialFailureReported = true;
  checks.push(imageCheck);
  if (credentials.failure !== null && !credentialFailureReported) {
    checks.push({ name: 'Credentials', ok: false, detail: credentials.failure.detail, fix: credentials.failure.fix });
  }
  return checks;
}

/**
 * Resolves the same launch arguments for doctor and the worker, including a credential-only local fallback and the
 * sandbox image choice. `commandLine` is what the person typed, before saved settings were merged: only a
 * docker-image given there is exempt from being replaced by an installed LaMa image (toolkitImageChoice.ts).
 */
export async function prepareEngineLaunch(args: readonly string[], ports: EngineDoctorPorts, commandLine: readonly string[] = args): Promise<{ args: string[]; checks: EngineCheck[] }> {
  const optional = sandboxMode(args) === 'optional';
  // With an optional sandbox and no runtime, make no docker call, and hand the worker no helpers it could not qualify.
  const noRuntime = optional && !await runtimeAnswers(args, ports);
  const prepared = await prepareEngineLaunchWithImage(args, ports, commandLine, noRuntime);
  const withoutSandbox = removeFlag(prepared.args, '--sandbox');
  return { args: noRuntime ? removeInstalledTools(withoutSandbox) : withoutSandbox, checks: prepared.checks };
}

function removeFlag(args: readonly string[], name: string): string[] {
  const at = args.indexOf(name);
  return at < 0 ? [...args] : [...args.slice(0, at), ...args.slice(at + 2)];
}

const removeInstalledTools = (args: readonly string[]): string[] =>
  flag(args, 'qualified-python-tools') === INSTALLED_PYTHON_TOOLS ? removeFlag(args, '--qualified-python-tools') : [...args];

async function prepareEngineLaunchWithImage(args: readonly string[], ports: EngineDoctorPorts, commandLine: readonly string[], noRuntime: boolean): Promise<{ args: string[]; checks: EngineCheck[] }> {
  const tools = flag(args, 'qualified-python-tools');
  if (noRuntime) return prepareEngineLaunchFor(args, ports);
  // A qualification file pins one image id; switching images under it would silently withdraw the helpers.
  if (tools !== null && tools !== INSTALLED_PYTHON_TOOLS) return prepareEngineLaunchFor(args, ports);
  const configured = flag(args, 'docker-image'), socket = flag(args, 'docker-socket') ?? '/var/run/docker.sock';
  const localImages = await localToolkitImages(socket, configured, ports.command);
  const choice = chooseToolkitImage({
    commandLineImage: flag(commandLine, 'docker-image'), configuredImage: configured, localImages,
  });
  let chosen = [...args];
  let withoutHelpers = false;
  // An image the person named runs as named. Otherwise the launcher names the installed one it found, and offers the
  // helpers only when that image holds what they import (the LaMa label already says so).
  const found = configured === null || choice.autoSelected ? localImages.find(image => image.reference === choice.image) : undefined;
  if (found) {
    const at = chosen.indexOf('--docker-image');
    chosen = at >= 0 ? [...chosen.slice(0, at + 1), found.reference, ...chosen.slice(at + 2)] : [...chosen, '--docker-image', found.reference];
    withoutHelpers = !choice.lama && !await imageHoldsHelpers(socket, found, ports.command);
    if (withoutHelpers) chosen = removeInstalledTools(chosen);
    else if (tools === null) chosen.push('--qualified-python-tools', INSTALLED_PYTHON_TOOLS);
  } else if (configured === null && sandboxMode(args) === 'optional') {
    // No image at all: an optional sandbox starts without helpers, a required one reports the missing image.
    chosen = removeInstalledTools(chosen);
  }
  const prepared = await prepareEngineLaunchFor(chosen, ports);
  const addition = [choice.note, choice.warning].filter(note => note !== null).join(' ');
  return { args: prepared.args, checks: prepared.checks.map(check => {
    if (check.name === 'Sandbox image' && check.ok && (found !== undefined || configured !== null) && addition !== '') return { ...check, detail: `${check.detail} ${addition}` };
    if (check.name === 'Named helpers' && check.ok && withoutHelpers) return { ...check, detail: `Not offered: the packages they need were not found in ${choice.image}, so tasks run with the planner’s own programs. Build the sandbox image again to get them.` };
    return check;
  }) };
}

async function prepareEngineLaunchFor(args: readonly string[], ports: EngineDoctorPorts): Promise<{ args: string[]; checks: EngineCheck[] }> {
  const automatic = !args.includes('--image-provider') && !args.includes('--image-providers');
  let hasGeminiKey = false, hasOpenAIKey = false;
  let discoveryFailure: CredentialFailure | null = null;
  if (automatic) {
    // The ready-only session API requires every requested alias. Probe separately to discover a usable single provider.
    const discover = (provider: 'gemini' | 'openai') =>
      resolveDoctorCredentials(args, GENERAL_IMAGE_DEFAULT_PLANNER_PROVIDER, null, { kind: 'on', provider, ceiling: 500_000 }, ports);
    const [gemini, openai] = await Promise.all([discover('gemini'), discover('openai')]);
    hasGeminiKey = gemini.hasGeminiKey;
    hasOpenAIKey = openai.hasOpenAIKey;
    discoveryFailure = [gemini.failure, openai.failure].find(failure => failure !== null && !UNAVAILABLE_DETAIL.test(failure.detail)) ?? null;
  }
  const prepared = defaultEngineImageService(args, { hasGeminiKey, hasOpenAIKey });
  const checks = await engineDoctor(prepared, ports);
  if (discoveryFailure) {
    const failed: EngineCheck = { name: 'Image service', ok: false, detail: discoveryFailure.detail, fix: discoveryFailure.fix };
    return { args: prepared, checks: checks.map(check => check.name === failed.name ? failed : check) };
  }
  if (automatic && !hasGeminiKey && !hasOpenAIKey && !args.includes('--image-cost-micros') && !args.includes('--image-best-of')) {
    return { args: prepared, checks: checks.map(check => check.name === 'Image service'
      ? { ...check, detail: 'Unavailable: no image provider credentials were found. Tasks use local tools until credentials are available.' }
      : check) };
  }
  const config = parseImageServiceConfig(prepared, flag(prepared, 'planner-provider') ?? GENERAL_IMAGE_DEFAULT_PLANNER_PROVIDER);
  const imageCheck = checks.find(check => check.name === 'Image service');
  if (config.kind !== 'on' || !imageCheck || imageCheck.ok) return { args: prepared, checks };

  if (!imageCheck.missingImageCredentials) return { args: prepared, checks };

  const imageFlags = new Set(['--image-provider', '--image-providers', '--image-cost-micros', '--image-best-of', '--image-original-reference']);
  const localArgs: string[] = [];
  for (let index = 0; index < prepared.length; index += 1) {
    if (imageFlags.has(prepared[index]!)) { index += 1; continue; }
    localArgs.push(prepared[index]!);
  }
  localArgs.push('--image-provider', 'none');
  const localChecks = await engineDoctor(localArgs, ports);
  const modelChecks = localChecks.filter(check => check.name === 'Planner' || check.name === 'Critic' || check.name === 'Credentials');
  if (modelChecks.some(check => !check.ok)) return { args: prepared, checks };
  const replacement: EngineCheck = {
    name: 'Image service', ok: true,
    detail: `Unavailable: ${imageCheck.detail} Tasks use local tools until credentials are available.`,
    ...(imageCheck.fix ? { fix: imageCheck.fix.replace('remove image-cost-micros', 'set image-provider to none') } : {}),
  };
  return { args: localArgs, checks: localChecks.map(check => check.name === 'Image service' ? replacement : check) };
}

function typicalRecordedChargeMicros(charges: readonly number[] | undefined): number | null {
  if (!charges || charges.length === 0) return null;
  const valid = charges.filter(value => Number.isSafeInteger(value) && value > 0).sort((a, b) => a - b);
  if (valid.length === 0) return null;
  const middle = Math.floor(valid.length / 2);
  return valid.length % 2 === 1 ? valid[middle]! : Math.round((valid[middle - 1]! + valid[middle]!) / 2);
}

function imageServiceChargeNote(provider: 'openai' | 'gemini', recorded: readonly number[] | undefined): string {
  const typical = typicalRecordedChargeMicros(recorded);
  if (provider === 'gemini') {
    const minimum = dollars(GEMINI_IMAGE_MIN_RESERVATION_MICROS);
    return typical !== null
      ? `Gemini needs ${minimum} available for full-photo or reference requests. Regional edits can use a smaller allowance. Typical recorded charge is ${dollars(typical)} from the provider’s own report.`
      : `Gemini needs ${minimum} available for full-photo or reference requests. Regional edits can use a smaller allowance. Actual charges are taken from the provider’s own report.`;
  }
  return typical !== null
    ? `Typical recorded charge is ${dollars(typical)} and is taken from the provider’s own report.`
    : 'Actual charges are typically lower than the reservation and are taken from the provider’s own report.';
}

/**
 * Whether a run offers an image service, which provider, its per-request ceiling, and whether its credentials resolve
 * through the same path the launcher runs (`generalImageLauncherCredentials`).
 */
function imageServiceCheck(
  config: ImageServiceConfig,
  credentials: ResolvedDoctorCredentials,
  recordedCharges?: Readonly<Partial<Record<'openai' | 'gemini', readonly number[]>>>,
): EngineCheck {
  const name = 'Image service';
  if (config.kind === 'off') return { name, ok: true, detail: 'Off: tasks never send the photo to an image service.' };
  if (config.kind === 'invalid') return config.check;
  if (credentials.failure !== null) return { name, ok: false, detail: credentials.failure.detail, fix: credentials.failure.fix,
    ...(UNAVAILABLE_DETAIL.test(credentials.failure.detail) ? { missingImageCredentials: true } : {}) };
  const { provider, ceiling } = config;
  const perRequest = `up to ${dollars(ceiling)} per image request`;
  const missingProvider = (config.providers ?? [provider]).find(candidate => candidate === 'gemini' ? !credentials.hasGeminiKey : !credentials.hasOpenAIKey);
  if (missingProvider) {
    if (credentials.source === 'photo-editor-session') {
      return { name, ok: false, missingImageCredentials: true, detail: launcherCredentialErrors.unavailable, fix: REFRESH_SESSION_FIX };
    }
    const envVarNames = missingProvider === 'gemini' ? 'GEMINI_API_KEY or GOOGLE_API_KEY' : 'OPENAI_API_KEY';
    return {
      name,
      ok: false,
      missingImageCredentials: true,
      detail: `On: ${missingProvider}, ${perRequest}, but no ${envVarNames} is in the environment, so image requests to that provider will fail.`,
      fix: `Start the engine with the photo-editor keys so ${envVarNames} is set (${PHOTO_EDITOR_KEYS_COMMAND}), set credential-source to photo-editor-session, or remove image-cost-micros.`,
    };
  }
  const chargeNote = imageServiceChargeNote(provider, recordedCharges?.[provider]);
  const bestOfNote = config.bestOf ? ` Best-of-${String(config.bestOf)} opt-in enabled.` : '';
  const providerSummary = config.providers ? config.providers.join(' → ') : provider;
  return { name, ok: true, detail: `On: ${providerSummary}, ${perRequest}.${bestOfNote} ${chargeNote} Configured, not provider-tested. A task uses it only when the person allows it and sets an image limit.` };
}

const dollars = (micros: number): string => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 6 }).format(micros / 1_000_000);

const HOST_HELPERS_NOTE = 'Helpers load from host source: restart and re-qualify the engine after helper edits (no sandbox image rebuild required).';

/** Whether a run offers the named helpers (`recolor_to_target`, `add_contact_shadow`, …) to the planner's programs. */
async function namedHelpersCheck(tools: string | null, image: string | null, runtime: boolean, imageId: string | null, ports: EngineDoctorPorts, optional = false): Promise<EngineCheck> {
  const name = 'Named helpers';
  if (tools === null) return { name, ok: true, detail: 'Not configured: tasks run with the planner’s own programs.' };
  if (tools !== INSTALLED_PYTHON_TOOLS) return await ports.exists(tools) ? { name, ok: true, detail: `Offered when the sandbox image matches ${tools}. ${HOST_HELPERS_NOTE}` }
    : { name, ok: false, detail: `${tools} was not found.`, fix: `Set qualified-python-tools to ${INSTALLED_PYTHON_TOOLS} (with docker-image), or to the path of a qualification file.` };
  if (!runtime && optional) return { name, ok: true, detail: 'Not offered: the container runtime does not answer, so no sandbox runs them until it does.' };
  if (image === null) return { name, ok: false, detail: `${INSTALLED_PYTHON_TOOLS} needs docker-image.`, fix: 'Set docker-image to the toolkit image the helpers are installed in, or remove qualified-python-tools.' };
  if (!runtime) return { name, ok: false, detail: 'The container runtime does not answer, so the image cannot be read.', fix: 'Start the container runtime first.' };
  if (imageId === null || !qualificationFor(imageId)) return { name, ok: false, detail: `${image} is not in the container runtime, or has no usable image id.`, fix: 'Build or load that image, or remove qualified-python-tools.' };
  return { name, ok: true, detail: `Offered for ${image} (${imageId}). ${HOST_HELPERS_NOTE}` };
}

const qualificationFor = (imageId: string, inpaintLabel?: string): GeneralImagePythonToolQualification | null => parseGeneralImagePythonToolQualificationJson(JSON.stringify({
  imageId, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION,
  ...(inpaintLabel === GENERAL_IMAGE_INPAINT_HELPER_REVISION ? { inpaintRegion: inpaintLabel } : {}),
}));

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
  // Read the label and the image ID in the same inspection so a retag cannot split the evidence.
  const { imageId, inpaintRegion } = parseToolkitInspect(await ports.command('docker', ['--host', `unix://${socket}`, 'image', 'inspect', '--format', TOOLKIT_INSPECT_FORMAT, image]));
  const qualification = qualificationFor(imageId, inpaintRegion);
  if (!qualification) throw new Error(`The container runtime gave no usable image id for ${image}.`);
  const path = join(await mkdtemp(join(ports.temporaryDirectory, 'gimpshop-engine-')), 'python-tools.json');
  await writeFile(path, JSON.stringify(qualification) + '\n', { mode: 0o600, flag: 'wx' });
  return { args: [...args.slice(0, at + 1), path, ...args.slice(at + 2)], path, imageId: qualification.imageId };
}

export function engineDoctorReport(checks: readonly EngineCheck[]): string {
  return checks.map(check => `${check.ok ? 'ok     ' : 'PROBLEM'}  ${check.name}: ${check.detail}${check.fix ? `\n         Fix: ${check.fix}` : ''}`).join('\n') + '\n';
}
