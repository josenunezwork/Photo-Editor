import { describe, expect, it } from 'vitest';
import { EXPORT_DELIVERY_COPY, exportDeliveryReason } from '@/lib/export/exportDeliveryOutcome';
import { ExportEncodeStalledError } from '@/lib/export/exportEncodePool';
import { exportBatchFailureMessage } from './exportBatchCopy';

describe('export failure copy', () => {
  it('names one file and says what is safe and what to do', () => {
    expect(exportBatchFailureMessage(1, 1, 0, 'Photo.png', false)).toBe('Photo.png could not be exported. Your photo is unchanged. Try again.');
  });

  it('counts several photos and mentions the ones that went through', () => {
    expect(exportBatchFailureMessage(2, 5, 3, null, false)).toBe('2 of 5 photos could not be exported. The other 3 were sent to Downloads. Your photos are unchanged. Try again.');
    expect(exportBatchFailureMessage(4, 5, 1, null, false)).toContain('The other 1 was sent to Downloads.');
  });

  it('says a stalled encode stopped responding', () => {
    expect(exportBatchFailureMessage(1, 1, 0, 'Photo.png', true)).toBe('Photo.png stopped responding while exporting. Your photo is unchanged. Try again.');
    expect(exportBatchFailureMessage(2, 5, 0, null, true)).toContain('2 of 5 photos stopped responding while exporting.');
  });

  it('uses no jargon on any failure line', () => {
    for (const line of [exportBatchFailureMessage(1, 1, 0, 'a.png', false), exportBatchFailureMessage(2, 5, 3, null, true)]) {
      expect(line).not.toMatch(/Requested downloads|per-file|Export details/);
    }
  });

  it('maps a stalled encode to its own reason', () => {
    expect(exportDeliveryReason(new ExportEncodeStalledError(1000), 'not-requested')).toBe(EXPORT_DELIVERY_COPY.stalled);
    expect(EXPORT_DELIVERY_COPY.stalled).toContain('stopped responding');
  });
});

describe('export count summary', () => {
  it('says sent to Downloads, never that a file arrived', async () => {
    const { exportBatchSavedSummary } = await import('./exportBatchCopy');
    expect(exportBatchSavedSummary(1, 1)).toBe('Sent 1 file to Downloads.');
    expect(exportBatchSavedSummary(3, 8)).toBe('Sent 3 of 8 files to Downloads.');
  });
});
