import { describe, expect, it } from 'vitest';
import type { ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import { resultBeforeKey, resultGridOrder, resultGridShown, resultNeedsYou } from './resultGridOrder';

const run = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const ordinal = (id: string) => { const at = run.indexOf(id); return at < 0 ? undefined : at; };
const order = (photos: string[], states: Record<string, ProjectPhotoResolvedLookState>, difference?: Record<string, number>) =>
  resultGridOrder({ photos, idOf: id => id, states: new Map(Object.entries(states)), runOrdinal: ordinal,
    difference: difference ? new Map(Object.entries(difference)) : undefined });

describe('resultGridOrder', () => {
  it('pins the photos that need the person first, in run order, whatever the grid sort', () => {
    const result = order(['h', 'c', 'a', 'f'], { h: 'needs-check', c: 'ready', a: 'held', f: 'needs-check' });
    expect(result.pinned).toEqual(['a', 'f', 'h']);
    expect(result.order.slice(0, 3)).toEqual(['a', 'f', 'h']);
  });

  it('orders ready photos most changed first when a difference was measured, ties in the grid\'s order', () => {
    const result = order(['c', 'b', 'a', 'd'], { a: 'ready', b: 'ready', c: 'ready', d: 'ready' }, { a: 0.2, b: 1.4, c: 0.2, d: 3 });
    expect(result.ready).toEqual(['d', 'b', 'c', 'a']);
  });

  it('keeps the person\'s sort for ready photos when nothing was measured: results never shuffle the grid into run order', () => {
    // Newest first on the page (h … a); the run listed them a … h.
    const sorted = ['h', 'g', 'f', 'e', 'd', 'c', 'b', 'a'];
    const allReady = order(sorted, Object.fromEntries(sorted.map(id => [id, 'ready' as const])));
    expect(allReady.order).toEqual(sorted);
    // The same order once they are kept, so Keep does not flip the grid back.
    expect(order(sorted, Object.fromEntries(sorted.map(id => [id, 'kept' as const]))).order).toEqual(sorted);
    // Only the photos that need the person move, to the front.
    expect(order(sorted, { ...Object.fromEntries(sorted.map(id => [id, 'ready' as const])), c: 'needs-check', f: 'held' }).order)
      .toEqual(['c', 'f', 'h', 'g', 'e', 'd', 'b', 'a']);
  });

  it('puts the divider at the first ready photo under the threshold, counting the pinned row', () => {
    const result = order(['a', 'b', 'c', 'd', 'e'], { a: 'needs-check', b: 'ready', c: 'ready', d: 'ready', e: 'kept' }, { b: 2, c: 0, d: 0.5 });
    expect(result.order).toEqual(['a', 'b', 'd', 'c', 'e']);
    expect(result.dividerIndex).toBe(3);
  });

  it('draws no divider when every ready photo is big or every one is small', () => {
    expect(order(['a', 'b'], { a: 'ready', b: 'ready' }, { a: 1, b: 2 }).dividerIndex).toBeNull();
    expect(order(['a', 'b'], { a: 'ready', b: 'ready' }).dividerIndex).toBeNull();
  });

  it('puts kept, fixed, left-out and untouched photos last in their given order', () => {
    const result = order(['x', 'a', 'b', 'y', 'c', 'd'], { x: 'kept', a: 'ready', b: 'fixed', c: 'needs-check', d: 'none' });
    expect(result.order).toEqual(['c', 'a', 'x', 'b', 'y', 'd']);
    expect(result.rest).toEqual(['x', 'b', 'y', 'd']);
  });

  it('sorts photos outside the run after those in it', () => {
    expect(order(['z', 'b'], { z: 'needs-check', b: 'needs-check' }).pinned).toEqual(['b', 'z']);
  });

  it('counts a check and a held draft as needing the person, nothing else', () => {
    expect(resultNeedsYou('needs-check')).toBe(true);
    expect(resultNeedsYou('held')).toBe(true);
    for (const state of ['ready', 'kept', 'fixed', 'none', undefined] as const) expect(resultNeedsYou(state)).toBe(false);
  });
});

describe('resultGridShown and the B key', () => {
  it('shows results only when some photo is ready or needs the person', () => {
    expect(resultGridShown(order(['a', 'b'], { a: 'kept', b: 'none' }))).toBe(false);
    expect(resultGridShown(order(['a'], { a: 'ready' }))).toBe(true);
    expect(resultGridShown(order(['a'], { a: 'needs-check' }))).toBe(true);
  });

  it('holds Before on a bare B outside text fields only', () => {
    const key = (patch: Partial<Parameters<typeof resultBeforeKey>[0]>) => resultBeforeKey({ key: 'b', metaKey: false, ctrlKey: false, altKey: false, target: { tagName: 'BUTTON' }, ...patch });
    expect(key({})).toBe(true);
    expect(key({ key: 'B' })).toBe(true);
    expect(key({ key: 'v' })).toBe(false);
    expect(key({ metaKey: true })).toBe(false);
    expect(key({ ctrlKey: true })).toBe(false);
    expect(key({ target: { tagName: 'INPUT' } })).toBe(false);
    expect(key({ target: { tagName: 'TEXTAREA' } })).toBe(false);
    expect(key({ target: { tagName: 'DIV', isContentEditable: true } })).toBe(false);
  });
});
