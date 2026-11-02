import { verifyStoredFiniteQualityRetention } from '@/lib/automation/generalImage/finiteQualityStorage';
import type { CollectionStoreState } from './collectionStoreInternals';
import type { StoredCollectionItem } from './collectionStoredRecords';
/** Only returned page items are hashed; collection-wide scans never rehash 500 diagnostic contexts. */
export async function verifyStoredCollectionQuality(state: CollectionStoreState, item: StoredCollectionItem): Promise<void> {
  if (!['qualityEvidence', 'qualityReviewContext', 'qualityEvidenceOmission'].some(key => Object.hasOwn(item, key))) return;
  const member = state.header.manifest.members[item.index]; const result = item.terminal?.result;
  if (item.executionState !== 'ready' || member?.kind !== 'image' || !result || !item.taskId) throw new Error('Invalid stored collection quality binding.');
  await verifyStoredFiniteQualityRetention(item, { taskId: item.taskId, sourcePixelDigest: member.source.sourcePixelDigest, candidatePixelDigest: result.candidatePixelDigest, width: member.source.width, height: member.source.height, requirements: state.header.manifest.visualRequirements });
}
export async function verifyStoredCollectionQualityPage(state: CollectionStoreState, items: readonly StoredCollectionItem[]): Promise<void> {
  for (let start = 0; start < items.length; start += 4) await Promise.all(items.slice(start, start + 4).map(item => verifyStoredCollectionQuality(state, item)));
}
