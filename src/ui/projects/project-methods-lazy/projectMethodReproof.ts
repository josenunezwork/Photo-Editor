import { resolveLocalMethodInvocation } from '@/lib/automation/generalImage/methodInvocation';
import {
  computeInstalledCapabilityRuntimeDigest,
  installedLocalMethodCatalog,
  SUPPORTED_METHOD_CAPABILITY_STD_REVISIONS,
} from '@/lib/automation/generalImage/methodLocalCompatibility';
import { parseStoredGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import {
  buildMethodCapabilityBinding,
  verifyMethodCapabilityBindingDigests,
} from '@/lib/automation/generalImage/methodRecipeProtocol';
import type { SavedCapability } from '@/lib/automation/generalImage/capability/capabilityProof';
import type { StoredCapabilityVerificationBundle } from '@/lib/automation/generalImage/methodLibrary';
import type { GeneralImageMethodCapabilityBinding } from '@/lib/automation/generalImage/methodRecipeTypes';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { successorProjectMethod } from './projectMethodFlow';
import { HAND_BUILT_LOGOS_DEFAULT, HAND_BUILT_MAX_ENLARGEMENT_DEFAULT, handBuiltSettingsOf, newProjectMethodVersion, type HandBuiltMethodSettings } from './projectMethodHandBuilt';
import type { SavedProjectMethod, SavedProjectMethodVersion } from './projectMethodSavedLooks';

export interface PreparedProjectLookReproof {
  readonly settings: HandBuiltMethodSettings;
  readonly next: GeneralImageMethodVersion | null;
  readonly existing?: SavedProjectMethodVersion;
  readonly capabilityProofs?: Readonly<Record<string, SavedCapability>>;
  readonly capabilityVerificationBundles?: Readonly<Record<string, StoredCapabilityVerificationBundle>>;
}

async function rebindCapabilitiesForInstalledRuntime(
  capabilities: readonly GeneralImageMethodCapabilityBinding[] | undefined,
): Promise<readonly GeneralImageMethodCapabilityBinding[] | null | undefined> {
  if (!capabilities?.length) return undefined;
  const installedRuntimeDigest = await computeInstalledCapabilityRuntimeDigest();
  const rebound: GeneralImageMethodCapabilityBinding[] = [];
  for (const binding of capabilities) {
    if (binding.runtime !== 'capability-js-v1'
      || !(SUPPORTED_METHOD_CAPABILITY_STD_REVISIONS as readonly string[]).includes(binding.stdRevision)
      || !await verifyMethodCapabilityBindingDigests(binding)) {
      return null;
    }
    if (binding.runtimeDigest === installedRuntimeDigest) {
      rebound.push(binding);
    } else {
      const { contentDigest: _oldContentDigest, sourceDigest: _oldSourceDigest, ...rest } = binding;
      rebound.push(await buildMethodCapabilityBinding({
        ...rest,
        runtimeDigest: installedRuntimeDigest,
      }));
    }
  }
  return rebound;
}

export async function prepareProjectLookReproof(
  method: SavedProjectMethod,
  entry: SavedProjectMethod['versions'][number],
): Promise<PreparedProjectLookReproof | null> {
  const { version, proof } = entry;
  const saved = version.definition;
  if (saved.schema !== 'general-image-method-v6') return null;
  const { artifact } = saved;
  const definition = parseStoredGeneralImageMethodDefinition({ ...saved, name: method.name, parameters: saved.parameters.map(parameter => ({
    ...parameter, default: proof.parameters[parameter.name] ?? parameter.default,
  })) });
  if (!definition) return null;
  const rawSettings = handBuiltSettingsOf({ ...version, definition });
  if (!rawSettings) return null;
  const settings = {
    ...rawSettings,
    logos: rawSettings.logos ?? HAND_BUILT_LOGOS_DEFAULT,
    maxEnlargement: rawSettings.maxEnlargement ?? HAND_BUILT_MAX_ENLARGEMENT_DEFAULT,
  };
  const catalog = await installedLocalMethodCatalog();
  const withIdentity = <T extends { revision: string; digest: string }>(step: T, identity: Pick<T, 'revision' | 'digest'> | undefined) =>
    identity?.revision === step.revision ? { ...step, digest: identity.digest } : null;
  const helpers = artifact.helpers.map(step => withIdentity(step, catalog.helpers.find(current => current.op === step.op)));
  const checks = artifact.checks.map(step => withIdentity(step, catalog.checks.find(current => current.metric === step.metric)));
  const capabilities = await rebindCapabilitiesForInstalledRuntime(artifact.capabilities);
  const capabilityMeta = {
    ...(entry.capabilityProofs ? { capabilityProofs: entry.capabilityProofs } : {}),
    ...(entry.capabilityVerificationBundles ? { capabilityVerificationBundles: entry.capabilityVerificationBundles } : {}),
  };
  // Browser source intake cannot supply reference evidence. Rebinding cannot recreate an unavailable operation.
  if (artifact.targetProfile.tone.mode === 'reference' || artifact.capabilityRevision !== catalog.revision
    || helpers.some(step => !step) || checks.some(step => !step) || capabilities === null) return { settings, next: null, ...capabilityMeta };
  const invocation = await resolveLocalMethodInvocation({
    ...definition,
    artifact: {
      ...artifact,
      helpers,
      checks,
      logos: artifact.logos ?? HAND_BUILT_LOGOS_DEFAULT,
      maxEnlargement: artifact.maxEnlargement ?? HAND_BUILT_MAX_ENLARGEMENT_DEFAULT,
      ...(capabilities !== undefined ? { capabilities } : {}),
    },
  }).catch(() => null);
  if (!invocation) return { settings, next: null, ...capabilityMeta };
  const latest = method.versions.at(-1)!;
  const history = method.versions.map(item => item.version);
  const draft = await newProjectMethodVersion(invocation.method, version.provenance.model);
  const existing = method.versions.find(item => !item.stale && item.version.contentDigest === draft.contentDigest);
  if (existing) return { settings, next: null, existing, ...capabilityMeta };
  const next: GeneralImageMethodVersion | null = await successorProjectMethod(latest.version, history, draft);
  return { settings, next, ...capabilityMeta };
}
