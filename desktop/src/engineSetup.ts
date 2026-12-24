// What the bundled engine needs before it starts, and the shell half of its sandbox (desk-oneapp D2-D5).
// Pure over injected fs/exec/key store, so every branch is testable without Docker, colima or a key.
//
// - `engine.setup`: runtime (repo / bundled / missing), sandbox state, planner choices and the chosen one,
//   the person's per-provider key switches, and whether native models are configured (desktop.json, read only).
// - Sandbox: docker and colima only at fixed paths (never PATH); sockets in a fixed order, each asked
//   `docker --host unix://<s> version` (5 s, scrubbed env). Nothing is created, installed or built here.
// - Planner: the person's saved choice while it is still available, else the first installed CLI in the order
//   claude, codex, agy whose sign-in is confirmed (`cliSignIns`, the Accounts section's offline status probe: only
//   claude and codex can say yes, so agy is never picked by itself), else null ("Add an account"). A key provider
//   (each planner turn costs money) is only ever the planner when picked explicitly, and only while its key switch
//   is on. The reply's `planner.saved` is the saved choice, so the UI can tell it from an automatic pick.
// - Pictures: the person's saved choice (`gemini`, `openai`, `agy` or `none`), written to the settings file as
//   `image-provider`. A saved key that is gone or switched off, or an agy that is not installed, means `none`, never
//   another source. `agy` is only ever the person's choice and needs no key; its sign-in is never read here. It is
//   refused, and what was chosen before stays, when it is not a program of a version its image service accepts. The
//   engine is given this app's preferences file (`agy-image-choice-file`) and reads it before every agy picture, so
//   choosing anything else stops agy at once, also in an engine that is too busy to restart. With
//   nothing saved the key switches decide, exactly as before the choice existed, and no `image-provider` is written.
// - Keys: `<userData>/engine-preferences.json` holds `{ planner, keyUse, pictures? }` and never a key. A key reaches the
//   engine only in the fork's environment, only for a provider whose switch is on (default off) and, once a pictures
//   choice is saved, only if thinking or pictures uses that provider. It is read from the key store at start. Never in
//   argv, the settings file, the log or a reply.

import * as nodeFs from 'node:fs';
import * as nodePath from 'node:path';

import {
  DESKTOP_ENGINE_PICTURES,
  DESKTOP_AGY_IMAGE_VERSIONS,
  DESKTOP_ENGINE_PLANNERS,
  DESKTOP_KEY_PROVIDERS,
  type DesktopAccountList,
  type DesktopEngineConfigure,
  type DesktopEnginePictures,
  type DesktopEnginePlanner,
  type DesktopEngineSetup,
  type DesktopKeyProvider,
  type DesktopPictureService,
} from '../../src/lib/platform/host/desktopBridgeContract';
import { candidatePaths, isNativeProgram, isSafeExecutable, newestExecutable, scrubbedEnvironment, statCli } from './aiCliCatalog';
import { resolveEngineLaunch } from './engineSupervisor';
import { readModelsConfig } from './sections/models';

export const ENGINE_PREFERENCES_FILE = 'engine-preferences.json';
export const ENGINE_SETTINGS_FILE = 'engine-settings.json';
export const SANDBOX_PROBE_TIMEOUT_MS = 5000;
export const SANDBOX_START_TIMEOUT_MS = 180_000;
export const SANDBOX_STOP_TIMEOUT_MS = 180_000;
export const COLIMA_ENGINE_PROFILE = 'gimpshop-image-agent';
export const DOCKER_APP = '/Applications/Docker.app';
export const DOCKER_APP_BUNDLE_ID = 'com.docker.docker';
export const WORKER_IMAGE_REPOSITORY = 'gimpshop/general-image-worker';
const TOOL_DIRECTORIES = ['/opt/homebrew/bin', '/usr/local/bin'] as const;
/** The only environment variables a start may add to the bundled engine's environment. */
export const ENGINE_KEY_ENV: Readonly<Record<DesktopKeyProvider, string>> = Object.freeze({ openai: 'OPENAI_API_KEY', gemini: 'GEMINI_API_KEY' });
const CLI_PLANNERS = [['claude', 'claude-cli'], ['codex', 'codex-cli'], ['agy', 'agy-cli']] as const;
const NO_SIGN_INS: ReadonlySet<DesktopEnginePlanner> = new Set();

export type KeyUse = { readonly openai: boolean; readonly gemini: boolean };
/** `pictures` is absent until the person first chooses, so a file from before the choice reads and writes unchanged. */
export interface EnginePreferences { readonly planner: DesktopEnginePlanner | null; readonly keyUse: KeyUse; readonly pictures?: DesktopEnginePictures }
export const DEFAULT_PREFERENCES: EnginePreferences = Object.freeze({ planner: null, keyUse: Object.freeze({ openai: false, gemini: false }) });

/** The key store as this file uses it (`createKeyStore` from sections/keys.ts). */
export interface KeyReader {
  list(): Promise<readonly DesktopKeyProvider[]>;
  get(provider: DesktopKeyProvider): Promise<string | null>;
}

export interface EngineSetupDeps {
  readonly home: string;
  readonly userDataPath: string;
  readonly resourcesPath?: string;
  /** Sync existence, for the engine-launch resolver. */
  readonly exists: (path: string) => boolean;
  readonly isDirectory: (path: string) => Promise<boolean>;
  /** docker and colima only: a regular file with an execute bit, not writable by group or others. Its folders are not checked. */
  readonly isExecutable: (path: string) => Promise<boolean>;
  /** An AI tool: the rule Ask and Accounts use (`canRunCli`), so the engine is never given a copy they refuse. */
  readonly canRunCli: (path: string) => Promise<boolean>;
  /** Whether an AI tool is a compiled program, not a launcher script. Absent: none is. */
  readonly isNative?: (path: string) => Promise<boolean>;
  readonly readText: (path: string) => string | null;
  /** 0600, temp file then rename. */
  readonly writeAtomic: (path: string, text: string) => Promise<void>;
  /** execFile with no shell and the given env; resolves stdout, rejects on non-zero exit or timeout. */
  readonly exec: (file: string, args: readonly string[], options: { readonly timeoutMs: number; readonly env: Readonly<Record<string, string>> }) => Promise<string>;
  readonly keys: KeyReader;
  /**
   * The CLIs' sign-in state (`CliAccounts.list` from cliAccounts.ts). Asked only when no saved choice is available.
   * Absent or failing: no CLI counts as signed in, so nothing is picked automatically.
   */
  readonly cliSignIns?: () => Promise<DesktopAccountList>;
  /** Source of the scrubbed environment's allowlisted variables (HOME, USER, ...). */
  readonly baseEnv?: NodeJS.ProcessEnv;
}

export interface SandboxProbe {
  readonly state: DesktopEngineSetup['sandbox'];
  /** The socket that answered, else null. */
  readonly socket: string | null;
}

export interface SetupDetail {
  readonly reply: DesktopEngineSetup;
  readonly socket: string | null;
  /** The chosen CLI planner's executable, else null. */
  readonly plannerExecutable: string | null;
  /** agy, when it makes pictures and something else does the thinking (else it is the planner's); absent otherwise. */
  readonly picturesExecutable?: string;
  readonly preferences: EnginePreferences;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPlanner(value: unknown): value is DesktopEnginePlanner {
  return typeof value === 'string' && (DESKTOP_ENGINE_PLANNERS as readonly string[]).includes(value);
}

function isPictures(value: unknown): value is DesktopEnginePictures {
  return typeof value === 'string' && (DESKTOP_ENGINE_PICTURES as readonly string[]).includes(value);
}

function isKeyProvider(value: unknown): value is DesktopKeyProvider {
  return typeof value === 'string' && (DESKTOP_KEY_PROVIDERS as readonly string[]).includes(value);
}

/** The scrubbed environment every probe and colima run uses: fixed PATH (has /opt/homebrew/bin for limactl). */
export function setupEnv(deps: Pick<EngineSetupDeps, 'baseEnv'>): Record<string, string> {
  return scrubbedEnvironment(deps.baseEnv ?? process.env);
}

/** The first safe executable named `name` in the fixed tool folders. Never PATH. */
export async function findTool(deps: Pick<EngineSetupDeps, 'isExecutable'>, name: 'docker' | 'colima'): Promise<string | null> {
  for (const directory of TOOL_DIRECTORIES) {
    const path = nodePath.join(directory, name);
    if (await deps.isExecutable(path)) return path;
  }
  return null;
}

/** Docker sockets, in the order they are tried. */
export function dockerSockets(home: string): readonly string[] {
  return [
    nodePath.join(home, '.colima', COLIMA_ENGINE_PROFILE, 'docker.sock'),
    nodePath.join(home, '.colima', 'default', 'docker.sock'),
    nodePath.join(home, '.docker', 'run', 'docker.sock'),
    nodePath.join(home, '.orbstack', 'run', 'docker.sock'),
    '/var/run/docker.sock',
  ];
}

/** The colima profile a one-click start would use: ours if it exists, else `default`, else null. Never a new one. */
export async function colimaProfile(deps: Pick<EngineSetupDeps, 'home' | 'isDirectory'>): Promise<typeof COLIMA_ENGINE_PROFILE | 'default' | null> {
  if (await deps.isDirectory(nodePath.join(deps.home, '.colima', COLIMA_ENGINE_PROFILE))) return COLIMA_ENGINE_PROFILE;
  if (await deps.isDirectory(nodePath.join(deps.home, '.colima', 'default'))) return 'default';
  return null;
}

export async function probeSandbox(deps: EngineSetupDeps): Promise<SandboxProbe> {
  const docker = await findTool(deps, 'docker');
  const env = setupEnv(deps);
  if (docker !== null) {
    for (const socket of dockerSockets(deps.home)) {
      if (!deps.exists(socket)) continue;
      const host = `unix://${socket}`;
      let version: string;
      try {
        version = await deps.exec(docker, ['--host', host, 'version', '--format', '{{.Server.Version}}'], { timeoutMs: SANDBOX_PROBE_TIMEOUT_MS, env });
      } catch {
        continue;
      }
      if (version.trim() === '') continue;
      let images = '';
      try {
        images = await deps.exec(docker, ['--host', host, 'image', 'ls', '--format', '{{.Repository}}:{{.Tag}}'], { timeoutMs: SANDBOX_PROBE_TIMEOUT_MS, env });
      } catch {
        images = '';
      }
      const present = images.split(/\r?\n/u).some(line => line.trim().startsWith(`${WORKER_IMAGE_REPOSITORY}:`));
      return { state: present ? 'ready' : 'image-missing', socket };
    }
  }
  const installed = (await colimaProfile(deps)) !== null || (await deps.isDirectory(DOCKER_APP));
  return { state: installed ? 'stopped' : 'not-installed', socket: null };
}

/** `<userData>/engine-preferences.json`, or the defaults (no planner, both key switches off) when missing or invalid. */
export function readPreferences(deps: Pick<EngineSetupDeps, 'userDataPath' | 'readText'>): EnginePreferences {
  const text = deps.readText(nodePath.join(deps.userDataPath, ENGINE_PREFERENCES_FILE));
  if (text === null) return DEFAULT_PREFERENCES;
  let value: unknown;
  try { value = JSON.parse(text); } catch { return DEFAULT_PREFERENCES; }
  if (!isRecord(value)) return DEFAULT_PREFERENCES;
  const planner = isPlanner(value.planner) ? value.planner : null;
  const keyUse: Record<string, unknown> = isRecord(value.keyUse) ? value.keyUse : {};
  // Only an explicit `true` turns a switch on.
  // A choice this build does not know (written by a newer one) reads as Off, not as "never chosen": that would hand
  // pictures back to the key switches, which can spend.
  const pictures = value.pictures === undefined || value.pictures === null ? undefined : isPictures(value.pictures) ? value.pictures : 'none';
  return { planner, keyUse: { openai: keyUse.openai === true, gemini: keyUse.gemini === true }, ...(pictures === undefined ? {} : { pictures }) };
}

export async function writePreferences(deps: Pick<EngineSetupDeps, 'userDataPath' | 'writeAtomic'>, preferences: EnginePreferences): Promise<void> {
  const text = `${JSON.stringify({ planner: preferences.planner, keyUse: { openai: preferences.keyUse.openai, gemini: preferences.keyUse.gemini }, ...(preferences.pictures === undefined ? {} : { pictures: preferences.pictures }) })}\n`;
  await deps.writeAtomic(nodePath.join(deps.userDataPath, ENGINE_PREFERENCES_FILE), text);
}

/**
 * Installed CLI planners, in default order, with their executables. claude is the newest copy, as `ai.run` uses: an old
 * one earlier on the list refuses flags the engine always sends. A version is asked only when several copies are
 * installed; if none answers, the first is kept.
 */
async function installedClis(deps: EngineSetupDeps): Promise<Array<{ planner: DesktopEnginePlanner; path: string }>> {
  const paths = candidatePaths(deps.home);
  const found: Array<{ planner: DesktopEnginePlanner; path: string }> = [];
  for (const [kind, planner] of CLI_PLANNERS) {
    const installed: string[] = [];
    for (const path of paths[kind]) {
      if (!await deps.canRunCli(path)) continue;
      installed.push(path);
      if (kind !== 'claude') break;
    }
    const newest = installed.length > 1 ? await newestExecutable({
      isSafe: deps.canRunCli,
      probe: (file, args, timeoutMs) => deps.exec(file, args, { timeoutMs, env: scrubbedEnvironment(deps.baseEnv ?? process.env, file) }),
    }, installed) : null;
    const path = newest?.path ?? installed[0];
    if (path !== undefined) found.push({ planner, path });
  }
  return found;
}

/** A planner may be chosen when it is installed (CLI) or has a stored key whose switch is on (key provider). */
export function plannerAvailable(planner: DesktopEnginePlanner, choices: readonly DesktopEnginePlanner[], keyUse: KeyUse): boolean {
  if (!choices.includes(planner)) return false;
  return isKeyProvider(planner) ? keyUse[planner] : true;
}

/**
 * The saved choice while available, else the first installed CLI (claude, codex, agy) in `signedIn` (sign-in
 * confirmed), else null. Never a key provider unless saved.
 */
export function choosePlanner(
  saved: DesktopEnginePlanner | null,
  choices: readonly DesktopEnginePlanner[],
  keyUse: KeyUse,
  signedIn: ReadonlySet<DesktopEnginePlanner>,
): DesktopEnginePlanner | null {
  if (saved !== null && plannerAvailable(saved, choices, keyUse)) return saved;
  for (const [, planner] of CLI_PLANNERS) if (choices.includes(planner) && signedIn.has(planner)) return planner;
  return null;
}

/**
 * What makes pictures at the next start: the saved choice while usable, null when a saved key, or agy, is not. With
 * nothing saved, the first provider the engine itself would pick from the allowed keys (Gemini before OpenAI, as
 * `defaultEngineImageService`), else null: an installed agy is never picked.
 */
export function choosePictures(saved: DesktopEnginePictures | undefined, stored: readonly DesktopKeyProvider[], keyUse: KeyUse, agyInstalled: boolean): DesktopEnginePictures | null {
  const usable = (provider: DesktopKeyProvider) => keyUse[provider] && stored.includes(provider);
  if (saved === 'agy') return agyInstalled ? saved : null;
  if (saved !== undefined) return !isKeyProvider(saved) || usable(saved) ? saved : null;
  return usable('gemini') ? 'gemini' : usable('openai') ? 'openai' : null;
}

/** The CLI planners whose sign-in the Accounts probe confirmed (`yes`); empty when there is no reader or it fails. */
async function confirmedSignIns(deps: Pick<EngineSetupDeps, 'cliSignIns'>): Promise<ReadonlySet<DesktopEnginePlanner>> {
  if (deps.cliSignIns === undefined) return NO_SIGN_INS;
  let list: DesktopAccountList;
  try { list = await deps.cliSignIns(); } catch { return NO_SIGN_INS; }
  const confirmed = new Set<DesktopEnginePlanner>();
  for (const [id, planner] of CLI_PLANNERS) {
    if (list.clis.some(cli => cli.id === id && cli.installed && cli.signedIn === 'yes')) confirmed.add(planner);
  }
  return confirmed;
}

async function storedKeys(keys: KeyReader): Promise<readonly DesktopKeyProvider[]> {
  try {
    return (await keys.list()).filter(isKeyProvider);
  } catch {
    // Encryption unavailable or an unreadable store: no key provider is offered.
    return [];
  }
}

/** The `engine.setup` reply, plus what a bundled start needs (socket, planner executable). */
export async function engineSetup(deps: EngineSetupDeps): Promise<SetupDetail> {
  const launch = resolveEngineLaunch(deps.userDataPath, deps.resourcesPath, deps.exists);
  const runtime: DesktopEngineSetup['runtime'] = launch === null ? 'missing' : launch.mode;
  const sandbox = await probeSandbox(deps);
  const clis = await installedClis(deps);
  const keyProviders = await storedKeys(deps.keys);
  const choices: DesktopEnginePlanner[] = [...clis.map(entry => entry.planner), ...DESKTOP_KEY_PROVIDERS.filter(provider => keyProviders.includes(provider))];
  const preferences = readPreferences(deps);
  const savedAvailable = preferences.planner !== null && plannerAvailable(preferences.planner, choices, preferences.keyUse);
  // The sign-in probes run only when an automatic pick is needed.
  const signedIn = savedAvailable ? NO_SIGN_INS : await confirmedSignIns(deps);
  const chosen = choosePlanner(preferences.planner, choices, preferences.keyUse, signedIn);
  const agy = clis.find(entry => entry.planner === 'agy-cli')?.path;
  const pictures = choosePictures(preferences.pictures, keyProviders, preferences.keyUse, agy !== undefined);
  const nativeModels = readModelsConfig({ userDataPath: deps.userDataPath, home: deps.home, readText: deps.readText }) === null ? 'not-configured' : 'configured';
  return {
    reply: {
      runtime,
      sandbox: sandbox.state,
      planner: { chosen, choices, saved: preferences.planner },
      pictures: {
        chosen: pictures,
        choices: [...DESKTOP_ENGINE_PICTURES],
        saved: preferences.pictures ?? null,
      },
      keyUse: { openai: preferences.keyUse.openai, gemini: preferences.keyUse.gemini },
      nativeModels,
    },
    socket: sandbox.socket,
    plannerExecutable: clis.find(entry => entry.planner === chosen)?.path ?? null,
    ...(pictures === 'agy' && chosen !== 'agy-cli' && agy !== undefined ? { picturesExecutable: agy } : {}),
    preferences,
  };
}

/** The bundled engine's settings file: exactly these keys, never a key value. */
export function engineSettingsFor(detail: SetupDetail, userDataPath: string): Record<string, string> | null {
  const planner = detail.reply.planner.chosen;
  if (planner === null) return null;
  const settings: Record<string, string> = { 'planner-provider': planner };
  if (!isKeyProvider(planner)) {
    if (detail.plannerExecutable === null) return null;
    settings['planner-executable'] = detail.plannerExecutable;
    settings['planner-executable-profile'] = 'installed';
  }
  settings.sandbox = 'optional';
  if (detail.socket !== null) settings['docker-socket'] = detail.socket;
  if (detail.reply.sandbox === 'ready') settings['qualified-python-tools'] = 'installed';
  // Only a saved choice names a provider; without one the engine picks from the keys it is given, as before.
  if (detail.preferences.pictures !== undefined) {
    settings['image-provider'] = detail.reply.pictures?.chosen ?? 'none';
    // The engine can also take keys from a session file on this computer; a choice made here is about this app's own keys.
    settings['credential-source'] = 'environment';
    // With another tool thinking, the engine has to be told which agy the person's choice is about.
    // Whatever this start was told, agy makes pictures only while this file still names it.
    if (detail.reply.pictures?.chosen === 'agy') settings['agy-image-choice-file'] = nodePath.join(userDataPath, ENGINE_PREFERENCES_FILE);
    if (detail.picturesExecutable !== undefined) settings['agy-image-executable'] = detail.picturesExecutable;
  }
  return settings;
}

/** Whether the next start may give this provider's key to the engine. */
function keyForStart(provider: DesktopKeyProvider, detail: SetupDetail): boolean {
  if (!detail.preferences.keyUse[provider]) return false;
  // No pictures choice yet: every switched-on key goes in, as before the choice existed.
  if (detail.preferences.pictures === undefined) return true;
  return detail.reply.planner.chosen === provider || detail.reply.pictures?.chosen === provider;
}

/**
 * Before each bundled start: writes `<userData>/engine-settings.json` and returns the key variables for the fork's
 * environment (`keyForStart`, and only a stored key). Null when there is no planner: no fork.
 */
export async function prepareBundledStart(deps: EngineSetupDeps): Promise<{ readonly env: Readonly<Record<string, string>>; readonly keys: readonly DesktopKeyProvider[]; readonly pictures: readonly DesktopPictureService[] } | null> {
  const detail = await engineSetup(deps);
  const settings = engineSettingsFor(detail, deps.userDataPath);
  if (settings === null) return null;
  const env: Record<string, string> = {};
  for (const provider of DESKTOP_KEY_PROVIDERS) {
    if (!keyForStart(provider, detail)) continue;
    let value: string | null;
    try { value = await deps.keys.get(provider); } catch { value = null; }
    if (value !== null && value !== '') env[ENGINE_KEY_ENV[provider]] = value;
  }
  // The key was listed but could not be read: pictures are off for this run rather than a provider with no key.
  const pictures = settings['image-provider'];
  if (isKeyProvider(pictures) && env[ENGINE_KEY_ENV[pictures]] === undefined) settings['image-provider'] = 'none';
  await deps.writeAtomic(nodePath.join(deps.userDataPath, ENGINE_SETTINGS_FILE), `${JSON.stringify(settings, null, 2)}\n`);
  const using = settings['image-provider'];
  // As the engine will read it: with nothing named it takes Gemini, then OpenAI, from the keys it is given; and an agy it
  // refuses at the start stays refused until the next one.
  const services: readonly DesktopPictureService[] = using === undefined ? (['gemini', 'openai'] as const).filter(provider => env[ENGINE_KEY_ENV[provider]] !== undefined)
    : isKeyProvider(using) ? [using] : using === 'agy' && await agyMakesPictures(deps) ? ['agy'] : [];
  return { env, keys: DESKTOP_KEY_PROVIDERS.filter(provider => env[ENGINE_KEY_ENV[provider]] !== undefined), pictures: services };
}

/**
 * The preferences after one request. A key switch belongs to a provider, not to a job, so this is where one job's yes is
 * kept from paying for the other:
 * - turning a provider on for one job drops the other job's old, switched-off choice of that provider;
 * - once a pictures choice is saved, a provider neither job uses is switched off.
 */
export function nextPreferences(current: EnginePreferences, request: DesktopEngineConfigure): EnginePreferences {
  const asked = request.keyUse;
  const keyUse = { ...current.keyUse, ...(asked === undefined ? {} : { [asked.provider]: asked.allowed }) };
  let planner = request.planner ?? current.planner;
  let pictures = request.pictures ?? current.pictures;
  const turnedOn = asked?.allowed === true && !current.keyUse[asked.provider] ? asked.provider : null;
  if (turnedOn !== null && request.pictures !== undefined && request.planner === undefined && planner === turnedOn) planner = null;
  if (turnedOn !== null && request.planner !== undefined && request.pictures === undefined && pictures === turnedOn) pictures = 'none';
  if (pictures !== undefined && (request.planner !== undefined || request.pictures !== undefined)) {
    for (const provider of DESKTOP_KEY_PROVIDERS) keyUse[provider] = keyUse[provider] && (planner === provider || pictures === provider);
  }
  return { planner, keyUse, ...(pictures === undefined ? {} : { pictures }) };
}

export type ConfigureResult = 'saved' | 'unavailable-planner' | 'unavailable-pictures';

/** Whether the installed agy is one the engine's image service accepts, as far as the app can tell: a compiled program of a tried version. */
async function agyMakesPictures(deps: EngineSetupDeps): Promise<boolean> {
  const path = (await installedClis(deps)).find(entry => entry.planner === 'agy-cli')?.path;
  if (path === undefined || !await deps.isNative?.(path)) return false;
  try {
    const answer = await deps.exec(path, ['--version'], { timeoutMs: SANDBOX_PROBE_TIMEOUT_MS, env: scrubbedEnvironment(deps.baseEnv ?? process.env, path) });
    return DESKTOP_AGY_IMAGE_VERSIONS.includes(answer.trim());
  } catch { return false; }
}

/** `engine.configure`: saves the planner, the pictures choice and/or a key switch in one write; used from the next start. */
export async function configureEngine(deps: EngineSetupDeps, request: DesktopEngineConfigure): Promise<ConfigureResult> {
  // The slow probes run outside the queue; only the read-then-write of the preferences file is serialised.
  const detail = request.planner === undefined ? null : await engineSetup(deps);
  const pictureKey = isKeyProvider(request.pictures) ? request.pictures : null;
  const agyRefused = request.pictures === 'agy' && !await agyMakesPictures(deps);
  const pictureKeyStored = pictureKey === null || (await storedKeys(deps.keys)).includes(pictureKey);
  const key = deps.userDataPath;
  const run = (configureQueue.get(key) ?? Promise.resolve()).then(async (): Promise<ConfigureResult> => {
    const next = nextPreferences(readPreferences(deps), request);
    if (request.planner !== undefined && detail !== null && !plannerAvailable(request.planner, detail.reply.planner.choices, next.keyUse)) return 'unavailable-planner';
    if (agyRefused) return 'unavailable-pictures';
    if (pictureKey !== null && (!pictureKeyStored || !next.keyUse[pictureKey])) return 'unavailable-pictures';
    await writePreferences(deps, next);
    return 'saved';
  });
  const tail = run.then(() => undefined, () => undefined);
  configureQueue.set(key, tail);
  void tail.then(() => { if (configureQueue.get(key) === tail) configureQueue.delete(key); });
  return run;
}

const configureQueue = new Map<string, Promise<void>>();

export type SandboxStartResult = 'already-running' | 'started-colima' | 'opened-docker' | 'start-failed' | 'unavailable';

export interface SandboxControl {
  /** One click: start what is installed (never create a profile, install or build anything). */
  start(): Promise<SandboxStartResult>;
  /** At quit, after the engine drained: stop colima only if this app started it. */
  stopIfStarted(): Promise<boolean>;
  /** The colima profile this app started, else null. */
  started(): string | null;
}

/** `colima status` exits 0 only for a running profile. */
async function colimaRunning(deps: EngineSetupDeps, colima: string, profile: string, env: Readonly<Record<string, string>>): Promise<boolean> {
  const args = profile === COLIMA_ENGINE_PROFILE ? ['status', '--profile', COLIMA_ENGINE_PROFILE] : ['status'];
  try {
    await deps.exec(colima, args, { timeoutMs: SANDBOX_PROBE_TIMEOUT_MS * 6, env });
    return true;
  } catch {
    return false;
  }
}

export function createSandboxControl(deps: EngineSetupDeps): SandboxControl {
  let startedProfile = null as string | null;
  return {
    started: () => startedProfile,
    async start() {
      const probe = await probeSandbox(deps);
      if (probe.socket !== null) return 'already-running';
      const env = setupEnv(deps);
      const colima = await findTool(deps, 'colima');
      const profile = colima === null ? null : await colimaProfile(deps);
      if (colima !== null && profile !== null) {
        // Already up (docker missing, probe timed out, containerd runtime without docker.sock): quit must not stop it.
        const wasUp = deps.exists(nodePath.join(deps.home, '.colima', profile, 'docker.sock'))
          || await colimaRunning(deps, colima, profile, env);
        const args = profile === COLIMA_ENGINE_PROFILE ? ['start', '--profile', COLIMA_ENGINE_PROFILE] : ['start'];
        try {
          await deps.exec(colima, args, { timeoutMs: SANDBOX_START_TIMEOUT_MS, env });
        } catch {
          return 'start-failed';
        }
        if (wasUp) return 'already-running';
        startedProfile = profile;
        return 'started-colima';
      }
      if (await deps.isDirectory(DOCKER_APP)) {
        try {
          await deps.exec('/usr/bin/open', ['-b', DOCKER_APP_BUNDLE_ID], { timeoutMs: SANDBOX_PROBE_TIMEOUT_MS * 6, env });
        } catch {
          return 'start-failed';
        }
        return 'opened-docker';
      }
      return 'unavailable';
    },
    async stopIfStarted() {
      if (startedProfile === null) return false;
      const colima = await findTool(deps, 'colima');
      if (colima === null) return false;
      const profile = startedProfile;
      startedProfile = null;
      try {
        await deps.exec(colima, ['stop', '--profile', profile], { timeoutMs: SANDBOX_STOP_TIMEOUT_MS, env: setupEnv(deps) });
        return true;
      } catch {
        return false;
      }
    },
  };
}

/** Real fs for the deps (exec and keys come from the section). */
export function nodeSetupFs(): Pick<EngineSetupDeps, 'exists' | 'isDirectory' | 'isExecutable' | 'canRunCli' | 'isNative' | 'readText'> {
  return {
    exists: path => nodeFs.existsSync(path),
    isDirectory: async (path) => {
      try { return (await nodeFs.promises.stat(path)).isDirectory(); } catch { return false; }
    },
    isExecutable: async (path) => {
      try {
        const info = await nodeFs.promises.stat(path);
        return isSafeExecutable({ isFile: info.isFile(), mode: info.mode });
      } catch {
        return false;
      }
    },
    canRunCli: async path => isSafeExecutable(await statCli(path)),
    isNative: isNativeProgram,
    readText: (path) => {
      try { return nodeFs.readFileSync(path, 'utf8'); } catch { return null; }
    },
  };
}
