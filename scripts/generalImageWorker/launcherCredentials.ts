import { lstat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { isRecord } from '@/lib/guards';
import { generalImagePlannerUsesCli, type GeneralImageLauncherBackendConfiguration } from './launcherBackend';

export type GeneralImageCredentialSource = 'environment' | 'photo-editor-session';
type CredentialAlias = 'openai' | 'gemini';
type ProviderEnvironment = Readonly<{ OPENAI_API_KEY?: string; GEMINI_API_KEY?: string; GOOGLE_API_KEY?: string }>;
type LauncherEnvironment = ProviderEnvironment & Readonly<{ NODE_DEBUG?: string; NODE_DEBUG_NATIVE?: string; NODE_OPTIONS?: string }>;

export const launcherCredentialErrors = {
  source: 'Invalid --credential-source value; select environment or photo-editor-session.',
  diagnostics: 'Photo Editor session credentials require NODE_DEBUG, NODE_DEBUG_NATIVE, and NODE_OPTIONS to be unset before starting the worker.',
  protocol: 'Photo Editor session credentials require an installed ready-only-v1 cache client. This installation cannot guarantee cache-only access; no credential lookup or fallback was attempted.',
  unavailable: 'Photo Editor session credentials are unavailable or invalid. Configure the installed local login-session cache for the photo-editor profile before starting the worker; no environment or shared-profile fallback is used.',
} as const;

/** The source `--credential-source` names, or null when the flag is absent and the default decides. */
export function generalImageLauncherCredentialSource(args: readonly string[]): GeneralImageCredentialSource | null {
  const indices = args.flatMap((value, index) => value === '--credential-source' ? [index] : []);
  if (!indices.length) return null;
  const value = args[indices[0] + 1];
  if (indices.length !== 1 || value !== 'environment' && value !== 'photo-editor-session') throw new Error(launcherCredentialErrors.source);
  return value;
}

/**
 * The source a run uses. An explicit flag wins. Without one, the photo-editor session is the default whenever its
 * installed client passes the install checks and speaks the cache-only protocol: a shell that sourced the shared-profile
 * loader can still hold that profile's keys, and the default must not hand them to the engine. Otherwise, and whenever
 * a Node diagnostics variable is set (the session refuses those), the default stays the environment as before.
 */
export async function resolveGeneralImageLauncherCredentialSource(
  args: readonly string[],
  environment: LauncherEnvironment,
  sessionInstalled: () => Promise<boolean> = photoEditorSessionInstalled,
): Promise<GeneralImageCredentialSource> {
  const explicit = generalImageLauncherCredentialSource(args);
  if (explicit !== null) return explicit;
  if (environment.NODE_DEBUG !== undefined || environment.NODE_DEBUG_NATIVE !== undefined || environment.NODE_OPTIONS !== undefined) return 'environment';
  return await sessionInstalled().catch(() => false) ? 'photo-editor-session' : 'environment';
}

/** Whether the installed session client passes the install checks and the protocol check. Requests no credential. */
export async function photoEditorSessionInstalled(loadClient: () => Promise<unknown> = loadInstalledSessionClient): Promise<boolean> {
  try { return isCacheOnlyClient(await loadClient()); }
  catch { return false; }
}

// The legacy get API can start Keychain access; a separate versioned method must refuse cold and pending entries atomically.
function isCacheOnlyClient(client: unknown): client is { getCachedSessionCredentials: (request: unknown) => unknown } {
  return isRecord(client) && client.SESSION_CACHE_ONLY_PROTOCOL === 'ready-only-v1' && typeof client.getCachedSessionCredentials === 'function';
}

async function loadInstalledSessionClient(): Promise<unknown> {
  const uid = process.getuid?.();
  if (uid === undefined) throw new CredentialCheckFailure('install-metadata');
  const home = homedir();
  const directory = join(home, '.config', 'ai-keys', 'session');
  const paths = [home, join(home, '.config'), join(home, '.config', 'ai-keys'), directory];
  const metadata = (path: string) => lstat(path).catch(() => { throw new CredentialCheckFailure('install-metadata'); });
  for (const path of paths) {
    const stat = await metadata(path);
    if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== uid || (stat.mode & 0o022) !== 0) throw new CredentialCheckFailure('install-metadata');
  }
  // client.mjs imports these fixed siblings; validating only the entry would leave its dependencies replaceable.
  for (const name of ['client.mjs', 'server.mjs', 'credentials.mjs']) {
    const stat = await metadata(join(directory, name));
    if (!stat.isFile() || stat.isSymbolicLink() || stat.uid !== uid || (stat.mode & 0o022) !== 0) throw new CredentialCheckFailure('install-metadata');
  }
  // Node's own loader, not `import()`: under vite-node (`npm run engine`) a dynamic import is routed through the Vite
  // module runner, which cannot load a file outside the project and made every session start report "unavailable".
  try { return createRequire(import.meta.url)(join(directory, 'client.mjs')) as unknown; }
  catch { throw new CredentialCheckFailure('client-import'); }
}

/** Which check refused, never what it read: the failure names a step so a refusal can be diagnosed without credentials. */
type CredentialCheck = 'install-metadata' | 'client-import' | 'cache-lookup' | 'response-shape';
class CredentialCheckFailure extends Error { constructor(readonly check: CredentialCheck) { super(check); } }
function unavailable(check: CredentialCheck): Error { return new Error(`${launcherCredentialErrors.unavailable} (failed check: ${check})`); }

/** Session selection never consults inherited provider keys; the returned object belongs only to the Node backend. */
export async function generalImageLauncherCredentials(
  source: GeneralImageCredentialSource,
  configuration: GeneralImageLauncherBackendConfiguration,
  environment: LauncherEnvironment,
  loadClient: () => Promise<unknown> = loadInstalledSessionClient,
): Promise<ProviderEnvironment> {
  if (source === 'environment') return environment;
  if (source !== 'photo-editor-session') throw new Error(launcherCredentialErrors.source);
  if (environment.NODE_DEBUG !== undefined || environment.NODE_DEBUG_NATIVE !== undefined || environment.NODE_OPTIONS !== undefined) throw new Error(launcherCredentialErrors.diagnostics);
  // A CLI planner or critic signs in on its own; only API model providers and an enabled image service name a credential.
  const aliases: CredentialAlias[] = generalImagePlannerUsesCli(configuration.plannerProvider) ? [] : [configuration.plannerProvider];
  if (configuration.criticProvider && !generalImagePlannerUsesCli(configuration.criticProvider) && !aliases.includes(configuration.criticProvider)) {
    aliases.push(configuration.criticProvider);
  }
  if (configuration.imageCost !== null) {
    for (const provider of configuration.imageProviders ?? [configuration.imageProvider]) {
      // agy signs in on its own, like a CLI planner.
      if (provider !== 'agy' && !aliases.includes(provider)) aliases.push(provider);
    }
  }
  if (aliases.length === 0) return Object.freeze({});
  const protocolError = new Error(launcherCredentialErrors.protocol);
  try {
    const client = await loadClient();
    if (!isCacheOnlyClient(client)) throw protocolError;
    const values: unknown = await Promise.resolve().then(() => client.getCachedSessionCredentials({ profile: 'photo-editor', aliases }))
      .catch(() => { throw new CredentialCheckFailure('cache-lookup'); });
    if (!isRecord(values) || Object.keys(values).length !== aliases.length) throw new CredentialCheckFailure('response-shape');
    const result: { OPENAI_API_KEY?: string; GEMINI_API_KEY?: string } = {};
    for (const alias of aliases) {
      const descriptor = Object.getOwnPropertyDescriptor(values, alias);
      const value: unknown = descriptor && 'value' in descriptor ? descriptor.value : undefined;
      if (typeof value !== 'string' || !value.trim() || value !== value.trim() || Buffer.byteLength(value) > 16_384 || /[\x00-\x20\x7f]/.test(value)) throw new CredentialCheckFailure('response-shape');
      if (alias === 'openai') result.OPENAI_API_KEY = value;
      else result.GEMINI_API_KEY = value;
    }
    return Object.freeze(result);
  } catch (error) {
    if (error === protocolError) throw protocolError;
    throw unavailable(error instanceof CredentialCheckFailure ? error.check : 'client-import');
  }
}
