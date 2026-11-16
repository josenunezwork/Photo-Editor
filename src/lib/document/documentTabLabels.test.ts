import { describe, expect, it } from 'vitest';

import { assignDocumentTabLabels, labeledDocumentTabs } from './documentTabLabels';
import type { DocumentTabSummary } from './documentTabs';

const tabs = (...titles: string[]): DocumentTabSummary[] => titles.map((title, index) => ({
  id: String(index), title, kind: 'document', dirty: false, memoryBytes: 0,
}));

describe('document presentation names', () => {
  it('numbers duplicate names in opening order without renaming the documents', () => {
    const source = tabs('photo', 'other', 'photo', 'photo');
    expect(labeledDocumentTabs(source).map((tab) => tab.title)).toEqual(['photo', 'other', 'photo (2)', 'photo (3)']);
    expect(source.map((tab) => tab.title)).toEqual(['photo', 'other', 'photo', 'photo']);
  });

  it('retains suffixes when a middle or first tab closes and when tabs reorder', () => {
    const source = assignDocumentTabLabels(tabs('photo', 'photo', 'photo'));
    const remaining = assignDocumentTabLabels([source[0], source[2]], source);
    expect(labeledDocumentTabs(remaining).map(tab => tab.title)).toEqual(['photo', 'photo (3)']);
    expect(labeledDocumentTabs(assignDocumentTabLabels([source[2]], source))[0].title).toBe('photo (3)');
    expect(labeledDocumentTabs(assignDocumentTabLabels([...source].reverse(), source)).map(tab => tab.title))
      .toEqual(['photo (3)', 'photo (2)', 'photo']);
  });

  it('allocates new duplicates without taking a retained suffix', () => {
    const source = assignDocumentTabLabels(tabs('photo', 'photo', 'photo'));
    const next = assignDocumentTabLabels([source[0], source[2], { ...source[1], id: 'new', displayTitle: undefined }], source);
    expect(labeledDocumentTabs(next).map(tab => tab.title)).toEqual(['photo', 'photo (3)', 'photo (4)']);
  });

  it('drops a suffix when its document is renamed without renaming other tabs', () => {
    const source = assignDocumentTabLabels(tabs('photo', 'photo', 'photo'));
    const renamed = assignDocumentTabLabels(source.map(tab => tab.id === '1' ? { ...tab, title: 'other' } : tab), source);
    expect(labeledDocumentTabs(renamed).map(tab => tab.title)).toEqual(['photo', 'other', 'photo (3)']);
  });

  it('avoids a collision with a document that already has a numeric name', () => {
    expect(labeledDocumentTabs(tabs('photo', 'photo', 'photo (2)', 'photo')).map((tab) => tab.title))
      .toEqual(['photo', 'photo (3)', 'photo (2)', 'photo (4)']);
  });
});
