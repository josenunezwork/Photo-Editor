import { describe, expect, it } from 'vitest';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { GENERAL_IMAGE_COLLECTION_SAMPLE_DECISION_DOMAIN, digestGeneralImageCollectionSampleDecision, digestGeneralImageCollectionSampleSheet, parseGeneralImageCollectionSampleSheet } from './collectionSampleSelectionProtocol';
import { GENERAL_IMAGE_COLLECTION_SAMPLE_SHEET_SCHEMA, type GeneralImageCollectionSampleDecision, type GeneralImageCollectionSampleSheet } from './collectionSampleSelectionTypes';

const sheet: GeneralImageCollectionSampleSheet = { version: GENERAL_IMAGE_COLLECTION_SAMPLE_SHEET_SCHEMA, width: 1152, height: 320, pngSha256: 'a'.repeat(64), cells: [0, 1].map(index => ({ index, sourcePixelDigest: String(index + 1).repeat(64), sourceWidth: 1000, sourceHeight: 800, x: index * 384, y: 0, width: 384, height: 320 })) };
const decision: GeneralImageCollectionSampleDecision = { kind: 'chosen', chosenIndex: 1, reason: 'Clear view of the subject', groups: [{ label: 'All', indexes: [0, 1] }], hints: [{ index: 0, suitability: 'uncertain', reason: 'Small preview' }] };
const budget = { maxDepth: 12, maxNodes: 2000, maxStringCodeUnits: 20000, maxUtf8Bytes: 60000 };

// Saved collection records carry these literals and digests; a changed spelling stops stored collections verifying.
describe('persisted collection sample literals', () => {
  it('keeps the contact-sheet schema literal that saved manifests store', () => {
    expect(GENERAL_IMAGE_COLLECTION_SAMPLE_SHEET_SCHEMA).toBe('general-image-cohort-contact-sheet-v1');
    expect(parseGeneralImageCollectionSampleSheet({ ...sheet, version: 'general-image-collection-contact-sheet-v1' })).toBeNull();
  });

  it('derives stored sheet digests under the contact-sheet domain', async () => {
    const digest = await digestGeneralImageCollectionSampleSheet(sheet);
    expect(digest).toBe('e875ca6d0294f5a3067223adfe296d7b5710f58d00f3ab04584a5f487c467af1');
    expect(digest).toBe(await sha256Text(canonicalStableJson(sheet, budget), { domain: 'general-image-cohort-contact-sheet-v1' }));
  });

  it('derives stored decision digests under the selection-decision domain', async () => {
    expect(GENERAL_IMAGE_COLLECTION_SAMPLE_DECISION_DOMAIN).toBe('general-image-cohort-selection-decision-v1');
    const digest = await digestGeneralImageCollectionSampleDecision(decision);
    expect(digest).toBe('c65a520927b82e1f45999c3e7b8a1ee7f876a9c087516bc7336413cba3ccbbd2');
    expect(digest).toBe(await sha256Text(canonicalStableJson(decision, budget), { domain: 'general-image-cohort-selection-decision-v1' }));
  });
});
