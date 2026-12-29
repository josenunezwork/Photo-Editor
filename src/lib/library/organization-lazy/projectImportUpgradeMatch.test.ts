import { describe, expect, it } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { PROJECT_IMPORT_UPGRADE_COPY as COPY } from './projectImportUpgradeCopy';
import {
  classifyImportUpgradeDimensions,
  findImportUpgradeMatches,
  normalizePhotoUpgradeStem,
  summarizeImportUpgradeMatches,
} from './projectImportUpgradeMatch';

function makePhoto(
  id: string,
  title: string,
  width = 320,
  height = 320,
  tileDocumentId = `tile-${id}`,
): LibraryDocumentRef {
  return {
    id,
    title,
    width,
    height,
    layerCount: 1,
    thumbnail: null,
    source: { kind: 'snapshot', tileDocumentId, fidelity: 'editable' },
    addedAt: 1,
    revisionAtAdd: 1,
  };
}

describe('normalizePhotoUpgradeStem', () => {
  it('normalizes case, image extensions, and trailing copy markers while preserving SKU structure', () => {
    expect(normalizePhotoUpgradeStem('61362GY.jpg')).toBe('61362gy');
    expect(normalizePhotoUpgradeStem('61362GY.jpe')).toBe('61362gy');
    expect(normalizePhotoUpgradeStem('61362GY.HIF')).toBe('61362gy');
    expect(normalizePhotoUpgradeStem('61362gy (1).PNG')).toBe('61362gy');
    expect(normalizePhotoUpgradeStem('61362GY-copy.jpeg')).toBe('61362gy');
    expect(normalizePhotoUpgradeStem('61362GY_copy_2.webp')).toBe('61362gy');
    expect(normalizePhotoUpgradeStem('61362GY - Copy (2).psd')).toBe('61362gy');
    expect(normalizePhotoUpgradeStem('4850.5-GY.jpg')).toBe('4850.5-gy');
    expect(normalizePhotoUpgradeStem('4850.5-GY')).toBe('4850.5-gy');
    expect(normalizePhotoUpgradeStem('41368.jpg')).toBe('41368');
    expect(normalizePhotoUpgradeStem('3305.jpg')).toBe('3305');
    expect(normalizePhotoUpgradeStem('01-61362GY-A_f1.jpg')).not.toBe(normalizePhotoUpgradeStem('20-S-61362GY-A_f3.jpg'));
    expect(normalizePhotoUpgradeStem('SKU-10_1.jpg')).not.toBe(normalizePhotoUpgradeStem('SKU-10_2.jpg'));
  });

  it('rejects generic camera, placeholder, angle, and short-number stems', () => {
    for (const generic of [
      'image.jpg',
      'Image (1).png',
      'images.jpg',
      'photo.jpg',
      'Photo-copy.jpg',
      'photo_02.jpg',
      'front.jpg',
      'side.png',
      'back.jpg',
      'untitled.jpg',
      'Untitled (2).gimpshop',
      'IMG_1234.JPG',
      'img-0042.jpeg',
      'IMG_E4021.JPG',
      'DSC_0001.JPG',
      'DSC00912.JPG',
      'DSCN1024.JPG',
      'dsc-12.jpg',
      'PXL_20261118_101500.jpg',
      'Screenshot 2026-11-18 at 10.00.00.png',
      '1.jpg',
      '01.jpg',
      '999.png',
    ]) {
      expect(normalizePhotoUpgradeStem(generic), generic).toBeNull();
    }
  });
});

describe('classifyImportUpgradeDimensions', () => {
  it('ticks larger or equal same-shape files and unticks smaller or reshaped files with a warning', () => {
    expect(classifyImportUpgradeDimensions(320, 320, 1200, 1200)).toEqual({
      sizeChange: 'larger',
      warning: null,
      defaultSelected: true,
    });
    // Rounded thumbnail aspect (320 x 213 vs 1000 x 667) is the same shape.
    expect(classifyImportUpgradeDimensions(320, 213, 1000, 667)).toEqual({
      sizeChange: 'larger',
      warning: null,
      defaultSelected: true,
    });
    expect(classifyImportUpgradeDimensions(1000, 1000, 320, 320)).toEqual({
      sizeChange: 'smaller',
      warning: 'smaller',
      defaultSelected: false,
    });
    expect(classifyImportUpgradeDimensions(320, 320, 1200, 900)).toEqual({
      sizeChange: 'larger',
      warning: 'different-shape',
      defaultSelected: false,
    });
    expect(classifyImportUpgradeDimensions(1000, 1000, 400, 300)).toEqual({
      sizeChange: 'smaller',
      warning: 'smaller-and-different-shape',
      defaultSelected: false,
    });
  });
});

describe('findImportUpgradeMatches', () => {
  it('pairs unique matching stems one-to-one and leaves ambiguous or generic names as separate photos', async () => {
    const existing = [
      makePhoto('ex-1', '61362GY', 320, 320),
      makePhoto('ex-2', '62362TN', 320, 320),
      makePhoto('ex-dup-a', 'DUP9000', 320, 320),
      makePhoto('ex-dup-b', 'dup9000', 320, 320),
      makePhoto('ex-ambig-in', '72024BL', 320, 320),
      makePhoto('ex-generic', 'IMG_1234', 320, 320),
    ];
    const incoming = [
      makePhoto('in-1', '61362gy (1)', 1200, 1200),
      makePhoto('in-2', '62362TN', 1200, 1200),
      makePhoto('in-dup', 'DUP9000', 1200, 1200),
      makePhoto('in-ambig-1', '72024BL', 1200, 1200),
      makePhoto('in-ambig-2', '72024BL-copy', 1200, 1200),
      makePhoto('in-generic', 'IMG_1234', 1200, 1200),
      makePhoto('in-brand-new', '99999NEW', 1200, 1200),
    ];
    const priorDocumentIds = new Set(existing.map(doc => doc.id));
    const matches = await findImportUpgradeMatches({
      documents: [...existing, ...incoming],
      priorDocumentIds,
      written: incoming.map(doc => ({ id: doc.id, fileName: `${doc.title}.jpg` })),
      evaluateVisualMismatches: async candidates => new Map(candidates.map(pair => [pair.existingId, false])),
    });

    expect(matches.map(pair => [pair.existingId, pair.incomingId, pair.stem, pair.matchedAsCopy, pair.defaultSelected])).toEqual([
      ['ex-1', 'in-1', '61362gy', true, false],
      ['ex-2', 'in-2', '62362tn', false, true],
    ]);
    expect(summarizeImportUpgradeMatches(matches)).toEqual({
      kind: 'larger',
      minBeforeEdge: 320,
      maxBeforeEdge: 320,
      minAfterEdge: 1200,
      maxAfterEdge: 1200,
      largerCount: 2,
      smallerCount: 0,
      differentShapeCount: 0,
    });
  });

  it('respects cancellation and stays responsive across a 500-photo project', async () => {
    const existing = Array.from({ length: 500 }, (_, i) => makePhoto(`ex-${i}`, `SKU-${10000 + i}`, 320, 320));
    const incoming = Array.from({ length: 12 }, (_, i) => makePhoto(`in-${i}`, `SKU-${10000 + i}`, 1000, 1000));
    const priorDocumentIds = new Set(existing.map(doc => doc.id));

    const matched = await findImportUpgradeMatches({
      documents: [...existing, ...incoming],
      priorDocumentIds,
    });
    expect(matched).toHaveLength(12);

    const aborted = new AbortController();
    aborted.abort();
    await expect(findImportUpgradeMatches({
      documents: [...existing, ...incoming],
      priorDocumentIds,
      signal: aborted.signal,
    })).rejects.toThrow();
  });

  it('marks matches made only by stripping (n), -copy, or space-copy unticked while keeping exact-stem matches ticked', async () => {
    const existing = [
      makePhoto('ex-exact', 'LOCKER-100', 320, 320),
      makePhoto('ex-paren', 'LOCKER-200', 320, 320),
      makePhoto('ex-dash', 'LOCKER-300', 320, 320),
      makePhoto('ex-space', 'LOCKER-400', 320, 320),
    ];
    const incoming = [
      makePhoto('in-exact', 'locker-100', 1200, 1200),
      makePhoto('in-paren', 'LOCKER-200 (2)', 1200, 1200),
      makePhoto('in-dash', 'LOCKER-300-copy', 1200, 1200),
      makePhoto('in-space', 'LOCKER-400 copy', 1200, 1200),
    ];
    const pairs = await findImportUpgradeMatches({
      documents: [...existing, ...incoming],
      priorDocumentIds: new Set(existing.map(doc => doc.id)),
      written: incoming.map(doc => ({ id: doc.id, fileName: `${doc.title}.jpg` })),
      evaluateVisualMismatches: async candidates => new Map(candidates.map(pair => [pair.existingId, false])),
    });

    expect(pairs.map(pair => ({
      existingId: pair.existingId,
      matchedAsCopy: pair.matchedAsCopy,
      defaultSelected: pair.defaultSelected,
    }))).toEqual([
      { existingId: 'ex-exact', matchedAsCopy: false, defaultSelected: true },
      { existingId: 'ex-paren', matchedAsCopy: true, defaultSelected: false },
      { existingId: 'ex-dash', matchedAsCopy: true, defaultSelected: false },
      { existingId: 'ex-space', matchedAsCopy: true, defaultSelected: false },
    ]);
  });

  it('offers a new file of the same name and pixel size, but never ticks it, also when it looks alike', async () => {
    const existing = [
      makePhoto('ex-same', 'SKU-550', 1000, 1000),
      makePhoto('ex-larger', 'SKU-551', 320, 320),
    ];
    const incoming = [
      makePhoto('in-same', 'SKU-550', 1000, 1000),
      makePhoto('in-larger', 'SKU-551', 1000, 1000),
    ];
    const pairs = await findImportUpgradeMatches({
      documents: [...existing, ...incoming],
      priorDocumentIds: new Set(existing.map(doc => doc.id)),
      written: incoming.map(doc => ({ id: doc.id, fileName: `${doc.title}.jpg` })),
      evaluateVisualMismatches: async candidates => new Map(candidates.map(pair => [pair.existingId, false])),
    });

    expect(pairs.map(pair => [pair.existingId, pair.defaultSelected])).toEqual([['ex-same', false], ['ex-larger', true]]);
  });

  it('lists visually different pictures unticked by default while keeping matching pictures ticked', async () => {
    const existing = [
      makePhoto('ex-same-pic', 'SKU-601', 320, 320),
      makePhoto('ex-diff-pic', 'SKU-602', 320, 320),
    ];
    const incoming = [
      makePhoto('in-same-pic', 'SKU-601', 1000, 1000),
      makePhoto('in-diff-pic', 'SKU-602', 1000, 1000),
    ];
    const pairs = await findImportUpgradeMatches({
      documents: [...existing, ...incoming],
      priorDocumentIds: new Set(existing.map(doc => doc.id)),
      written: incoming.map(doc => ({ id: doc.id, fileName: `${doc.title}.jpg` })),
      evaluateVisualMismatches: async () => new Map([
        ['ex-same-pic', false],
        ['ex-diff-pic', true],
      ]),
    });

    expect(pairs.map(pair => ({
      existingId: pair.existingId,
      looksDifferent: pair.looksDifferent,
      defaultSelected: pair.defaultSelected,
    }))).toEqual([
      { existingId: 'ex-same-pic', looksDifferent: false, defaultSelected: true },
      { existingId: 'ex-diff-pic', looksDifferent: true, defaultSelected: false },
    ]);
  });

  it('flags photos with kept edits while leaving fresh or merely-replaced photos unflagged', async () => {
    const existing: LibraryDocumentRef[] = [
      makePhoto('ex-fresh', 'SKU-701', 320, 320),
      {
        ...makePhoto('ex-edited', 'SKU-702', 320, 320),
        revisionAtAdd: 2,
        versions: [{ id: 'v0', tileDocumentId: 'tile-orig', savedAt: 1, estimatedBytes: 100, revisionAtSave: 1 }],
      },
      {
        ...makePhoto('ex-replaced-only', 'SKU-703', 320, 320),
        revisionAtAdd: 1,
        versions: [{ id: 'v-rep', tileDocumentId: 'tile-prev', savedAt: 1, estimatedBytes: 100, revisionAtSave: 1 }],
        replacedSource: {
          tileDocumentId: 'tile-ex-replaced-only',
          archivedVersionId: 'v-rep',
          priorVersionIds: ['v-rep'],
        },
      },
      {
        ...makePhoto('ex-edited-after-replace', 'SKU-704', 320, 320),
        revisionAtAdd: 1,
        versions: [
          { id: 'v-rep-0', tileDocumentId: 'tile-prev-0', savedAt: 1, estimatedBytes: 100, revisionAtSave: 1 },
          { id: 'v-edit-1', tileDocumentId: 'tile-edit-1', savedAt: 2, estimatedBytes: 100, revisionAtSave: 1 },
        ],
        replacedSource: {
          tileDocumentId: 'tile-ex-edited-after-replace',
          archivedVersionId: 'v-rep-0',
          priorVersionIds: ['v-rep-0'],
        },
      },
    ];
    const incoming = [
      makePhoto('in-fresh', 'SKU-701', 1000, 1000),
      makePhoto('in-edited', 'SKU-702', 1000, 1000),
      makePhoto('in-replaced-only', 'SKU-703', 1000, 1000),
      makePhoto('in-edited-after-replace', 'SKU-704', 1000, 1000),
    ];
    const pairs = await findImportUpgradeMatches({
      documents: [...existing, ...incoming],
      priorDocumentIds: new Set(existing.map(doc => doc.id)),
      written: incoming.map(doc => ({ id: doc.id, fileName: `${doc.title}.jpg` })),
      evaluateVisualMismatches: async candidates => new Map(candidates.map(pair => [pair.existingId, false])),
    });

    expect(pairs.map(pair => [pair.existingId, pair.hasEdits])).toEqual([
      ['ex-fresh', false],
      ['ex-edited', true],
      ['ex-replaced-only', false],
      ['ex-edited-after-replace', true],
    ]);
  });

  it('states the real size range for mixed pairs and formats refusal copy without double periods', async () => {
    const existing = [
      makePhoto('ex-320', 'SKU-801', 320, 320),
      makePhoto('ex-420', 'SKU-802', 420, 420),
    ];
    const incoming = [
      makePhoto('in-320', 'SKU-801', 1000, 1000),
      makePhoto('in-420', 'SKU-802', 1000, 1000),
    ];
    const pairs = await findImportUpgradeMatches({
      documents: [...existing, ...incoming],
      priorDocumentIds: new Set(existing.map(doc => doc.id)),
      written: incoming.map(doc => ({ id: doc.id, fileName: `${doc.title}.jpg` })),
      evaluateVisualMismatches: async candidates => new Map(candidates.map(pair => [pair.existingId, false])),
    });
    const summary = summarizeImportUpgradeMatches(pairs);
    expect(COPY.matchNotice(pairs.length, summary)).toBe('2 of these match photos already here (larger: 320–420 px → 1000 px)');

    const refusalSummary = COPY.replacedSummary(0, [{ title: '01-61362GY-A_f1', reason: COPY.refusal.openInEditor }], false);
    expect(refusalSummary).not.toContain('..');
    expect(refusalSummary).not.toContain('.).');
  });

  it('leaves a pair unticked and marked uncompared whenever picture comparison does not return an explicit pass', async () => {
    const existing = [
      makePhoto('ex-pass', 'SKU-901', 320, 320),
      makePhoto('ex-diff', 'SKU-902', 320, 320),
      makePhoto('ex-missing-verdict', 'SKU-903', 320, 320),
    ];
    const incoming = [
      makePhoto('in-pass', 'SKU-901', 1000, 1000),
      makePhoto('in-diff', 'SKU-902', 1000, 1000),
      makePhoto('in-missing-verdict', 'SKU-903', 1000, 1000),
    ];
    const pairs = await findImportUpgradeMatches({
      documents: [...existing, ...incoming],
      priorDocumentIds: new Set(existing.map(doc => doc.id)),
      written: incoming.map(doc => ({ id: doc.id, fileName: `${doc.title}.jpg` })),
      evaluateVisualMismatches: async () => new Map([
        ['ex-pass', false],
        ['ex-diff', true],
        // ex-missing-verdict omitted (e.g. missing thumbnail, rejected decode, or unavailable API)
      ]),
    });

    expect(pairs.map(pair => ({
      existingId: pair.existingId,
      looksDifferent: pair.looksDifferent,
      comparisonUnavailable: pair.comparisonUnavailable,
      defaultSelected: pair.defaultSelected,
    }))).toEqual([
      { existingId: 'ex-pass', looksDifferent: false, comparisonUnavailable: false, defaultSelected: true },
      { existingId: 'ex-diff', looksDifferent: true, comparisonUnavailable: false, defaultSelected: false },
      { existingId: 'ex-missing-verdict', looksDifferent: false, comparisonUnavailable: true, defaultSelected: false },
    ]);

    // When no visual evaluator runs at all, no pair may default to ticked.
    const uncomparedPairs = await findImportUpgradeMatches({
      documents: [...existing, ...incoming],
      priorDocumentIds: new Set(existing.map(doc => doc.id)),
      written: incoming.map(doc => ({ id: doc.id, fileName: `${doc.title}.jpg` })),
    });
    expect(uncomparedPairs.every(pair => pair.defaultSelected === false && pair.comparisonUnavailable === true)).toBe(true);
  });

  it('pairs handle-linked photos with .hif and .jpe extensions and skips folder-linked photos', async () => {
    const makeHandle = (name: string) => ({ kind: 'file', name }) as unknown as FileSystemFileHandle;
    const existing: LibraryDocumentRef[] = [
      {
        ...makePhoto('ex-handle-hif', '', 320, 320),
        source: { kind: 'handle', handle: makeHandle('SKU-4001.hif') },
      },
      {
        ...makePhoto('ex-handle-jpe', 'SKU-4002', 320, 320),
        source: { kind: 'handle', handle: makeHandle('SKU-4002.jpe') },
      },
      {
        ...makePhoto('ex-folder', 'SKU-4003', 320, 320),
        source: { kind: 'folder', grantId: 'grant-1', path: 'shoot-a/SKU-4003.jpg' },
      },
    ];
    const incoming: LibraryDocumentRef[] = [
      {
        ...makePhoto('in-handle-hif', 'Renamed incoming title', 1600, 1600),
        source: { kind: 'handle', handle: makeHandle('SKU-4001.HIF') },
      },
      {
        ...makePhoto('in-handle-jpe', 'Another renamed tile', 1600, 1600),
        source: { kind: 'handle', handle: makeHandle('SKU-4002.jpe') },
      },
      {
        ...makePhoto('in-folder', 'SKU-4003', 1600, 1600),
        source: { kind: 'folder', grantId: 'grant-2', path: 'retouched/SKU-4003.jpg' },
      },
    ];
    const pairs = await findImportUpgradeMatches({
      documents: [...existing, ...incoming],
      priorDocumentIds: new Set(existing.map(doc => doc.id)),
      evaluateVisualMismatches: async candidates => new Map(candidates.map(pair => [pair.existingId, false])),
    });

    expect(pairs.map(pair => ({
      existingId: pair.existingId,
      incomingId: pair.incomingId,
      stem: pair.stem,
      incomingFileName: pair.incomingFileName,
      defaultSelected: pair.defaultSelected,
    }))).toEqual([
      {
        existingId: 'ex-handle-hif',
        incomingId: 'in-handle-hif',
        stem: 'sku-4001',
        incomingFileName: 'SKU-4001.HIF',
        defaultSelected: true,
      },
      {
        existingId: 'ex-handle-jpe',
        incomingId: 'in-handle-jpe',
        stem: 'sku-4002',
        incomingFileName: 'SKU-4002.jpe',
        defaultSelected: true,
      },
    ]);
  });
});
