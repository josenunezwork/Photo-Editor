import { describe, expect, it, vi } from 'vitest';

import { DESTINATION_STARTERS, recipeFingerprint, type ProjectDestination } from '@/lib/library/deliverables/destination';
import { destinationDelivery, type DeliveryRow } from '@/lib/library/deliverables/deliveryState';
import { countOutcome } from '@/lib/library/deliverables/deliveryReport';
import { preflight } from '@/lib/library/deliverables/preflight';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { ShownDeliveryReport } from '@/ui/projects/destinations/deliveryReports';
import { deliveryRun, type PlannedDelivery } from './deliveryRun';

const photo = (id: string, extra: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef => ({
  id, title: `Photo ${id}`, width: 3000, height: 2000, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `v-${id}`, fidelity: 'editable' }, ...extra,
} as LibraryDocumentRef);
const universe = [photo('a'), photo('b'), photo('c', { flag: 'reject' }), photo('d')];
const project: LibraryProject = { id: 'p', name: 'Spring', createdAt: 5, updatedAt: 5, documents: universe };
const destination = (id: string, name: string): ProjectDestination => ({
  v: 1, projectId: 'p', projectCreatedAt: 5, id, name, recipe: { ...DESTINATION_STARTERS['social-square'], nameTemplate: '{seq}' }, createdAt: 1, updatedAt: 1,
});
const plan = (place: ProjectDestination, rows: readonly DeliveryRow[] = [], drafts: readonly string[] = [], fixes: Record<string, 'original' | 'left-out'> = {}): PlannedDelivery => {
  const decisions = { lookStates: new Map(drafts.map(id => [id, 'ready' as const])), fixKinds: new Map(Object.entries(fixes)) };
  const delivery = destinationDelivery(place, universe, new Map(rows.map(row => [row.photoId, row])), new Map(), decisions);
  const checked = preflight({ recipe: place.recipe, wanted: delivery.photos.filter(({ state }) => state !== 'left-out' && state !== 'current').map(({ ref }) => ref),
    elsewhere: [], unsavedIds: new Set(), access: new Map(), decisions });
  return { delivery, preflight: checked, photos: checked.ready, skippedIds: new Set() };
};
const shop = destination('shop', 'Web Shop');
const social = destination('social', 'Social');
const delivered = (place: ProjectDestination, photoId: string): DeliveryRow => ({
  v: 1, projectId: 'p', projectCreatedAt: 5, destinationId: place.id, photoId, version: `s:v-${photoId}`,
  recipe: recipeFingerprint(place.recipe), at: 9, via: 'zip', receiptId: 'old',
});

function start(planned: readonly PlannedDelivery[], record = vi.fn((_rows: readonly DeliveryRow[]) => Promise.resolve())) {
  const reports: ShownDeliveryReport[] = [];
  const run = deliveryRun({ project, universe, planned, to: { kind: 'zip' }, conflictPolicy: 'keep-both', now: new Date(2026, 0, 5),
    store: { record }, onReport: report => reports.push(report) });
  return { run, record, reports };
}

describe('deliveryRun', () => {
  it('gives each destination its own folder and its own photos', () => {
    const { run } = start([plan(shop, [delivered(shop, 'a')]), plan(social)]);
    expect(run!.review.presetRuns!.map(part => [part.folderName, part.refs!.map(ref => ref.id)])).toEqual([['Web Shop', ['b', 'd']], ['Social', ['a', 'b', 'd']]]);
    expect(run!.review.documents.map(ref => ref.id)).toEqual(['a', 'b', 'd']);
  });

  it('keeps each destination’s folder when another one has nothing to send', () => {
    const slash = destination('slash', 'A/B'), colon = destination('colon', 'A:B');
    const folders = (planned: readonly PlannedDelivery[]) => start(planned).run!.review.presetRuns!.map(part => [part.presetId, part.folderName]);
    expect(folders([plan(slash), plan(colon), plan(social)])).toEqual([['slash', 'A_B'], ['colon', 'A_B (2)'], ['social', 'Social']]);
    const done = plan(slash, universe.map(ref => delivered(slash, ref.id)));
    expect(folders([done, plan(colon), plan(social)])).toEqual([['colon', 'A_B (2)'], ['social', 'Social']]);
  });

  it('notes exactly the photos a part proved, with the version, settings, and overCap flag', () => {
    const { run, record } = start([plan(shop), plan(social)]);
    run!.review.parts!.onPartDelivered!({ index: 1, receiptId: 'r', via: 'folder', photoIds: ['b', 'd'], overCapIds: ['d'] });
    expect(record).toHaveBeenCalledExactlyOnceWith([
      {
        v: 1, projectId: 'p', projectCreatedAt: 5, destinationId: 'social', photoId: 'b', version: 's:v-b',
        recipe: recipeFingerprint(social.recipe), at: expect.any(Number), via: 'folder', receiptId: 'r',
      },
      {
        v: 1, projectId: 'p', projectCreatedAt: 5, destinationId: 'social', photoId: 'd', version: 's:v-d',
        recipe: recipeFingerprint(social.recipe), at: expect.any(Number), via: 'folder', receiptId: 'r', overCap: true,
      },
    ]);
  });

  it('accounts for every photo in the report: out, failed, not reached and left out, with why', () => {
    const cappedShop: ProjectDestination = { ...shop, recipe: { ...shop.recipe, maxFileKb: 200 } };
    const { run, reports } = start([plan(cappedShop, [], ['d']), plan(social)]);
    run!.review.parts!.onPartsSettled!([
      { index: 0, delivered: ['a'], names: new Map([['a', '1.jpg']]), problems: new Map([['b', 'Could not be read.']]), overCap: new Set(['a']) },
    ]);
    const [first, second] = reports[0]!.sections;
    expect(first!.maxFileKb).toBe(200);
    expect(first!.rows).toEqual([
      { photo: 'Photo a', photoId: 'a', outcome: 'exported', file: 'Web Shop/1.jpg', reason: 'Larger than the file size limit', overCap: true },
      { photo: 'Photo b', outcome: 'problem', reason: 'Could not be read.' },
      { photo: 'Photo d', outcome: 'left-out', reason: 'Has a result you have not kept or put back' },
      { photo: 'Photo c', outcome: 'left-out', reason: 'Rejected' },
    ]);
    expect([countOutcome(second!, 'exported'), countOutcome(second!, 'not-reached')]).toEqual([0, 3]);
  });

  it('says in the report which files are originals and which photos were left out of the project', () => {
    const { run, reports } = start([plan(shop, [], ['a', 'b', 'd'], { a: 'original', d: 'left-out' })]);
    expect(run!.review.documents.map(ref => ref.id)).toEqual(['a']);
    run!.review.parts!.onPartsSettled!([{ index: 0, delivered: ['a'], names: new Map([['a', '1.jpg']]), problems: new Map(), overCap: new Set() }]);
    expect(reports[0]!.sections[0]!.rows).toEqual([
      { photo: 'Photo a', photoId: 'a', outcome: 'exported', file: '1.jpg', reason: 'Original, as you chose' },
      { photo: 'Photo b', outcome: 'left-out', reason: 'Has a result you have not kept or put back' },
      { photo: 'Photo c', outcome: 'left-out', reason: 'Rejected' },
      { photo: 'Photo d', outcome: 'left-out', reason: 'Left out of the project by you' },
    ]);
  });

  it('says the ZIP was not saved when nothing in it went out, and when the ledger refused the write', async () => {
    const { run, reports } = start([plan(shop)], vi.fn(() => Promise.reject(new Error('full'))));
    const parts = run!.review.parts!;
    parts.onPartsSettled!([{ index: 0, delivered: [], names: new Map(), problems: new Map(), overCap: new Set() }]);
    expect(reports.at(-1)!.sections[0]!.rows[0]).toMatchObject({ outcome: 'not-reached', reason: 'The ZIP was not saved.' });
    parts.onPartDelivered!({ index: 0, receiptId: 'r', via: 'zip', photoIds: ['a'] });
    await vi.waitFor(() => expect(reports.at(-1)!.unnoted).toBe(true));
  });
});
