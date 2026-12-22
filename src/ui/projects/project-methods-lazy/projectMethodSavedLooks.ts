import type { SavedCapability } from '@/lib/automation/generalImage/capability/capabilityProof';
import { readProjectMethods, type StoredCapabilityVerificationBundle } from '@/lib/automation/generalImage/methodLibrary';
import { installedLocalMethodCatalog, localMethodCapabilitiesMatch } from '@/lib/automation/generalImage/methodLocalCompatibility';
import { lookHasUnreadableVersion } from '@/lib/automation/generalImage/methodUnavailable';
import type { MethodSampleProof } from '@/lib/automation/generalImage/methodSampleProof';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';

export interface SavedProjectMethodVersion {
  readonly version: GeneralImageMethodVersion;
  readonly proof: MethodSampleProof;
  readonly stale: boolean;
  readonly sourceProjectName?: string;
  readonly samplePreviewDataUrl?: string;
  readonly markLearningDocumentIds?: readonly string[];
  readonly provedWithLearnedMarks?: true;
  readonly capabilityProofs?: Readonly<Record<string, SavedCapability>>;
  readonly capabilityVerificationBundles?: Readonly<Record<string, StoredCapabilityVerificationBundle>>;
  readonly savedAt?: number;
  readonly capabilityUpdatedAt?: Readonly<Record<string, number>>;
}

export interface SavedProjectMethod {
  readonly methodId: string;
  readonly name: string;
  readonly sourceProjectName?: string;
  readonly versions: readonly SavedProjectMethodVersion[];
}

/**
 * Whether the look was deleted from the project. Asked again just before a run is submitted: reading its photos can take
 * minutes, and another tab may have deleted it. A library that cannot be read answers false; Keep checks again.
 */
export async function savedLookDeleted(projectId: string, methodId: string): Promise<boolean> {
  const list = await readProjectMethods(projectId);
  return list.status === 'ready' && !lookHasUnreadableVersion(list, methodId) && !list.methods.some(version => version.methodId === methodId);
}

/**
 * The project's saved looks, each with its readable versions; null when none of them could be read. A look with a
 * version that could not be read is left out whole and named in `unreadableMethodIds`: that version may be its newest,
 * and a run on an older one would undo the person's change without a word.
 */
export async function readSavedProjectMethods(projectId: string): Promise<{
  readonly methods: readonly SavedProjectMethod[];
  readonly unavailableCount?: number;
  readonly unreadableMethodIds?: readonly string[];
} | null> {
  const list = await readProjectMethods(projectId);
  if (list.status === 'empty') return { methods: [] };
  if (list.status !== 'ready') return null;
  const catalog = await installedLocalMethodCatalog();
  const groups = new Map<string, SavedProjectMethodVersion[]>();
  for (const version of list.methods) {
    if (version.definition.schema !== 'general-image-method-v6' || lookHasUnreadableVersion(list, version.methodId)) continue;
    const evidenceSummary = list.evidence.find(e => e.methodId === version.methodId && e.contentDigest === version.contentDigest)?.summary;
    const proof = evidenceSummary?.sampleProof;
    if (!proof) continue;
    const meta = list.recipeMeta?.find(item => item.methodId === version.methodId && item.contentDigest === version.contentDigest);
    const entry: SavedProjectMethodVersion = {
      version,
      proof,
      stale: !localMethodCapabilitiesMatch(version.definition.artifact, catalog),
      ...(meta?.sourceProjectName ? { sourceProjectName: meta.sourceProjectName } : {}),
      ...(meta?.samplePreviewDataUrl ? { samplePreviewDataUrl: meta.samplePreviewDataUrl } : {}),
      ...(meta?.markLearningDocumentIds?.length ? { markLearningDocumentIds: meta.markLearningDocumentIds } : {}),
      ...(meta?.provedWithLearnedMarks ? { provedWithLearnedMarks: true } : {}),
      ...(evidenceSummary?.capabilityProofs ? { capabilityProofs: evidenceSummary.capabilityProofs } : {}),
      ...(meta?.capabilityVerificationBundles ? { capabilityVerificationBundles: meta.capabilityVerificationBundles } : {}),
      ...(meta?.savedAt !== undefined ? { savedAt: meta.savedAt } : {}),
      ...(meta?.capabilityUpdatedAt ? { capabilityUpdatedAt: meta.capabilityUpdatedAt } : {}),
    };
    const group = groups.get(version.methodId);
    if (group) group.push(entry);
    else groups.set(version.methodId, [entry]);
  }
  const methods = [...groups.entries()].map(([methodId, versions]) => {
    versions.sort((a, b) => a.version.version - b.version.version);
    const sourceProjectName = [...versions].reverse().find(entry => entry.sourceProjectName)?.sourceProjectName;
    return {
      methodId,
      name: versions.at(-1)!.version.definition.name,
      ...(sourceProjectName ? { sourceProjectName } : {}),
      versions,
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
  const unavailableCount = list.unavailableMethods?.length ?? 0;
  return {
    methods,
    ...(unavailableCount ? { unavailableCount } : {}),
    ...(list.unreadableMethodIds ? { unreadableMethodIds: list.unreadableMethodIds } : {}),
  };
}
