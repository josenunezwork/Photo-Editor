/** The person's Antigravity for Ask's jobs in steps. Only the launcher makes it, so that the engine alone, and the stand-in for tests, reach no provider. */
import { createAgyImageService, type AgyImageService } from './agyImageService';
import type { GeneralImageLauncherBackendConfiguration } from './launcherBackend';

/** The person's agy where it is chosen for pictures, by the same file and the same approval as the engine's other pictures; else null. */
export function agyOfEngine({ agyImageChoiceFile, agyImageExecutable, agyImageExecutableProfile, criticExecutable, criticExecutableProfile, criticProvider, imageCost, imageProvider, imageProviders, plannerExecutable, plannerExecutableProfile, plannerProvider }: GeneralImageLauncherBackendConfiguration): AgyImageService | null {
  if (imageCost === null || !(imageProviders ?? [imageProvider]).includes('agy')) return null;
  const [path, approved] = agyImageExecutable !== undefined ? [agyImageExecutable, agyImageExecutableProfile] : plannerProvider === 'agy-cli' ? [plannerExecutable, plannerExecutableProfile] : criticProvider === 'agy-cli' ? [criticExecutable, criticExecutableProfile] : [];
  return createAgyImageService({
    ...(path ? { executablePath: path } : {}),
    ...(approved ? { executableProfile: { version: 'approved at launch', versionLine: approved.versionLine ?? '', bytes: approved.bytes, sha256: approved.sha256 } } : {}),
    ...(agyImageChoiceFile === undefined ? {} : { choiceFile: agyImageChoiceFile }),
  });
}
