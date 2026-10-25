import { describe, expect, it } from 'vitest';

import { generalImageBindingMatches, generalImageDimensionsAreAdmissible, generalImagePixelsAreAdmissible, generalImageSignalIsLive } from './generalImageCanvasSafety';

describe('general image canvas safety', () => {
  it('rejects malformed and over-limit candidate pixels before a resource can be allocated', () => {
    expect(generalImagePixelsAreAdmissible({ width: 1, height: 1, rgbaBase64: 'AQIDBA==' })).toBe(true);
    expect(generalImagePixelsAreAdmissible({ width: 1, height: 1, rgbaBase64: 'not base64' })).toBe(false);
    expect(generalImagePixelsAreAdmissible({ width: 2049, height: 2048, rgbaBase64: '' })).toBe(false);
    expect(generalImageDimensionsAreAdmissible(2048, 2048)).toBe(true);
    expect(generalImageDimensionsAreAdmissible(2049, 2048)).toBe(false);
  });

  it('requires the exact source identity, revision, and renderer generation', () => {
    const binding = { documentId: 'document-a', revision: 4, generation: 7 } as const;
    expect(generalImageBindingMatches(binding, { id: 'document-a', revision: 4 }, 7)).toBe(true);
    expect(generalImageBindingMatches(binding, { id: 'document-a', revision: 5 }, 7)).toBe(false);
    expect(generalImageBindingMatches(binding, { id: 'document-b', revision: 4 }, 7)).toBe(false);
    expect(generalImageBindingMatches(binding, { id: 'document-a', revision: 4 }, 8)).toBe(false);
  });

  it('treats Stop as a revocation fence', () => {
    const controller = new AbortController();
    expect(generalImageSignalIsLive(controller.signal)).toBe(true);
    controller.abort();
    expect(generalImageSignalIsLive(controller.signal)).toBe(false);
  });
});
