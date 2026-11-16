import { describe, expect, it } from 'vitest';

import { labeledDocumentTabs } from './documentTabLabels';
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

  it('avoids a collision with a document that already has a numeric name', () => {
    expect(labeledDocumentTabs(tabs('photo', 'photo', 'photo (2)', 'photo')).map((tab) => tab.title))
      .toEqual(['photo', 'photo (3)', 'photo (2)', 'photo (4)']);
  });
});
