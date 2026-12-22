import { describe, expect, it } from 'vitest';

import { exportLimitText } from '@/lib/export/exportByteText';
import { EXPORT_DELIVERY_COPY } from '@/lib/export/exportDeliveryCopy';
import { EXPORT_BYTE_LIMIT_COPY, exportByteLimitEstimate, exportByteLimitPreview, exportByteLimitSummary } from './exportByteLimitCopy';
import { exportByteLimitPreviewGuidance } from './exportByteLimitModel';

describe('exportByteLimitPreviewGuidance', () => {
  it('says nothing without a limit and says the size is unknown without one', () => {
    expect(exportByteLimitPreviewGuidance(undefined, 500)).toBeNull();
    expect(exportByteLimitPreviewGuidance(1000, null)).toBe(EXPORT_BYTE_LIMIT_COPY.unknown);
    expect(exportByteLimitPreviewGuidance(1000, null, true)).toBe(EXPORT_BYTE_LIMIT_COPY.unknown);
  });

  it('checks a measured preview as the file and an estimate as an estimate', () => {
    expect(exportByteLimitPreviewGuidance(1000, 1500)).toBe(exportByteLimitPreview(1500, 1000));
    expect(exportByteLimitPreviewGuidance(1000, 1500, true)).toBe(exportByteLimitEstimate(1500, 1000));
    expect(exportByteLimitEstimate(1_200_000, 500_000)).toBe('This file: about 1.20 MB, over the 500 KB limit. The final file is checked again.');
    expect(exportByteLimitPreview(412_000, 500_000)).toBe('This file: 412 KB, within the 500 KB limit. The final file is checked again.');
    expect(exportByteLimitSummary(1_000_000)).toBe('File size limit: 1 MB.');
    expect(EXPORT_DELIVERY_COPY.tooLarge(1_200_000, 500_000)).toBe('This file is 1.20 MB, over the 500 KB limit, so it was not downloaded. Lower the quality or size, or raise the limit.');
    // Sizes a rounded read-out would make equal keep every byte.
    expect(exportByteLimitPreview(500_400, 500_000)).toContain('500,400 bytes, over the 500,000-byte limit');
  });
});

it('writes a limit exactly, in bytes when a short unit would round it', () => {
  expect([500, 500_000, 1_500_000, 1_234_567].map(exportLimitText)).toEqual(['500 bytes', '500 KB', '1.5 MB', '1,234,567 bytes']);
});
