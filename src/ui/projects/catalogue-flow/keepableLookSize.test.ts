import { expect, it } from 'vitest';
import { projectMethodResultDocument } from '@/lib/automation/project/jobs/projectMethodResultResources';
import * as snapshots from '@/lib/library/projectDocuments';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { keepableSizeSuggestionNote, largestKeepableProjectMethodSize, unkeepableSizeMessage } from './keepableLookSize';

it('caps a 24-photo 12–24 MP set to the largest size Keep accepts, and leaves small photos and the rest of a set with one giant unchanged', async () => {
  const photos24 = [
    ...Array.from({ length: 19 }, () => ({ width: 4000, height: 3000, layerCount: 1 })),
    ...Array.from({ length: 5 }, () => ({ width: 4919, height: 4919, layerCount: 1 })),
  ];
  const webFit = largestKeepableProjectMethodSize({ width: 4919, height: 4919 }, photos24, { shadow: 'keep' });
  expect(webFit.capped).toBe(true);
  expect(webFit.size).not.toBeNull();
  expect(webFit.size!.width).toBe(webFit.size!.height);
  expect(webFit.size!.width).toBeLessThan(4919);
  expect(keepableSizeSuggestionNote(webFit.size!)).toBe(`${webFit.size!.width} px, the largest this device can keep`);

  // Every photo in the 24-photo set fits under Keep's limit at the suggested size, and +1 px exceeds the budget.
  for (const photo of [{ width: 4000, height: 3000 }, { width: 4919, height: 4919 }]) {
    const before = createDocument({ name: 'Photo', ...photo, layers: [createRasterLayer({ name: 'Original', ...photo })] });
    const kept = projectMethodResultDocument(before, { ...webFit.size!, source: photo, hasShadow: true, shadow: 'keep', shadowOnOutput: true });
    expect(snapshots.estimateProjectSnapshotBytes(kept.document, 'editable')).toBeLessThanOrEqual(snapshots.MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES);
  }
  const onePxLarger = largestKeepableProjectMethodSize({ width: webFit.size!.width + 1, height: webFit.size!.height + 1 }, photos24, { shadow: 'keep' });
  expect(onePxLarger.capped).toBe(true);
  expect(onePxLarger.size).toEqual(webFit.size);

  // Single 50 MP photo: capped with the working size named.
  const photo50Mp = [{ width: 8192, height: 6144, layerCount: 1 }];
  const web50 = largestKeepableProjectMethodSize({ width: 8192, height: 6144 }, photo50Mp, { shadow: 'keep' });
  expect(web50.capped).toBe(true);
  expect(web50.size).not.toBeNull();
  const before50 = createDocument({ name: 'Photo50', width: 8192, height: 6144, layers: [createRasterLayer({ name: 'Original', width: 8192, height: 6144 })] });
  const kept50 = projectMethodResultDocument(before50, { ...web50.size!, source: { width: 8192, height: 6144 }, hasShadow: true, shadow: 'keep', shadowOnOutput: true });
  expect(snapshots.estimateProjectSnapshotBytes(kept50.document, 'editable')).toBeLessThanOrEqual(snapshots.MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES);
  expect(unkeepableSizeMessage({ width: 8192, height: 6144 }, web50.size)).toContain(`${web50.size!.width} × ${web50.size!.height} px`);

  // Small photos: nothing changes on web.
  const smallPhotos = Array.from({ length: 10 }, () => ({ width: 2000, height: 2000, layerCount: 1 }));
  const smallFit = largestKeepableProjectMethodSize({ width: 2000, height: 2000 }, smallPhotos, { shadow: 'keep' });
  expect(smallFit.capped).toBe(false);
  expect(smallFit.size).toEqual({ width: 2000, height: 2000 });

  // One photo that no size makes keepable is refused on its own and never holds the others back.
  const withGiant = [{ width: 20_000, height: 9_000, layerCount: 1 }, ...smallPhotos];
  expect(largestKeepableProjectMethodSize({ width: 2000, height: 2000 }, withGiant, { shadow: 'keep' })).toMatchObject({ capped: false, size: { width: 2000, height: 2000 } });
  expect(largestKeepableProjectMethodSize({ width: 2000, height: 2000 }, withGiant.slice(0, 1), { shadow: 'keep' })).toMatchObject({ capped: true, size: null });
});
