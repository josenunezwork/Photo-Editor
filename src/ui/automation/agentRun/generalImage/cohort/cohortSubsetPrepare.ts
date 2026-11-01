import { generalImageCohortStore } from '@/lib/automation/generalImage/cohortStore';
import type { CheckedGeneralImageCohortOriginals, GeneralImageCohortCreateInput, GeneralImageCohortSnapshot, GeneralImageCohortStorePort } from '@/lib/automation/generalImage/cohortStoreTypes';
import type { GeneralImageMethodScalar } from '@/lib/automation/generalImage/methodTypes';
import { preflightCohortFiles, type CohortPreparedSource } from './cohortAssetIntake';
import { prepareCohortInput } from './cohortPrepare';

type SubsetStore = Pick<GeneralImageCohortStorePort, 'readSubsetOriginals' | 'isSubsetOriginalsCurrent'>;
export interface CohortSubsetDraft {
  readonly goal: string;
  readonly sourceMethodDigest: string;
  readonly sources: readonly CohortPreparedSource[];
  readonly values: readonly Readonly<Record<string, GeneralImageMethodScalar>>[];
  readonly checkedOriginals: CheckedGeneralImageCohortOriginals;
}
const issuedDrafts = new WeakSet<object>();

/** Copies selected originals into a fresh intake draft; no method, acceptance or grant is restored. */
export async function readCohortSubsetDraft(input: Readonly<{
  snapshot: GeneralImageCohortSnapshot; selectedItemIds: readonly string[]; store?: SubsetStore;
}>): Promise<CohortSubsetDraft | null> {
  const store = input.store ?? generalImageCohortStore;
  const selected = new Set(input.selectedItemIds);
  if (selected.size < 1 || selected.size !== input.selectedItemIds.length) return null;
  const members = input.snapshot.items.filter(item => selected.has(item.itemId));
  if (members.length !== selected.size) return null;
  const checkedOriginals = await store.readSubsetOriginals({ fence: input.snapshot.fence, manifestDigest: input.snapshot.manifestDigest,
    items: members.map(item => ({ itemId: item.itemId, expectedRevision: item.revision,
      sourcePixelDigest: item.sourcePixelDigest, sourcePngDigest: item.sourcePngDigest })) });
  if (!checkedOriginals || !await store.isSubsetOriginalsCurrent(checkedOriginals)) return null;
  const prepared = await preflightCohortFiles(checkedOriginals.sources.map(source => new File([source.png], source.name, { type: 'image/png' })));
  if (!await store.isSubsetOriginalsCurrent(checkedOriginals)) return null;
  const draft: CohortSubsetDraft = Object.freeze({ goal: checkedOriginals.goal, sourceMethodDigest: checkedOriginals.sourceMethodDigest, checkedOriginals,
    sources: Object.freeze(prepared.map(source => Object.freeze({ ...source }))),
    values: Object.freeze(checkedOriginals.sources.map(source => Object.freeze(Object.fromEntries(source.invocation.parameters.map(parameter => [parameter.name, parameter.value]))))) });
  issuedDrafts.add(draft);
  return draft;
}

/** Fresh intake edits remain reviewable; source currentness is checked across asynchronous preparation. */
export async function prepareCohortSubsetInput(input: Parameters<typeof prepareCohortInput>[0] & Readonly<{
  draft: CohortSubsetDraft; store?: SubsetStore;
}>): Promise<GeneralImageCohortCreateInput | null> {
  const { draft } = input;
  const store = input.store ?? generalImageCohortStore;
  if (!issuedDrafts.has(draft) || input.projectId !== draft.checkedOriginals.fence.projectId
    || input.sources.length !== draft.sources.length || input.sources.some((source, index) => {
      const retained = draft.sources[index]!;
      return source.itemId !== retained.itemId || source.name !== retained.name || source.sourcePng !== retained.sourcePng
        || source.sourcePixelDigest !== retained.sourcePixelDigest || source.width !== retained.width || source.height !== retained.height;
    }) || !await store.isSubsetOriginalsCurrent(draft.checkedOriginals)) return null;
  const prepared = await prepareCohortInput({ ...input, sources: draft.sources });
  if (!prepared || !await store.isSubsetOriginalsCurrent(draft.checkedOriginals)) return null;
  return { ...prepared, checkedOriginals: draft.checkedOriginals };
}
