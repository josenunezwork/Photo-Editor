import { buildGeneralImageContactSheet } from '@/lib/automation/generalImage/contactSheet';
import { GENERAL_IMAGE_COHORT_SELECTION_SHEET_LIMITS, type GeneralImageCohortSelectionSheet } from '@/lib/automation/generalImage/cohortSelectionTypes';
import { digestGeneralImageCohortSelectionSheet } from '@/lib/automation/generalImage/cohortSelectionProtocol';
import { assertCollectionSourceCurrent, type CollectionSourceCurrentness } from './collectionSourceDecode';
import type { CollectionSourceRegistry } from './collectionSourceRegistry';
import { selectGeneralImageCollectionSample } from './collectionSample';
import type { GeneralImageCollectionImageMember, GeneralImageCollectionMember } from './collectionTypes';

export interface GeneralImageCollectionPreparedSelectionSheet {
  readonly sampleMembers: readonly GeneralImageCollectionImageMember[];
  readonly identity: GeneralImageCohortSelectionSheet;
  readonly sheetDigest: string;
  readonly png: Uint8Array;
  release(): void;
}

/** Prepares one immutable sample without substituting a missing or changed original. */
export async function prepareGeneralImageCollectionSelectionSheet(
  registry: Pick<CollectionSourceRegistry, 'readSamplePixels'>,
  members: readonly GeneralImageCollectionMember[],
  options: CollectionSourceCurrentness,
): Promise<GeneralImageCollectionPreparedSelectionSheet | null> {
  assertCollectionSourceCurrent(options);
  const sampleMembers = selectGeneralImageCollectionSample(members);
  if (!sampleMembers) return null;
  const rendered = await buildGeneralImageContactSheet(sampleMembers.map(member => ({
    width: member.source.width, height: member.source.height, sourcePixelDigest: member.source.sourcePixelDigest,
    readPixels: () => registry.readSamplePixels({ memberId: member.memberId, ordinal: member.index, sourceIdentity: member.source }, options),
  })), options, GENERAL_IMAGE_COHORT_SELECTION_SHEET_LIMITS);
  let transferred = false;
  try {
    assertCollectionSourceCurrent(options);
    const identity: GeneralImageCohortSelectionSheet = Object.freeze({ version: 'general-image-cohort-contact-sheet-v1', ...rendered.identity });
    const sheetDigest = await digestGeneralImageCohortSelectionSheet(identity);
    assertCollectionSourceCurrent(options);
    let held: Uint8Array | null = rendered.png;
    transferred = true;
    return Object.freeze({ sampleMembers, identity, sheetDigest,
      get png() { if (!held) throw new Error('collection-selection-sheet-released'); return held; },
      release() { held?.fill(0); held = null; },
    });
  } finally { if (!transferred) rendered.png.fill(0); }
}
