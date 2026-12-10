import { describe, expect, it } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { sharedMenuMarks } from './projectMenuMarks';

const photo = (id: string, extra: Record<string, unknown> = {}): LibraryDocumentRef => ({ id, title: id, width: 8, height: 6,
  layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: id }, ...extra } as LibraryDocumentRef);

describe('sharedMenuMarks', () => {
  it('reports a flag every photo shares', () => {
    expect(sharedMenuMarks([photo('a', { flag: 'pick' }), photo('b', { flag: 'pick' })]).flag).toBe('pick');
    expect(sharedMenuMarks([photo('a', { flag: 'reject' }), photo('b', { flag: 'reject' })]).flag).toBe('reject');
  });
  it('reports null when none has a flag or rating', () => {
    expect(sharedMenuMarks([photo('a'), photo('b')])).toEqual({ flag: null, rating: null });
  });
  it('reports undefined when the flags or ratings differ', () => {
    expect(sharedMenuMarks([photo('a', { flag: 'pick' }), photo('b', { flag: 'reject' })]).flag).toBeUndefined();
    expect(sharedMenuMarks([photo('a', { flag: 'pick' }), photo('b')]).flag).toBeUndefined();
    expect(sharedMenuMarks([photo('a', { rating: 3 }), photo('b', { rating: 4 })]).rating).toBeUndefined();
    expect(sharedMenuMarks([photo('a', { rating: 3 }), photo('b')]).rating).toBeUndefined();
  });
  it('reports equal ratings', () => {
    expect(sharedMenuMarks([photo('a', { rating: 4 }), photo('b', { rating: 4 })]).rating).toBe(4);
  });
  it('reads one photo as itself', () => {
    expect(sharedMenuMarks([photo('a', { flag: 'pick', rating: 2 })])).toEqual({ flag: 'pick', rating: 2 });
    expect(sharedMenuMarks([photo('a')])).toEqual({ flag: null, rating: null });
  });
});
