import { describe, expect, it } from 'vitest';

import { EXPORT_BYTE_LIMIT_COPY, exportByteLimitEstimate, exportByteLimitPreview } from './exportByteLimitCopy';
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
    expect(exportByteLimitEstimate(1500, 1000)).toMatch(/^Estimated file size: about .* above the maximum/u);
    expect(exportByteLimitEstimate(500, 1000)).toContain('within the maximum');
    expect(exportByteLimitEstimate(500, 1000)).toContain('reduced preview');
  });
});
