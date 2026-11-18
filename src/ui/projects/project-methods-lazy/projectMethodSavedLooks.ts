import { readProjectMethods } from '@/lib/automation/generalImage/methodLibrary';
import { installedLocalMethodCatalog, localMethodCapabilitiesMatch } from '@/lib/automation/generalImage/methodLocalCompatibility';
import type { MethodSampleProof } from '@/lib/automation/generalImage/methodSampleProof';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';

export interface SavedProjectMethod {
  readonly methodId: string;
  readonly name: string;
  readonly versions: readonly { readonly version: GeneralImageMethodVersion; readonly proof: MethodSampleProof; readonly stale: boolean }[];
}

export async function readSavedProjectMethods(projectId: string): Promise<{ readonly methods: readonly SavedProjectMethod[] } | null> {
  const list = await readProjectMethods(projectId);
  if (list.status === 'empty') return { methods: [] };
  if (list.status !== 'ready') return null;
  const catalog = await installedLocalMethodCatalog();
  const groups = new Map<string, SavedProjectMethod['versions'][number][]>();
  for (const version of list.methods) {
    if (version.definition.schema !== 'general-image-method-v6') continue;
    const proof = list.evidence.find(e => e.methodId === version.methodId && e.contentDigest === version.contentDigest)?.summary.sampleProof;
    if (!proof) continue;
    const entry = { version, proof, stale: !localMethodCapabilitiesMatch(version.definition.artifact, catalog) };
    const group = groups.get(version.methodId);
    if (group) group.push(entry);
    else groups.set(version.methodId, [entry]);
  }
  const methods = [...groups.entries()].map(([methodId, versions]) => {
    versions.sort((a, b) => a.version.version - b.version.version);
    return { methodId, name: versions.at(-1)!.version.definition.name, versions };
  }).sort((a, b) => a.name.localeCompare(b.name));
  return { methods };
}
