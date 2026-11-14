import { describe, expect, it } from 'vitest';
import {
  exportPreviewAssetLabel, EXPORT_PREVIEW_ENCODED_LABEL, EXPORT_PREVIEW_IDLE_LABEL,
  EXPORT_PREVIEW_LOADING_LABEL, EXPORT_PREVIEW_SOURCE_ERROR_LABEL,
  EXPORT_PREVIEW_SOURCE_TOO_LARGE_LABEL, EXPORT_PREVIEW_SOURCE_UNSUPPORTED_LABEL,
} from './exportPreviewCopy';

describe('export preview asset status', () => {
  it.each(['source', 'encoded'] as const)('names idle and loading states before the retained %s asset', (source) => {
    expect(exportPreviewAssetLabel(source, null, 'idle')).toBe(EXPORT_PREVIEW_IDLE_LABEL);
    expect(exportPreviewAssetLabel(source, 'error', 'loading')).toBe(EXPORT_PREVIEW_LOADING_LABEL);
    expect(exportPreviewAssetLabel(source, null, 'loading')).not.toBe(EXPORT_PREVIEW_SOURCE_ERROR_LABEL);
  });
  it('retains distinct settled encoding, size, display and terminal failure captions', () => {
    expect(exportPreviewAssetLabel('encoded', null, 'ready')).toBe(EXPORT_PREVIEW_ENCODED_LABEL);
    expect(exportPreviewAssetLabel('source', 'too-large', 'ready')).toBe(EXPORT_PREVIEW_SOURCE_TOO_LARGE_LABEL);
    expect(exportPreviewAssetLabel('source', 'unsupported', 'ready')).toBe(EXPORT_PREVIEW_SOURCE_UNSUPPORTED_LABEL);
    expect(exportPreviewAssetLabel('source', 'error', 'ready')).toBe(EXPORT_PREVIEW_SOURCE_ERROR_LABEL);
    expect(exportPreviewAssetLabel('source', null, 'error')).toBe(EXPORT_PREVIEW_SOURCE_ERROR_LABEL);
  });
});
