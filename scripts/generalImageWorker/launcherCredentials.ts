import { lstat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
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

export function generalImageLauncherCredentialSource(args: readonly string[]): GeneralImageCredentialSource {
  const indices = args.flatMap((value, index) => value === '--credential-source' ? [index] : []);
  if (!indices.length) return 'environment';
  const value = args[indices[0] + 1];
  if (indices.length !== 1 || value !== 'environment' && value !== 'photo-editor-session') throw new Error(launcherCredentialErrors.source);
  return value;
}

async function loadInstalledSessionClient(): Promise<unknown> {
  const uid = process.getuid?.();
  if (uid === undefined) throw new Error(launcherCredentialErrors.unavailable);
  const home = homedir();
  const directory = join(home, '.config', 'ai-keys', 'session');
  const paths = [home, join(home, '.config'), join(home, '.config', 'ai-keys'), directory];
  for (const path of paths) {
    const stat = await lstat(path);
    if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== uid || (stat.mode & 0o022) !== 0) throw new Error(launcherCredentialErrors.unavailable);
  }
  // client.mjs imports these fixed siblings; validating only the entry would leave its dependencies replaceable.
  for (const name of ['client.mjs', 'server.mjs', 'credentials.mjs']) {
    const stat = await lstat(join(directory, name));
    if (!stat.isFile() || stat.isSymbolicLink() || stat.uid !== uid || (stat.mode & 0o022) !== 0) throw new Error(launcherCredentialErrors.unavailable);
  }
  return import(pathToFileURL(join(directory, 'client.mjs')).href);
}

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
  // A CLI planner signs in on its own; only an API planner and an enabled image service name a credential.
  const aliases: CredentialAlias[] = generalImagePlannerUsesCli(configuration.plannerProvider) ? [] : [configuration.plannerProvider];
  if (aliases.length === 0 && configuration.imageCost === null) return Object.freeze({});
  if (configuration.imageCost !== null && !aliases.includes(configuration.imageProvider)) aliases.push(configuration.imageProvider);
  const protocolError = new Error(launcherCredentialErrors.protocol);
  try {
    const client = await loadClient();
    // The legacy get API can start Keychain access; a separate versioned method must refuse cold and pending entries atomically.
    if (!isRecord(client) || client.SESSION_CACHE_ONLY_PROTOCOL !== 'ready-only-v1' || typeof client.getCachedSessionCredentials !== 'function') throw protocolError;
    const values: unknown = await client.getCachedSessionCredentials({ profile: 'photo-editor', aliases });
    if (!isRecord(values) || Object.keys(values).length !== aliases.length) throw new Error();
    const result: { OPENAI_API_KEY?: string; GEMINI_API_KEY?: string } = {};
    for (const alias of aliases) {
      const descriptor = Object.getOwnPropertyDescriptor(values, alias);
      const value: unknown = descriptor && 'value' in descriptor ? descriptor.value : undefined;
      if (typeof value !== 'string' || !value.trim() || value !== value.trim() || Buffer.byteLength(value) > 16_384 || /[\x00-\x20\x7f]/.test(value)) throw new Error();
      if (alias === 'openai') result.OPENAI_API_KEY = value;
      else result.GEMINI_API_KEY = value;
    }
    return Object.freeze(result);
  } catch (error) {
    if (error === protocolError) throw protocolError;
    throw new Error(launcherCredentialErrors.unavailable);
  }
}
