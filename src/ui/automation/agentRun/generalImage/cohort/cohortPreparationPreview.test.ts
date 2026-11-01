import { describe, expect, it, vi } from 'vitest';
import type { GeneralImageCohortSnapshot, GeneralImageCohortStoredItem, GeneralImageCohortStorePort } from '@/lib/automation/generalImage/cohortStoreTypes';
import { GENERAL_IMAGE_METHOD_REGION_PREPARATION_PROOF_REVISION } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { readCohortPreparationPreview, sameCohortPreparationPreview, type CohortPreparationPreview } from './cohortPreparationPreview';

const snapshot = { fence: { projectId: 'project', cohortId: 'cohort' }, manifest: { method: { definition: { schema: 'general-image-method-v3' } } } } as unknown as GeneralImageCohortSnapshot;
const item = { itemId: 'first', revision: 2 } as GeneralImageCohortStoredItem;
const preview = { fence: snapshot.fence, itemId: item.itemId, expectedRevision: item.revision, overlayThumbnail: new Blob(['overlay']), overlayPngDigest: 'a'.repeat(64), preparation: { proofRevision: GENERAL_IMAGE_METHOD_REGION_PREPARATION_PROOF_REVISION, logicalOperations: 1, supportOrigin: 'computed', originPreparationId: 'prepared-1', supportKey: '5'.repeat(64), methodContentDigest: 'b'.repeat(64), originalInvocationDigest: 'c'.repeat(64), resolvedInvocationDigest: 'd'.repeat(64), sourceDigest: 'e'.repeat(64), sourceSha256: 'f'.repeat(64), protectionDigest: null, effectiveMaskSha256: '1'.repeat(64), completedOperations: 1, model: { modelId: 'sam', checkpointSha256: '2'.repeat(64), executionRevision: 'fixed-1' } } } satisfies CohortPreparationPreview;

describe('checked cohort preparation preview', () => {
  it('reads exact item revision and refuses stale or missing support', async () => {
    const read = vi.fn(async () => preview);
    const current = vi.fn(async () => true);
    const store = { readPreparation: read, isPreparationCurrent: current } as unknown as GeneralImageCohortStorePort;
    expect(await readCohortPreparationPreview(store, snapshot, item)).toBe(preview);
    expect(read).toHaveBeenCalledWith({ fence: snapshot.fence, itemId: item.itemId, expectedRevision: item.revision });
    current.mockResolvedValue(false);
    expect(await readCohortPreparationPreview(store, snapshot, item)).toBeNull();
  });

  it('keeps legacy image sets outside the new preparation reader', async () => {
    const store = { readPreparation: vi.fn() } as unknown as GeneralImageCohortStorePort;
    const legacy = { ...snapshot, manifest: { ...snapshot.manifest, method: { ...snapshot.manifest.method, definition: { schema: 'general-image-method-v1' } } } } as unknown as GeneralImageCohortSnapshot;
    expect(await readCohortPreparationPreview(store, legacy, item)).toBeNull();
    expect(store.readPreparation).not.toHaveBeenCalled();
  });

  it('rejects changes to each support-lineage proof field', () => {
    const changedProofs = [
      { proofRevision: undefined },
      { logicalOperations: 2 },
      { supportOrigin: 'same-task-reuse' as const },
      { originPreparationId: 'prepared-other' },
      { supportKey: '6'.repeat(64) },
    ];
    for (const change of changedProofs) {
      const changed = { ...preview, preparation: { ...preview.preparation, ...change } } as CohortPreparationPreview;
      expect(sameCohortPreparationPreview(preview, changed)).toBe(false);
    }
  });

  it('preserves equality for unchanged historical summaries with all lineage fields absent', () => {
    const { proofRevision: _proofRevision, logicalOperations: _logicalOperations, supportOrigin: _supportOrigin, originPreparationId: _originPreparationId, supportKey: _supportKey, ...historicalPreparation } = preview.preparation;
    const historical = { ...preview, preparation: historicalPreparation };
    expect(sameCohortPreparationPreview(historical, { ...historical, preparation: { ...historicalPreparation } })).toBe(true);
    expect(sameCohortPreparationPreview(historical, preview)).toBe(false);
    expect(sameCohortPreparationPreview(preview, historical)).toBe(false);
  });

  it('binds continuation to the support and method execution originally inspected', () => {
    expect(sameCohortPreparationPreview(preview, { ...preview })).toBe(true);
    expect(sameCohortPreparationPreview(preview, { ...preview, expectedRevision: 3 })).toBe(false);
    expect(sameCohortPreparationPreview(preview, { ...preview, overlayPngDigest: '3'.repeat(64) })).toBe(false);
    for (const field of ['methodContentDigest', 'originalInvocationDigest', 'resolvedInvocationDigest', 'sourceDigest', 'sourceSha256', 'effectiveMaskSha256'] as const) {
      expect(sameCohortPreparationPreview(preview, { ...preview, preparation: { ...preview.preparation, [field]: '4'.repeat(64) } })).toBe(false);
    }
    expect(sameCohortPreparationPreview(preview, { ...preview, preparation: { ...preview.preparation, model: { ...preview.preparation.model, executionRevision: 'changed' } } })).toBe(false);
  });
});
