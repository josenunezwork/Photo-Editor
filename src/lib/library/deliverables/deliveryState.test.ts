import { describe, expect, it } from 'vitest';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { planRestoreProjectDocumentVersionV1 } from '@/lib/library/libraryVersionActions';
import { DESTINATION_STARTERS, freeDestinationName, parseDestination, recipeFingerprint, type ProjectDestination } from './destination';
import { destinationDelivery, parseDeliveryRow, photoVersionKey, photosToDeliver, type DeliveryChoiceRow, type DeliveryRow } from './deliveryState';
import { NO_PHOTO_DECISIONS, type PhotoDecisions } from './photoStanding';

const photo = (id: string, tile: string, extra: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef => ({
  id, title: id, width: 100, height: 100, layerCount: 1, thumbnail: null, addedAt: 5, revisionAtAdd: 1,
  source: { kind: 'snapshot', tileDocumentId: tile, fidelity: 'editable' }, ...extra,
} as LibraryDocumentRef);

const shop: ProjectDestination = {
  v: 1, projectId: 'p', projectCreatedAt: 1, id: 'd', name: 'Web shop', recipe: DESTINATION_STARTERS.shop, createdAt: 2, updatedAt: 2,
};
const row = (ref: LibraryDocumentRef, extra: Partial<DeliveryRow> = {}): DeliveryRow => ({
  v: 1, projectId: 'p', projectCreatedAt: 1, destinationId: 'd', photoId: ref.id, version: photoVersionKey(ref)!,
  recipe: recipeFingerprint(shop.recipe), at: 10, via: 'folder', receiptId: 'r', ...extra,
});
const rows = (...list: DeliveryRow[]) => new Map(list.map(entry => [entry.photoId, entry]));
const choice = (photoId: string, value: DeliveryChoiceRow['choice']): [string, DeliveryChoiceRow] =>
  [photoId, { v: 1, projectId: 'p', projectCreatedAt: 1, destinationId: 'd', photoId, choice: value, at: 1 }];
const states = (documents: readonly LibraryDocumentRef[], deliveries: ReadonlyMap<string, DeliveryRow>, destination = shop, choices = new Map<string, DeliveryChoiceRow>()) =>
  Object.fromEntries(destinationDelivery(destination, documents, deliveries, choices, NO_PHOTO_DECISIONS).photos.map(entry => [entry.ref.id, entry.state]));

describe('where a photo stands with a destination', () => {
  it('is never exported, then current, then changed by an edit', () => {
    const before = photo('a', 't1');
    expect(states([before], new Map())).toEqual({ a: 'never' });
    expect(states([before], rows(row(before)))).toEqual({ a: 'current' });
    expect(states([photo('a', 't2', { revisionAtAdd: 2 })], rows(row(before)))).toEqual({ a: 'changed' });
  });

  it('is not changed once the exported version is restored through the version history', () => {
    const exported = photo('a', 't1');
    const edited = photo('a', 't2', {
      revisionAtAdd: 2,
      versions: [{ id: 'v1', tileDocumentId: 't1', savedAt: 20, estimatedBytes: 1, revisionAtSave: 1, fidelity: 'editable' }],
    } as Partial<LibraryDocumentRef>);
    const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 30, documents: [edited] } as unknown as LibraryProject;
    const restored = planRestoreProjectDocumentVersionV1(project, 'a', 'v1', 'v2', 40).project!.documents[0]!;
    const ledger = rows(row(exported));
    expect(states(project.documents, ledger)).toEqual({ a: 'changed' });
    expect(restored.source).toMatchObject({ tileDocumentId: 't1' });
    // The history grew on the way, so this is not simply the same record again.
    expect(restored.versions).not.toEqual(exported.versions);
    expect(states([restored], ledger)).toEqual({ a: 'current' });
  });

  it('ignores the row of a removed photo, and answers from it again when the photo comes back', () => {
    const a = photo('a', 't1'), b = photo('b', 't2');
    const ledger = rows(row(a), row(b));
    expect(destinationDelivery(shop, [b], ledger, new Map(), NO_PHOTO_DECISIONS).counts).toEqual({ current: 1, changed: 0, never: 0, held: 0, 'left-out': 0 });
    expect(states([a, b], ledger)).toEqual({ a: 'current', b: 'current' });
  });

  it('is changed by new settings, and current again when they are put back', () => {
    const a = photo('a', 't1');
    const smaller = { ...shop, recipe: { ...shop.recipe, width: 1000 } };
    const delivery = destinationDelivery(smaller, [a], rows(row(a)), new Map(), NO_PHOTO_DECISIONS);
    expect(delivery.photos[0]).toMatchObject({ state: 'changed', changed: 'settings' });
    expect(delivery.settingsOnly).toBe(1);
    expect(destinationDelivery(smaller, [photo('a', 't9')], rows(row(a)), new Map(), NO_PHOTO_DECISIONS).photos[0]).toMatchObject({ changed: 'both' });
    expect(states([a], rows(row(a)), { ...smaller, recipe: { ...shop.recipe } })).toEqual({ a: 'current' });
  });

  it('is not changed by a rename, a rating or a setting the files do not use', () => {
    const a = photo('a', 't1');
    expect(states([{ ...a, title: 'New', rating: 5 }], rows(row(a)))).toEqual({ a: 'current' });
    expect(recipeFingerprint({ ...shop.recipe, longEdge: 99 })).toBe(recipeFingerprint(shop.recipe));
    expect(recipeFingerprint({ ...shop.recipe, format: 'png', maxFileKb: 100 })).toBe(recipeFingerprint({ ...shop.recipe, format: 'png' }));
    // Old fit destinations without fitBy keep the exact same fingerprint as fitBy: 'long-edge', while 'width' differs.
    expect(recipeFingerprint({ ...DESTINATION_STARTERS.email, fitBy: 'long-edge' })).toBe(recipeFingerprint(DESTINATION_STARTERS.email));
    expect(recipeFingerprint({ ...DESTINATION_STARTERS.email, fitBy: 'width' })).not.toBe(recipeFingerprint(DESTINATION_STARTERS.email));
  });

  it('tracks over-cap deliveries on current photos across sessions and clears them when edited or re-exported under limit', () => {
    const a = photo('a', 't1'), b = photo('b', 't2');
    const over = row(a, { overCap: true });
    expect(parseDeliveryRow(over)).toEqual(over);
    expect(parseDeliveryRow({ ...over, overCap: false })).toBeNull();
    expect(destinationDelivery(shop, [a, b], rows(over, row(b)), new Map(), NO_PHOTO_DECISIONS).overCap).toBe(1);
    expect(destinationDelivery(shop, [photo('a', 't2'), b], rows(over, row(b)), new Map(), NO_PHOTO_DECISIONS).overCap).toBe(0);
    expect(destinationDelivery(shop, [a, b], rows(row(a), row(b)), new Map(), NO_PHOTO_DECISIONS).overCap).toBe(0);
  });

  it('leaves out culled rejects and the photos a person chose, and a choice can bring a reject back', () => {
    const a = photo('a', 't1'), b = photo('b', 't2', { flag: 'reject' }), c = photo('c', 't3');
    const delivery = destinationDelivery(shop, [a, b, c], new Map(), new Map([choice('c', 'leave-out')]), NO_PHOTO_DECISIONS);
    expect(delivery.photos.map(entry => [entry.state, entry.why])).toEqual([['never', undefined], ['left-out', 'reject'], ['left-out', 'choice']]);
    expect(photosToDeliver(delivery).map(ref => ref.id)).toEqual(['a']);
    expect(states([a, b], new Map(), shop, new Map([choice('b', 'include')]))).toEqual({ a: 'never', b: 'never' });
    // Nothing but rejects is a project that was never culled.
    expect(states([b], new Map())).toEqual({ b: 'never' });
  });

  it('holds an unkept result until it is decided, sends a chosen original, and never sends a photo left out of the project', () => {
    const refs = ['held', 'sent', 'original', 'fixed', 'out'].map(id => photo(id, `t-${id}`, id === 'out' ? { flag: 'reject' } : {}));
    const decisions: PhotoDecisions = {
      lookStates: new Map(refs.map(ref => [ref.id, 'needs-check'] as const)),
      fixKinds: new Map([['original', 'original'], ['fixed', 'by-hand'], ['out', 'left-out']]),
    };
    // Not even a destination's own Include brings back a photo left out of the project.
    const delivery = destinationDelivery(shop, refs, rows(row(refs[1]!)), new Map([choice('out', 'include')]), decisions);
    expect(delivery.photos.map(entry => entry.state)).toEqual(['held', 'current', 'never', 'never', 'left-out']);
    expect(delivery.photos.filter(entry => entry.original).map(entry => entry.ref.id)).toEqual(['original']);
    expect(photosToDeliver(delivery).map(ref => ref.id)).toEqual(['original', 'fixed']);
  });

  it('does not count a photo whose file is on another device', () => {
    const away = photo('a', 't1', { source: { kind: 'placeholder', reason: 'other-device' } } as unknown as Partial<LibraryDocumentRef>);
    expect(photoVersionKey(away)).toBeNull();
    expect(destinationDelivery(shop, [away], new Map(), new Map(), NO_PHOTO_DECISIONS).photos).toEqual([]);
  });

  it('knows a linked photo by its link, revision and replacement', () => {
    const linked = photo('a', '', { source: { kind: 'handle', handle: {} } } as unknown as Partial<LibraryDocumentRef>);
    expect(parseDeliveryRow(row(linked))).toEqual(row(linked));
    expect(states([linked], rows(row(linked)))).toEqual({ a: 'current' });
    expect(states([{ ...linked, revisionAtAdd: 2 }], rows(row(linked)))).toEqual({ a: 'changed' });
    // Another app saved over the linked file after the export (at 10).
    const state = (time: number) => destinationDelivery(shop, [linked], rows(row(linked)), new Map(), NO_PHOTO_DECISIONS, new Map([['a', time]])).photos[0]!.state;
    expect([state(9), state(11)]).toEqual(['current', 'changed']);
  });
});

describe('destination rows', () => {
  it('round-trips every starter and refuses a row with one bad field', () => {
    for (const recipe of Object.values(DESTINATION_STARTERS)) expect(parseDestination({ ...shop, recipe })).toEqual({ ...shop, recipe });
    const withWidth = { ...shop, recipe: { ...DESTINATION_STARTERS.email, fitBy: 'width' as const } };
    expect(parseDestination(withWidth)).toEqual(withWidth);
    for (const bad of [
      { v: 2 }, { name: '' }, { name: ' a ' }, { id: 'a/b' }, { recipe: { ...shop.recipe, width: 1 } },
      { recipe: { ...shop.recipe, fitBy: 'height' } },
      { recipe: { ...shop.recipe, background: 'red' } }, { recipe: { ...shop.recipe, format: 'gif' } }, { recipe: { ...shop.recipe, quality: 80.5 } },
    ]) expect(parseDestination({ ...shop, ...bad })).toBeNull();
  });

  it('never gives two destinations one name', () => {
    expect(freeDestinationName('Shop', [])).toBe('Shop');
    expect(freeDestinationName('Shop', ['shop', 'Shop 2'])).toBe('Shop 3');
  });
});
