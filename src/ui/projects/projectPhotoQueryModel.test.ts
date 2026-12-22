import { describe, expect, it } from 'vitest';
import type { ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { LibraryDocumentRef } from '@/lib/library/types';
import {
  EMPTY_PROJECT_PHOTO_QUERY, filterProjectPhotos, matchPhotosFromList, parseProjectPhotoSearchTokens,
  projectPhotoCameraOptions, projectPhotoDateError, projectPhotoHitNeedsReset, projectPhotoQueryActive,
  type ProjectPhotoQuery,
} from './projectPhotoQueryModel';
import { projectPhotoActiveFilters } from './projectPhotoActiveFilters';
import { projectSourceInventory } from './projectSourceDiscoveryModel';
import { projectTileCullViewKey } from './projectTileCullModel';

function ref(id: string, overrides: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef {
  return { id, title: `${id} portrait`, width: 8, height: 6, layerCount: 2, thumbnail: null,
    addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `tile-${id}` }, ...overrides };
}
function query(patch: Partial<ProjectPhotoQuery> = {}): ProjectPhotoQuery {
  return { ...EMPTY_PROJECT_PHOTO_QUERY, ...patch };
}
const version = { id: 'older', tileDocumentId: 'older-tile', savedAt: 1, estimatedBytes: 4, revisionAtSave: 1 };

describe('compound project photo discovery', () => {
  it('intersects source, fidelity, versions and editorial criteria without changing source membership', () => {
    const refs = [
      ref('match', { flag: 'pick', rating: 5, versions: [version], source: { kind: 'snapshot', tileDocumentId: 'match', fidelity: 'editable' } }),
      ref('flat', { flag: 'pick', rating: 5, versions: [version], source: { kind: 'snapshot', tileDocumentId: 'flat', fidelity: 'flattened' } }),
      ref('unrated', { flag: 'pick', versions: [version], source: { kind: 'snapshot', tileDocumentId: 'unrated', fidelity: 'editable' } }),
      ref('no-version', { flag: 'pick', rating: 5, source: { kind: 'snapshot', tileDocumentId: 'no-version', fidelity: 'editable' } }),
      ref('cloud', { flag: 'pick', rating: 5, versions: [version], source: { kind: 'placeholder', reason: 'remote-pending' } }),
    ];
    const before = structuredClone(refs);
    expect(filterProjectPhotos(refs, query({ title: ' PORTRAIT ', flag: 'pick', rating: 4,
      source: 'snapshot', structure: 'editable', versions: 'recorded' }))).toEqual([refs[0]]);
    expect(refs).toEqual(before);
    expect(filterProjectPhotos(refs, query())).toEqual(refs);
  });

  it('treats unspecified fidelity as a snapshot metadata state and refuses impossible combinations', () => {
    const legacy = ref('legacy');
    const cloud = ref('cloud', { source: { kind: 'placeholder', reason: 'remote-pending' } });
    const device = ref('device', { source: { kind: 'placeholder', reason: 'remote-handle' } });
    expect(filterProjectPhotos([legacy, cloud, device], query({ structure: 'unspecified' }))).toEqual([legacy]);
    expect(filterProjectPhotos([legacy, cloud, device], query({ source: 'remote-pending', structure: 'editable' }))).toEqual([]);
    expect(filterProjectPhotos([legacy, cloud, device], query({ source: 'remote-handle' }))).toEqual([device]);
    expect(filterProjectPhotos([legacy, cloud, device], query({ versions: 'none' }))).toEqual([legacy, cloud, device]);
  });

  it('keeps whole-project counts independent of the shown subset and performs no source access', () => {
    const handle = { getFile: () => { throw new Error('discovery must not read files'); } } as unknown as FileSystemFileHandle;
    const refs = [ref('editable', { source: { kind: 'snapshot', tileDocumentId: 'e', fidelity: 'editable' }, versions: [version] }),
      ref('flat', { source: { kind: 'snapshot', tileDocumentId: 'f', fidelity: 'flattened' } }), ref('legacy'),
      ref('linked', { source: { kind: 'handle', handle } }),
      ref('cloud', { source: { kind: 'placeholder', reason: 'remote-pending' } }),
      ref('device', { source: { kind: 'placeholder', reason: 'remote-handle' } })];
    expect(filterProjectPhotos(refs, query({ source: 'snapshot', structure: 'editable' }))).toEqual([refs[0]]);
    expect(projectSourceInventory(refs)).toEqual({ snapshots: 3, linkedFiles: 1, cloudPlaceholders: 1,
      otherDeviceFiles: 1, editableSnapshots: 1, flattenedSnapshots: 1, unspecifiedSnapshots: 1,
      withVersions: 1, withoutVersions: 5 });
  });

  it.each([{ from: '2026-02-30' }, { toInvalid: true }, { from: '2026-10-04', to: '2026-10-03' }])(
    'refuses malformed or inverted date scopes: %j', (patch) => {
      expect(projectPhotoDateError(query(patch))).not.toBeNull();
      expect(filterProjectPhotos([ref('photo')], query(patch))).toEqual([]);
    });

  it('includes the full local To day and excludes missing capture facts under a date bound', () => {
    const refs = [ref('start', { capture: { capturedAt: new Date(2026, 9, 3, 0).getTime() } }),
      ref('end', { capture: { capturedAt: new Date(2026, 9, 3, 23, 59, 59, 999).getTime() } }),
      ref('next', { capture: { capturedAt: new Date(2026, 9, 4, 0).getTime() } }), ref('unknown')];
    expect(filterProjectPhotos(refs, query({ from: '2026-10-03', to: '2026-10-03' }))).toEqual(refs.slice(0, 2));
    expect(filterProjectPhotos(refs, query({ capture: 'unknown' }))).toEqual([refs[3]]);
  });

  it('retains a missing camera choice as an empty scope and distinguishes a camera named Unknown', () => {
    const known = ref('known', { capture: { model: 'Unknown' } });
    const missing = ref('missing');
    expect(projectPhotoCameraOptions([known, missing], 'camera:Removed')).toEqual([
      { value: 'camera:Removed', label: 'Removed' }, { value: 'camera:Unknown', label: 'Unknown' },
    ]);
    expect(filterProjectPhotos([known, missing], query({ camera: 'camera:Removed' }))).toEqual([]);
    expect(filterProjectPhotos([known, missing], query({ camera: 'camera:Unknown' }))).toEqual([known]);
    expect(filterProjectPhotos([known, missing], query({ camera: 'unknown' }))).toEqual([missing]);
  });

  it.each([{ source: 'remote-pending' }, { structure: 'flattened' }, { versions: 'recorded' },
    { size: '1000-or-larger' }, { shape: 'square' }, { lookState: 'needs-check' }] as const)(
    'includes each new criterion in active, reveal and focus identity: %j', (patch) => {
      const refs = [ref('target')];
      const narrowed = query(patch);
      expect(projectPhotoQueryActive(narrowed)).toBe(true);
      expect(projectPhotoHitNeedsReset(refs, narrowed, 'target')).toBe(true);
      expect(projectPhotoHitNeedsReset(refs, narrowed, 'missing')).toBe(false);
      expect(projectTileCullViewKey(narrowed, 'title-asc', 0)).not.toBe(projectTileCullViewKey(query(), 'title-asc', 0));
      expect(projectPhotoQueryActive(query())).toBe(false);
      expect(projectPhotoHitNeedsReset(refs, query(), 'target')).toBe(false);
    });

  it('finds photos by matched SKU, product handle, or product title alongside photo title', () => {
    const locker = ref('img-01', {
      title: 'photo-001',
      width: 1200,
      height: 1200,
      product: {
        sku: '61362GY-A',
        handle: 'standard-metal-locker-gray',
        title: 'Single Tier Locker',
      },
    });
    const mailbox = ref('img-02', {
      title: 'photo-002',
      width: 480,
      height: 480,
      product: {
        sku: 'MB-3705D',
        handle: 'vertical-mailbox-3-doors',
        title: 'Surface Mounted Mailbox',
      },
    });
    const unmatched = ref('img-03', { title: 'band-room-scene' });
    const all = [locker, mailbox, unmatched];

    expect(filterProjectPhotos(all, query({ title: '61362gy' }))).toEqual([locker]);
    expect(filterProjectPhotos(all, query({ title: 'vertical-mailbox' }))).toEqual([mailbox]);
    expect(filterProjectPhotos(all, query({ title: 'Single Tier' }))).toEqual([locker]);
    expect(filterProjectPhotos(all, query({ title: 'band-room' }))).toEqual([unmatched]);
    expect(filterProjectPhotos(all, query({ title: '61362gy', size: '1000-or-larger', shape: 'square' }))).toEqual([locker]);
    expect(filterProjectPhotos(all, query({ title: '61362gy', size: 'under-500' }))).toEqual([]);
  });

  it('filters by shorter-side size, shape and look state and combines with existing criteria', () => {
    const refs = [
      ref('tiny-square', { width: 320, height: 320, flag: 'pick' }),
      ref('med-tall', { width: 543, height: 1000, flag: 'pick' }),
      ref('large-square', { width: 1000, height: 1000 }),
      ref('large-wide', { width: 1775, height: 1087 }),
    ];
    const lookStates = new Map([
      ['tiny-square', 'needs-check' as const],
      ['med-tall', 'ready' as const],
      ['large-square', 'kept' as const],
    ]);

    expect(filterProjectPhotos(refs, query({ size: 'under-500' })).map(item => item.id)).toEqual(['tiny-square']);
    expect(filterProjectPhotos(refs, query({ size: 'under-1000' })).map(item => item.id)).toEqual(['tiny-square', 'med-tall']);
    expect(filterProjectPhotos(refs, query({ size: '1000-or-larger' })).map(item => item.id)).toEqual(['large-square', 'large-wide']);

    expect(filterProjectPhotos(refs, query({ shape: 'square' })).map(item => item.id)).toEqual(['tiny-square', 'large-square']);
    expect(filterProjectPhotos(refs, query({ shape: 'wide' })).map(item => item.id)).toEqual(['large-wide']);
    expect(filterProjectPhotos(refs, query({ shape: 'tall' })).map(item => item.id)).toEqual(['med-tall']);

    expect(filterProjectPhotos(refs, query({ lookState: 'kept' }), lookStates).map(item => item.id)).toEqual(['large-square']);
    expect(filterProjectPhotos(refs, query({ lookState: 'ready' }), lookStates).map(item => item.id)).toEqual(['med-tall']);
    expect(filterProjectPhotos(refs, query({ lookState: 'needs-check' }), lookStates).map(item => item.id)).toEqual(['tiny-square']);
    expect(filterProjectPhotos(refs, query({ lookState: 'none' }), lookStates).map(item => item.id)).toEqual(['large-wide']);

    expect(filterProjectPhotos(refs, query({ size: 'under-1000', shape: 'tall', flag: 'pick', lookState: 'ready' }), lookStates).map(item => item.id))
      .toEqual(['med-tall']);
  });
});

describe('fixed photos in the look filter', () => {
  it('filters fixed photos under the fixed look and keeps them out of needs-check', () => {
    const refs = [ref('fixed'), ref('check'), ref('kept')];
    const states = new Map<string, ProjectPhotoResolvedLookState>([['fixed', 'fixed'], ['check', 'needs-check'], ['kept', 'kept']]);
    expect(filterProjectPhotos(refs, query({ lookState: 'fixed' }), states)).toEqual([refs[0]]);
    expect(filterProjectPhotos(refs, query({ lookState: 'needs-check' }), states)).toEqual([refs[1]]);
  });

  it('gives the same results as before when no photo is fixed', () => {
    const refs = [ref('a'), ref('b'), ref('c')];
    const states = new Map<string, ProjectPhotoResolvedLookState>([['a', 'needs-check'], ['b', 'kept']]);
    expect(filterProjectPhotos(refs, query({ lookState: 'needs-check' }), states)).toEqual([refs[0]]);
    expect(filterProjectPhotos(refs, query({ lookState: 'none' }), states)).toEqual([refs[2]]);
    expect(filterProjectPhotos(refs, query(), states)).toEqual(refs);
  });
});

describe('the photos left alone as a look filter', () => {
  const refs = [ref('a', { flag: 'pick' }), ref('b'), ref('c', { flag: 'pick' }), ref('d')];
  const states = new Map<string, ProjectPhotoResolvedLookState>([['a', 'kept'], ['b', 'needs-check']]);

  it('returns exactly the photos in the set, in the grid\'s order, whatever their look state', () => {
    expect(filterProjectPhotos(refs, query({ lookState: 'left-alone' }), states, new Set(['d', 'a', 'gone'])).map(item => item.id)).toEqual(['a', 'd']);
    expect(filterProjectPhotos(refs, query({ lookState: 'left-alone' }), undefined, new Set(['c'])).map(item => item.id)).toEqual(['c']);
  });

  it('returns none when the set is absent or empty, never every photo', () => {
    expect(filterProjectPhotos(refs, query({ lookState: 'left-alone' }), states)).toEqual([]);
    expect(filterProjectPhotos(refs, query({ lookState: 'left-alone' }), states, new Set())).toEqual([]);
  });

  it('combines with the other filters and counts as an active filter', () => {
    const set = new Set(['a', 'b', 'd']);
    expect(filterProjectPhotos(refs, query({ lookState: 'left-alone', flag: 'pick' }), states, set).map(item => item.id)).toEqual(['a']);
    expect(filterProjectPhotos(refs, query({ lookState: 'left-alone', title: 'd port' }), states, set).map(item => item.id)).toEqual(['d']);
    expect(projectPhotoQueryActive(query({ lookState: 'left-alone' }))).toBe(true);
  });

  it('leaves every other look filter blind to the set', () => {
    const set = new Set(['c', 'd']);
    expect(filterProjectPhotos(refs, query({ lookState: 'none' }), states, set).map(item => item.id)).toEqual(['c', 'd']);
    expect(filterProjectPhotos(refs, query({ lookState: 'kept' }), states, set).map(item => item.id)).toEqual(['a']);
    expect(filterProjectPhotos(refs, query(), states, set)).toEqual(refs);
  });

  it('is named for what it is in the grid\'s own filter chip, not as photos with no look yet', () => {
    expect(projectPhotoActiveFilters(query({ lookState: 'left-alone' }))[0]?.label).toBe('Left alone');
    expect(projectPhotoActiveFilters(query({ lookState: 'none' }))[0]?.label).toBe('No look yet');
  });

  it('asks for a reset when a search hit is not among the photos left alone', () => {
    const narrowed = query({ lookState: 'left-alone' });
    expect(projectPhotoHitNeedsReset(refs, narrowed, 'a', states, new Set(['a']))).toBe(false);
    expect(projectPhotoHitNeedsReset(refs, narrowed, 'b', states, new Set(['a']))).toBe(true);
    expect(projectPhotoHitNeedsReset(refs, narrowed, 'a', states)).toBe(true);
  });
});

describe('changed-since-export photo filter', () => {
  const refs = [ref('a', { flag: 'pick' }), ref('b'), ref('c', { flag: 'pick' }), ref('d')];
  const states = new Map<string, ProjectPhotoResolvedLookState>([['a', 'kept'], ['b', 'needs-check']]);

  it('filters to the supplied changed ID set and shows 0 photos when empty or absent', () => {
    const changed = query({ lookState: 'changed-since-export' });
    expect(filterProjectPhotos(refs, changed, states, new Set(['a']), new Set(['b', 'd'])).map(item => item.id)).toEqual(['b', 'd']);
    expect(filterProjectPhotos(refs, changed, states, new Set(['a']), new Set())).toEqual([]);
    expect(filterProjectPhotos(refs, changed, states, new Set(['a']))).toEqual([]);
    expect(projectPhotoQueryActive(changed)).toBe(true);
    expect(projectPhotoActiveFilters(changed)[0]?.label).toBe('Changed since last export');
  });

  it('asks for a reset when a search hit is not among the changed photos', () => {
    const narrowed = query({ lookState: 'changed-since-export' });
    expect(projectPhotoHitNeedsReset(refs, narrowed, 'b', states, undefined, new Set(['b']))).toBe(false);
    expect(projectPhotoHitNeedsReset(refs, narrowed, 'a', states, undefined, new Set(['b']))).toBe(true);
    expect(projectPhotoHitNeedsReset(refs, narrowed, 'b', states)).toBe(true);
  });
});

describe('multi-token search and list matching', () => {
  const lockerA = ref('img-01', {
    title: 'photo-001.jpg',
    flag: 'pick',
    product: { sku: '3700', handle: 'locker-3700', title: 'Single Tier Locker' },
  });
  const lockerB = ref('img-02', {
    title: 'photo-002.jpg',
    product: { sku: '3700', handle: 'locker-3700', title: 'Single Tier Locker' },
  });
  const lockerLong = ref('img-03', {
    title: 'photo-003.jpg',
    product: { sku: '37001', handle: 'locker-37001', title: 'Double Tier Locker' },
  });
  const mailbox = ref('img-04', {
    title: 'MB-3705D',
    product: { sku: 'MB-3705D', handle: 'vertical-mailbox', title: 'Surface Mounted Mailbox' },
  });
  const bench = ref('img-05', { title: 'bench-oak-shot.png' });
  const all = [lockerA, lockerB, lockerLong, mailbox, bench];

  it('splits queries on comma, tab, or newline and matches any token while preserving spaces inside tokens', () => {
    expect(parseProjectPhotoSearchTokens(' 37001, vertical-mailbox\tbench-oak\nSingle Tier ')).toEqual([
      '37001', 'vertical-mailbox', 'bench-oak', 'single tier',
    ]);
    expect(parseProjectPhotoSearchTokens(' , \t \n ')).toEqual([]);

    expect(filterProjectPhotos(all, query({ title: '37001, vertical-mailbox' }))).toEqual([lockerLong, mailbox]);
    expect(filterProjectPhotos(all, query({ title: 'bench-oak\tSingle Tier' }))).toEqual([lockerA, lockerB, bench]);
    expect(filterProjectPhotos(all, query({ title: '37001\nbench-oak\n' }))).toEqual([lockerLong, bench]);
    expect(filterProjectPhotos(all, query({ title: '37001, vertical-mailbox', flag: 'pick' }))).toEqual([]);
    expect(filterProjectPhotos(all, query({ title: 'Single Tier, vertical-mailbox', flag: 'pick' }))).toEqual([lockerA]);
    // Delimiter-only queries produce no tokens and do not wipe out the grid.
    expect(filterProjectPhotos(all, query({ title: ',,,\t' }))).toEqual(all);
    expect(projectPhotoHitNeedsReset(all, query({ title: '37001, vertical-mailbox' }), 'img-04')).toBe(false);
    expect(projectPhotoHitNeedsReset(all, query({ title: '37001, vertical-mailbox' }), 'img-05')).toBe(true);
  });

  it('matches pasted lists by exact SKU, handle, title, or stem first, falls back to substring, and reports unmatched entries', () => {
    const result = matchPhotosFromList(all, [
      '3700',
      'MB-3705D.jpg',
      'bench-oak-shot',
      'MISSING-SKU-1',
      '3700',
      'missing-sku-1',
      'Double Tier',
    ].join('\n'));
    // Exact "3700" matches both angles of SKU 3700 without pulling in 37001; "Double Tier" falls back to substring.
    expect(result.matchedIds).toEqual(['img-01', 'img-02', 'img-03', 'img-04', 'img-05']);
    expect(result.unmatched).toEqual(['MISSING-SKU-1']);
    expect(result.entryCount).toBe(5);

    const exactOnly = matchPhotosFromList(all, '3700, NO-SUCH-ITEM');
    expect(exactOnly.matchedIds).toEqual(['img-01', 'img-02']);
    expect(exactOnly.unmatched).toEqual(['NO-SUCH-ITEM']);
    expect(exactOnly.entryCount).toBe(2);

    expect(matchPhotosFromList(all, '  , \n \t ')).toEqual({ matchedIds: [], unmatched: [], entryCount: 0 });
  });
});
