import { describe, expect, it } from 'vitest';
import {
  exportPreviewAssetLabel, EXPORT_PREVIEW_ENCODED_LABEL, 
  EXPORT_PREVIEW_SOURCE_ERROR_LABEL,
  EXPORT_PREVIEW_SOURCE_TOO_LARGE_LABEL, EXPORT_PREVIEW_SOURCE_UNSUPPORTED_LABEL,
} from './exportPreviewCopy';

describe('export preview asset status', () => {
  it('retains distinct settled encoding, size, display and terminal failure captions', () => {
    expect(exportPreviewAssetLabel('encoded', null, 'ready')).toBe(EXPORT_PREVIEW_ENCODED_LABEL);
    expect(exportPreviewAssetLabel('source', 'too-large', 'ready')).toBe(EXPORT_PREVIEW_SOURCE_TOO_LARGE_LABEL);
    expect(exportPreviewAssetLabel('source', 'unsupported', 'ready')).toBe(EXPORT_PREVIEW_SOURCE_UNSUPPORTED_LABEL);
    expect(exportPreviewAssetLabel('source', 'error', 'ready')).toBe(EXPORT_PREVIEW_SOURCE_ERROR_LABEL);
    expect(exportPreviewAssetLabel('source', null, 'error')).toBe(EXPORT_PREVIEW_SOURCE_ERROR_LABEL);
  });
});
