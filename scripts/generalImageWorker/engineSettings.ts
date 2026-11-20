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

import { AGY_CLI_DEFAULT_EXECUTABLE, AGY_CLI_EFFORTS } from './agyCliProcess';
import { resolveAgyCliRoutes } from './agyCliProvider';
import { CLAUDE_CLI_EFFORTS } from './claudeCliProcess';
import { resolveClaudeCliRoutes } from './claudeCliProvider';
import { CODEX_CLI_EFFORTS, CODEX_CLI_FAST_SERVICE_TIER } from './codexCliProcess';
import { resolveCodexCliRoutes } from './codexCliProvider';
import { GENERAL_IMAGE_DOCKER_IMAGE } from './dockerRunner';
import { GEMINI_IMAGE_MIN_RESERVATION_MICROS } from './geminiImageService';
import {
  GENERAL_IMAGE_DEFAULT_MODEL_SERVICE_TIER,
  GENERAL_IMAGE_MAX_PLANNER_TURN_TIMEOUT_SEC,
  GENERAL_IMAGE_MIN_PLANNER_TURN_TIMEOUT_SEC,
  GENERAL_IMAGE_MODEL_SERVICE_TIERS,
  GENERAL_IMAGE_PLANNER_PROVIDERS,
  generalImagePlannerUsesCli,
  type GeneralImageLauncherBackendConfiguration,
  type GeneralImageModelServiceTier,
  type GeneralImagePlannerProvider,
} from './launcherBackend';
import { generalImageLauncherCredentials, generalImageLauncherCredentialSource, launcherCredentialErrors, type GeneralImageCredentialSource } from './launcherCredentials';
import { GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, parseGeneralImagePythonToolQualificationJson, type GeneralImagePythonToolQualification } from './pythonToolContext';

const run = promisify(execFile);

/** Every flag a settings file may carry: the worker's own value flags, by name. */
export const ENGINE_SETTINGS_FLAGS = Object.freeze([
  'docker-socket', 'docker-image', 'qualified-python-tools', 'origin', 'credential-source',
  'planner-provider', 'planner-executable', 'planner-executable-profile', 'planner-model', 'routine-model',
  'routine-reasoning-effort', 'repair-reasoning-effort', 'critic-reasoning-effort', 'expert-critic-reasoning-effort',
  'planner-turn-timeout-sec', 'model-service-tier', 'model-concurrency', 'model-repair-calls',
  'image-provider', 'image-cost-micros', 'image-best-of', 'sam31-python', 'sam31-checkpoint', 'sam31-code-root',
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
  // left out for an API planner, and provider-specific executable/model overrides are not inherited across providers.
  const at = args.indexOf('--planner-provider');
  const savedProvider = settings['planner-provider'];
  const provider = (at >= 0 ? args[at + 1] : savedProvider) ?? 'openai';
  const providerOverridden = at >= 0 && savedProvider !== undefined && provider !== savedProvider;
  const cliPlanner = provider === 'codex-cli' || provider === 'claude-cli' || provider === 'agy-cli';
  const cliSpecifiedModel = args.includes('--planner-model') || args.includes('--routine-model');
  for (const flag of ENGINE_SETTINGS_FLAGS) {
    const value = settings[flag];
    if (value === undefined || args.includes('--' + flag)) continue;
    if (!cliPlanner && (flag === 'planner-executable' || flag === 'planner-executable-profile' || flag === 'planner-turn-timeout-sec')) continue;
    if (cliSpecifiedModel && (flag === 'planner-model' || flag === 'routine-model')) continue;
    if (providerOverridden && (
      flag === 'planner-executable'
      || flag === 'planner-model'
      || flag === 'routine-model'
      || flag === 'routine-reasoning-effort'
      || flag === 'repair-reasoning-effort'
      || flag === 'critic-reasoning-effort'
      || flag === 'expert-critic-reasoning-effort'
    )) continue;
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
  if (provider !== 'codex-cli' && provider !== 'agy-cli') return `${String(size)}:${digest}`;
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
  readonly defaultAgyExecutable?: string;
  /** Optional session client loader forwarded to `generalImageLauncherCredentials`; omitted in production runs. */
  readonly loadSessionClient?: () => Promise<unknown>;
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
});

const UNAVAILABLE_DETAIL = new RegExp(`^${launcherCredentialErrors.unavailable.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?: \\(failed check: (?:install-metadata|client-import|cache-lookup|response-shape)\\))?$`);

interface CredentialFailure { readonly detail: string; readonly fix: string }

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
    return { detail: message, fix: 'Install or update the ready-only-v1 session cache client for the photo-editor profile, or start the engine through your key session with credential-source environment.' };
  }
  const detail = UNAVAILABLE_DETAIL.test(message) ? message : launcherCredentialErrors.unavailable;
  return { detail, fix: 'Unlock or refresh the local login-session cache for the photo-editor profile, or start the engine through your key session with credential-source environment.' };
}

type ImageServiceConfig =
  | { readonly kind: 'off' }
  | { readonly kind: 'invalid'; readonly check: EngineCheck }
  | { readonly kind: 'on'; readonly provider: 'openai' | 'gemini'; readonly ceiling: number; readonly bestOf?: number };

function parseImageServiceConfig(args: readonly string[], planner: string): ImageServiceConfig {
  const name = 'Image service';
  const rawBestOf = flag(args, 'image-best-of');
  const bestOf = rawBestOf === null ? null : Number(rawBestOf);
  if (bestOf !== null && (!Number.isSafeInteger(bestOf) || bestOf < 1 || bestOf > 3)) {
    return { kind: 'invalid', check: { name, ok: false, detail: `image-best-of ${rawBestOf} is not valid.`, fix: 'Set image-best-of to 1, 2, or 3, or remove image-best-of.' } };
  }
  const raw = flag(args, 'image-cost-micros');
  if (raw === null) {
    if (bestOf !== null && bestOf >= 2) {
      return { kind: 'invalid', check: { name, ok: false, detail: 'image-best-of requires the Gemini image service with image-cost-micros.', fix: 'Set image-provider to gemini and image-cost-micros to at least 1500000, or remove image-best-of.' } };
    }
    return { kind: 'off' };
  }
  const provider = flag(args, 'image-provider') ?? 'openai', ceiling = Number(raw);
  if (provider !== 'openai' && provider !== 'gemini') {
    return { kind: 'invalid', check: { name, ok: false, detail: `${provider} is not an image provider.`, fix: 'Set image-provider to gemini or openai, or remove image-cost-micros.' } };
  }
  const minimum = provider === 'gemini' ? GEMINI_IMAGE_MIN_RESERVATION_MICROS : 1;
  if (!Number.isSafeInteger(ceiling) || ceiling < minimum || ceiling > 100_000_000) {
    return { kind: 'invalid', check: { name, ok: false, detail: `image-cost-micros ${raw} is not a per-request ceiling the ${provider} image service accepts.`, fix: `Set image-cost-micros to a whole number of micro-dollars from ${String(minimum)} to 100000000.` } };
  }
  if (provider === 'openai' && planner !== 'openai') {
    return { kind: 'invalid', check: { name, ok: false, detail: `The OpenAI image service needs the OpenAI planner; this run uses ${planner}.`, fix: 'Set image-provider to gemini, set planner-provider to openai, or remove image-cost-micros.' } };
  }
  if (bestOf !== null && bestOf >= 2 && provider !== 'gemini') {
    return { kind: 'invalid', check: { name, ok: false, detail: 'image-best-of requires the Gemini image service.', fix: 'Set image-provider to gemini, or remove image-best-of.' } };
  }
  return { kind: 'on', provider, ceiling, ...(bestOf !== null && bestOf >= 2 ? { bestOf } : {}) };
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
  imageConfig: ImageServiceConfig,
  ports: EngineDoctorPorts,
): Promise<ResolvedDoctorCredentials> {
  let source: GeneralImageCredentialSource;
  try {
    source = generalImageLauncherCredentialSource(args);
  } catch (error) {
    return { source: null, hasOpenAIKey: false, hasGeminiKey: false, failure: credentialFailure(error) };
  }
  const configuration: GeneralImageLauncherBackendConfiguration = {
    plannerProvider: planner ?? 'codex-cli',
    imageProvider: imageConfig.kind === 'on' ? imageConfig.provider : 'openai',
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
  const rawProvider = flag(args, 'planner-provider') ?? 'openai';
  const planner: GeneralImagePlannerProvider | null = (GENERAL_IMAGE_PLANNER_PROVIDERS as readonly string[]).includes(rawProvider)
    ? rawProvider as GeneralImagePlannerProvider
    : null;
  const rawServiceTier = flag(args, 'model-service-tier');
  const serviceTier: GeneralImageModelServiceTier | null = rawServiceTier === null
    ? GENERAL_IMAGE_DEFAULT_MODEL_SERVICE_TIER
    : (GENERAL_IMAGE_MODEL_SERVICE_TIERS as readonly string[]).includes(rawServiceTier)
      ? rawServiceTier as GeneralImageModelServiceTier
      : null;
  const serviceTierNote = serviceTier === null
    ? ''
    : planner === 'codex-cli'
      ? ` Service tier: ${serviceTier}${serviceTier === 'fast' ? ` (codex ${CODEX_CLI_FAST_SERVICE_TIER})` : ''}.`
      : planner === 'agy-cli' || planner === 'claude-cli'
        ? ` Service tier: standard (not configurable for ${planner}).`
        : ` Service tier: ${serviceTier}.`;
  const rawTurnTimeoutSec = flag(args, 'planner-turn-timeout-sec');
  const parsedTurnTimeoutSec = rawTurnTimeoutSec === null ? null : Number(rawTurnTimeoutSec);
  const turnTimeoutValid = rawTurnTimeoutSec === null
    || (planner !== null
      && generalImagePlannerUsesCli(planner)
      && parsedTurnTimeoutSec !== null
      && Number.isSafeInteger(parsedTurnTimeoutSec)
      && parsedTurnTimeoutSec >= GENERAL_IMAGE_MIN_PLANNER_TURN_TIMEOUT_SEC
      && parsedTurnTimeoutSec <= GENERAL_IMAGE_MAX_PLANNER_TURN_TIMEOUT_SEC);
  const turnTimeoutNote = parsedTurnTimeoutSec !== null && turnTimeoutValid
    ? ` Turn timeout: ${String(parsedTurnTimeoutSec)}s.`
    : '';
  const imageConfig = parseImageServiceConfig(args, rawProvider);
  const credentials = await resolveDoctorCredentials(args, planner, imageConfig, ports);
  let credentialFailureReported = false;
  if (planner === null) {
    checks.push({ name: 'Planner', ok: false, detail: `Invalid --planner-provider value; select ${GENERAL_IMAGE_PLANNER_PROVIDERS.join(', ')}.`, fix: `Set planner-provider to one of: ${GENERAL_IMAGE_PLANNER_PROVIDERS.join(', ')}.` });
  } else if (serviceTier === null) {
    checks.push({ name: 'Planner', ok: false, detail: `Invalid --model-service-tier value (${rawServiceTier}); select ${GENERAL_IMAGE_MODEL_SERVICE_TIERS.join(', ')}.`, fix: `Set model-service-tier to ${GENERAL_IMAGE_MODEL_SERVICE_TIERS.join(' or ')}, or remove model-service-tier.` });
  } else if (!turnTimeoutValid) {
    checks.push({
      name: 'Planner',
      ok: false,
      detail: `Invalid --planner-turn-timeout-sec value (${rawTurnTimeoutSec ?? ''}).`,
      fix: `Set planner-turn-timeout-sec to an integer from ${String(GENERAL_IMAGE_MIN_PLANNER_TURN_TIMEOUT_SEC)} to ${String(GENERAL_IMAGE_MAX_PLANNER_TURN_TIMEOUT_SEC)} with a CLI planner provider, or remove planner-turn-timeout-sec.`,
    });
  } else if (generalImagePlannerUsesCli(planner)) {
    const executable = flag(args, 'planner-executable') ?? (
      planner === 'codex-cli'
        ? ports.defaultCodexExecutable
        : planner === 'agy-cli'
          ? (ports.defaultAgyExecutable ?? AGY_CLI_DEFAULT_EXECUTABLE)
          : null
    );
    const plannerModel = flag(args, 'planner-model');
    const routineModel = flag(args, 'routine-model');
    if (plannerModel !== null && routineModel !== null && plannerModel !== routineModel) {
      checks.push({ name: 'Planner', ok: false, detail: `Conflicting --planner-model (${plannerModel}) and --routine-model (${routineModel}).`, fix: 'Pass only --planner-model (or matching values).' });
    } else if (executable === null || !await ports.exists(executable)) {
      checks.push({ name: 'Planner', ok: false, detail: executable === null ? 'claude-cli needs planner-executable.' : `${executable} was not found.`, fix: 'Set planner-executable to the absolute path of the installed CLI.' });
    } else {
      const selectedModel = plannerModel ?? routineModel ?? undefined;
      const allowedEfforts: readonly string[] = planner === 'claude-cli'
        ? CLAUDE_CLI_EFFORTS
        : planner === 'codex-cli'
          ? CODEX_CLI_EFFORTS
          : AGY_CLI_EFFORTS;
      const routeEfforts: Partial<Record<'routine' | 'repair' | 'critic' | 'expert-critic', string>> = {};
      let invalidEffort: { route: string; value: string } | null = null;
      for (const route of ['routine', 'repair', 'critic', 'expert-critic'] as const) {
        const value = flag(args, `${route}-reasoning-effort`);
        if (value === null) continue;
        if (!allowedEfforts.includes(value)) {
          invalidEffort = { route, value };
          break;
        }
        routeEfforts[route] = value;
      }
      if (invalidEffort !== null) {
        checks.push({
          name: 'Planner',
          ok: false,
          detail: `Invalid --${invalidEffort.route}-reasoning-effort value (${invalidEffort.value}) for ${planner}.`,
          fix: `Set ${invalidEffort.route}-reasoning-effort to one of: ${allowedEfforts.join(', ')}.`,
        });
      } else {
        const routeOverride = selectedModel === undefined && Object.keys(routeEfforts).length === 0
          ? undefined
          : Object.fromEntries((['routine', 'repair', 'critic', 'expert-critic'] as const).flatMap(route => {
              const entry: { model?: string; effort?: string } = {};
              if (selectedModel !== undefined) entry.model = selectedModel;
              if (routeEfforts[route] !== undefined) entry.effort = routeEfforts[route];
              return Object.keys(entry).length > 0 ? [[route, entry]] : [];
            }));
        try {
          const resolved = planner === 'claude-cli'
            ? resolveClaudeCliRoutes(routeOverride as Parameters<typeof resolveClaudeCliRoutes>[0])
            : planner === 'codex-cli'
              ? resolveCodexCliRoutes(routeOverride as Parameters<typeof resolveCodexCliRoutes>[0])
              : resolveAgyCliRoutes(routeOverride as Parameters<typeof resolveAgyCliRoutes>[0]);
          const uniqueModels = new Set([resolved.routine.model, resolved.repair.model, resolved.critic.model, resolved['expert-critic'].model]);
          const modelNote = uniqueModels.size === 1
            ? ` Model: ${resolved.routine.model} (routine/${resolved.routine.effort}, repair/${resolved.repair.effort}, critic/${resolved.critic.effort}, expert-critic/${resolved['expert-critic'].effort}).`
            : ` Models: routine=${resolved.routine.model}/${resolved.routine.effort}, repair=${resolved.repair.model}/${resolved.repair.effort}, critic=${resolved.critic.model}/${resolved.critic.effort}, expert-critic=${resolved['expert-critic'].model}/${resolved['expert-critic'].effort}.`;
          checks.push({ name: 'Planner', ok: true, detail: `${planner} at ${executable}.${modelNote}${serviceTierNote}${turnTimeoutNote} Sign-in and usage limits are checked by the first request, which names them if they fail.` });
        } catch {
          checks.push({ name: 'Planner', ok: false, detail: `Invalid model (${selectedModel ?? ''}) for ${planner}.`, fix: `Choose a valid model slug for ${planner} with --planner-model.` });
        }
      }
    }
  } else if (credentials.failure !== null) {
    credentialFailureReported = true;
    checks.push({ name: 'Planner', ok: false, detail: credentials.failure.detail, fix: credentials.failure.fix });
  } else if (credentials.source === 'photo-editor-session') {
    const hasKey = planner === 'gemini' ? credentials.hasGeminiKey : credentials.hasOpenAIKey;
    checks.push(hasKey
      ? { name: 'Planner', ok: true, detail: `${planner} with the session credential source.${serviceTierNote}` }
      : { name: 'Planner', ok: false, detail: launcherCredentialErrors.unavailable, fix: 'Unlock or refresh the local login-session cache for the photo-editor profile, or start the engine through your key session with credential-source environment.' });
  } else {
    const hasKey = planner === 'gemini' ? credentials.hasGeminiKey : credentials.hasOpenAIKey;
    checks.push(hasKey ? { name: 'Planner', ok: true, detail: `${planner} with a key in the environment.${serviceTierNote}` }
      : { name: 'Planner', ok: false, detail: `${planner} has no key in the environment.`, fix: 'Start the engine through your key session, set credential-source to photo-editor-session, or choose a CLI planner (planner-provider codex-cli).' });
  }
  const imageCheck = imageServiceCheck(imageConfig, credentials, ports.recordedImageChargesMicros);
  if (imageConfig.kind === 'on' && credentials.failure !== null) credentialFailureReported = true;
  checks.push(imageCheck);
  if (credentials.failure !== null && !credentialFailureReported) {
    checks.push({ name: 'Credentials', ok: false, detail: credentials.failure.detail, fix: credentials.failure.fix });
  }
  return checks;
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
      ? `Gemini reserves at least ${minimum} per image request; typical recorded charge is ${dollars(typical)} and is taken from the provider’s own report.`
      : `Gemini reserves at least ${minimum} per image request; actual charges are typically lower and are taken from the provider’s own report.`;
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
  if (credentials.failure !== null) return { name, ok: false, detail: credentials.failure.detail, fix: credentials.failure.fix };
  const { provider, ceiling } = config;
  const perRequest = `up to ${dollars(ceiling)} per image request`;
  const hasKey = provider === 'gemini' ? credentials.hasGeminiKey : credentials.hasOpenAIKey;
  if (!hasKey) {
    if (credentials.source === 'photo-editor-session') {
      return { name, ok: false, detail: launcherCredentialErrors.unavailable, fix: 'Unlock or refresh the local login-session cache for the photo-editor profile, or start the engine through your key session with credential-source environment.' };
    }
    const envVarNames = provider === 'gemini' ? 'GEMINI_API_KEY or GOOGLE_API_KEY' : 'OPENAI_API_KEY';
    return {
      name,
      ok: false,
      detail: `On: ${provider}, ${perRequest}, but no ${envVarNames} is in the environment, so every image request will fail.`,
      fix: `Start the engine through your key session with ${envVarNames}, set credential-source to photo-editor-session, or remove image-cost-micros.`,
    };
  }
  const chargeNote = imageServiceChargeNote(provider, recordedCharges?.[provider]);
  const bestOfNote = config.bestOf ? ` Best-of-${String(config.bestOf)} opt-in enabled.` : '';
  return { name, ok: true, detail: `On: ${provider}, ${perRequest}.${bestOfNote} ${chargeNote} Configured, not provider-tested. A task uses it only when the person allows it and sets an image limit.` };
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
