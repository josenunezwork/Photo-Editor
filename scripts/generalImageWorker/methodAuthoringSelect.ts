import type { GeneralImageLauncherBackendConfiguration } from './launcherBackend';
import type { MethodAuthorTransport } from './methodAuthoring';

type MethodAuthorConfiguration = Pick<GeneralImageLauncherBackendConfiguration,
  'plannerProvider' | 'plannerExecutable' | 'plannerExecutableProfile' | 'model' | 'modelServiceTier'>;

/**
 * The look author follows the engine's planner, as the capability author does: the configured provider, executable
 * and model are the ones the person set for the engine. A planner with no author here leaves authoring unavailable.
 */
export async function createConfiguredMethodAuthor(configuration: MethodAuthorConfiguration, environment: { readonly OPENAI_API_KEY?: string }): Promise<MethodAuthorTransport | undefined> {
  const provider = configuration.plannerProvider;
  if (provider === 'openai') {
    if (!environment.OPENAI_API_KEY) return undefined;
    return (await import('./methodAuthoringProvider')).createOpenAIMethodAuthor({ key: environment.OPENAI_API_KEY });
  }
  if (provider !== 'codex-cli' && provider !== 'agy-cli') return undefined;
  const profile = configuration.plannerExecutableProfile;
  const executable = {
    ...(configuration.plannerExecutable ? { executablePath: configuration.plannerExecutable } : {}),
    ...(profile && profile.versionLine ? { executableProfile: { version: 'custom', versionLine: profile.versionLine, bytes: profile.bytes, sha256: profile.sha256 } } : {}),
    ...(configuration.model ? { model: configuration.model } : {}),
  };
  const { createAgyCliMethodAuthor, createCodexCliMethodAuthor } = await import('./methodAuthoringSubscriptionProvider');
  return provider === 'agy-cli' ? createAgyCliMethodAuthor(executable)
    : createCodexCliMethodAuthor({ ...executable, ...(configuration.modelServiceTier ? { serviceTier: configuration.modelServiceTier } : {}) });
}
