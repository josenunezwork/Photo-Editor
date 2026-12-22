import { describe, expect, it } from 'vitest';
import { duplicateDocumentName } from './duplicateDocument';

describe('duplicateDocumentName', () => {
  it('drops the file ending and counts past copies that are open', () => {
    expect(duplicateDocumentName('scene.png', ['scene.png'])).toBe('scene copy');
    expect(duplicateDocumentName('scene.png', ['scene.png', 'scene copy'])).toBe('scene copy 2');
    expect(duplicateDocumentName('scene copy', ['scene.png', 'scene copy'])).toBe('scene copy 2');
    expect(duplicateDocumentName('Mr. Smith', ['Mr. Smith'])).toBe('Mr. Smith copy');
  });
});
