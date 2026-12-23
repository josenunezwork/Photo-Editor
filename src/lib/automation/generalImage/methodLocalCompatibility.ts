import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { isRecord } from '@/lib/guards';
import {
  CAPABILITY_RUNTIME_FILE_DIGESTS,
  CAPABILITY_RUNTIME_SOURCE_FILES,
} from './capability/capabilityRuntimeManifest';
import {
  loadLegacyLocalMethodCatalog, loadRetainedLocalMethodCatalogs, localMethodCatalog, localMethodCatalogMatches,
  matchesLegacyLocalMethodCatalog, retainedLocalMethodCatalog,
} from './methodLocalCatalog';
import { MAX_METHOD_CAPABILITIES } from './methodRecipeTypes';

export const LOCAL_CAPABILITY_MISMATCH = 'local-capability-mismatch';
export const SUPPORTED_METHOD_CAPABILITY_STD_REVISIONS = Object.freeze([
  'capability-std-v1',
  'capability-std-v2',
] as const);
export type LocalMethodCatalog = Awaited<ReturnType<typeof localMethodCatalog>>;

const CAPABILITY_RUNTIME_DIGEST_JSON_BUDGET = Object.freeze({
  maxDepth: 10,
  maxNodes: 300_000,
  maxStringCodeUnits: 48_000,
  maxUtf8Bytes: 256 * 1024,
});
const SHA256_HEX = /^[a-f0-9]{64}$/;

/**
 * Computes the exact `capability-runtime-v2` digest over the manifest file hashes without statically
 * pulling the heavy compiler, std, or sandbox runtime into the boot graph.
 */
export async function computeInstalledCapabilityRuntimeDigest(
  fileDigests: Readonly<Record<string, string>> = CAPABILITY_RUNTIME_FILE_DIGESTS,
): Promise<string> {
  const files: Record<string, string> = {};
  for (const relPath of CAPABILITY_RUNTIME_SOURCE_FILES) {
    const digest = fileDigests[relPath];
    if (typeof digest !== 'string' || !SHA256_HEX.test(digest)) {
      throw new Error(`Missing or invalid runtime source digest for '${relPath}'.`);
    }
    files[relPath] = digest;
  }
  const payload = canonicalStableJson(
    {
      schema: 'capability-runtime-source-digest-v2',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      files,
    },
    CAPABILITY_RUNTIME_DIGEST_JSON_BUDGET,
  );
  return sha256Text(payload, { domain: 'capability-runtime-v2' });
}

const catalogCapabilityRuntimeDigests = new WeakMap<LocalMethodCatalog, string>();
let cachedCapabilityRuntimeDigest: string | null = null;
let installed: Promise<LocalMethodCatalog> | undefined;

export function installedLocalMethodCatalog(): Promise<LocalMethodCatalog> {
  return installed ??= Promise.all([
    localMethodCatalog(),
    computeInstalledCapabilityRuntimeDigest(),
    loadLegacyLocalMethodCatalog(),
    loadRetainedLocalMethodCatalogs(),
  ]).then(([catalog, runtimeDigest]) => {
    cachedCapabilityRuntimeDigest = runtimeDigest;
    catalogCapabilityRuntimeDigests.set(catalog, runtimeDigest);
    return catalog;
  }).catch(error => {
    installed = undefined;
    throw error;
  });
}

/**
 * The catalog a Look's proof is bound to, or null when code one of its own steps depends on has changed and the Look must
 * be proven on samples again. After the split a proof binds only the Look's own steps, so code it never runs cannot stale it.
 */
export async function localMethodCatalogForArtifact(artifact: unknown): Promise<LocalMethodCatalog | null> {
  const [current, legacy] = await Promise.all([localMethodCatalog(), loadLegacyLocalMethodCatalog(), loadRetainedLocalMethodCatalogs()]);
  const retained = retainedLocalMethodCatalog(artifact, current);
  if (retained) return retained;
  if (localMethodCatalogMatches(artifact, current)) {
    const { helpers, checks } = artifact as Pick<LocalMethodCatalog, 'helpers' | 'checks'>;
    return { ...current,
      helpers: current.helpers.filter(({ op }) => helpers.some(step => step.op === op)),
      checks: current.checks.filter(({ metric }) => checks.some(step => step.metric === metric)) };
  }
  return matchesLegacyLocalMethodCatalog(artifact) ? legacy : null;
}

function capabilityBindingsMatch(
  capabilities: unknown,
  catalog: LocalMethodCatalog,
  expectedRuntimeDigestOverride?: string,
): boolean {
  if (capabilities === undefined) return true;
  if (!Array.isArray(capabilities) || capabilities.length === 0 || capabilities.length > MAX_METHOD_CAPABILITIES) {
    return false;
  }
  const expectedRuntimeDigest = expectedRuntimeDigestOverride
    ?? catalogCapabilityRuntimeDigests.get(catalog)
    ?? cachedCapabilityRuntimeDigest;
  if (!expectedRuntimeDigest || !SHA256_HEX.test(expectedRuntimeDigest)) return false;
  return capabilities.every(entry => isRecord(entry)
    && entry.runtime === 'capability-js-v1'
    && typeof entry.stdRevision === 'string'
    && (SUPPORTED_METHOD_CAPABILITY_STD_REVISIONS as readonly string[]).includes(entry.stdRevision)
    && entry.runtimeDigest === expectedRuntimeDigest);
}

/** Compares the identities the pixel runner requires, without opening photos or loading an inference runtime. */
export function localMethodCapabilitiesMatch(
  artifact: unknown,
  catalog: LocalMethodCatalog,
  expectedCapabilityRuntimeDigest?: string,
): boolean {
  return isRecord(artifact) && (localMethodCatalogMatches(artifact, catalog)
    || retainedLocalMethodCatalog(artifact, catalog) !== null || matchesLegacyLocalMethodCatalog(artifact))
    && capabilityBindingsMatch(artifact.capabilities, catalog, expectedCapabilityRuntimeDigest);
}
