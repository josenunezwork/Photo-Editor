import { isRecord } from '@/lib/guards';
import { localMethodCatalog } from './methodLocalCatalog';

export const LOCAL_CAPABILITY_MISMATCH = 'local-capability-mismatch';
export type LocalMethodCatalog = Awaited<ReturnType<typeof localMethodCatalog>>;

let installed: Promise<LocalMethodCatalog> | undefined;
export function installedLocalMethodCatalog(): Promise<LocalMethodCatalog> {
  return installed ??= localMethodCatalog().catch(error => {
    installed = undefined;
    throw error;
  });
}

/** Compares the identities the pixel runner requires, without opening photos or loading an inference runtime. */
export function localMethodCapabilitiesMatch(artifact: unknown, catalog: LocalMethodCatalog): boolean {
  return isRecord(artifact) && artifact.capabilityRevision === catalog.revision
    && Array.isArray(artifact.helpers) && artifact.helpers.every(helper => isRecord(helper)
      && catalog.helpers.some(current => current.op === helper.op && current.revision === helper.revision && current.digest === helper.digest))
    && Array.isArray(artifact.checks) && artifact.checks.every(check => isRecord(check)
      && catalog.checks.some(current => current.metric === check.metric && current.revision === check.revision && current.digest === check.digest));
}
