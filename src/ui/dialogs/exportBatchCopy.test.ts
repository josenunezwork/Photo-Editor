import { describe, expect, it } from 'vitest';
import { EXPORT_DELIVERY_COPY, exportDeliveryReason } from '@/lib/export/exportDeliveryOutcome';
import { ExportEncodeStalledError } from '@/lib/export/exportEncodePool';
import { exportBatchFailureMessage } from './exportBatchCopy';
import { fitExportQuality } from './exportSizeFit';

describe('export failure copy', () => {
  it('names one file and says what is safe and what to do', () => {
    expect(exportBatchFailureMessage(1, 1, 0, 'Photo.png', false)).toBe('Photo.png could not be exported. Your photo is unchanged. Try again.');
  });

  it('counts several photos and mentions the ones that went through', () => {
    expect(exportBatchFailureMessage(2, 5, 3, null, false)).toBe('2 of 5 photos could not be exported. The other 3 were sent to Downloads. Your photos are unchanged. Try again.');
    expect(exportBatchFailureMessage(4, 5, 1, null, false)).toContain('The other 1 was sent to Downloads.');
    expect(exportBatchFailureMessage(1, 3, 2, 'a.png', false, 'Too large.')).toBe('a.png: Too large. The other 2 were sent to Downloads.');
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
  it('names browser downloads on web and Downloads on desktop, never claiming a file arrived', async () => {
    const { installPlatformHost, webPlatformHost } = await import('@/lib/platform/host/platformHost');
    const { exportBatchSavedSummary } = await import('./exportBatchCopy');
    expect(exportBatchSavedSummary(1, 1)).toBe('Sent 1 file to your browser’s downloads.');
    expect(exportBatchSavedSummary(3, 8)).toBe('Sent 3 of 8 files to your browser’s downloads.');
    installPlatformHost({ ...webPlatformHost, files: { reveal: async () => undefined } } as unknown as Parameters<typeof installPlatformHost>[0]);
    try {
      expect(exportBatchSavedSummary(1, 1)).toBe('Sent 1 file to Downloads.');
      expect(exportBatchSavedSummary(3, 8)).toBe('Sent 3 of 8 files to Downloads.');
    } finally { installPlatformHost(webPlatformHost); }
  });
});

describe('fitExportQuality', () => {
  const bytes = (percent: number) => 1_000 + percent * percent * 20;
  const fit = (top: number, maxBytes: number, short = 1) => fitExportQuality({ top, maxBytes,
    measure: async (percent) => ({ bytes: bytes(percent) * short, estimated: short !== 1 }), measureWhole: async (percent) => bytes(percent) });

  it('finds the highest quality that fits, never above the one it started from', async () => {
    expect(await fit(92, 200_000)).toEqual({ percent: 92, size: { bytes: bytes(92), estimated: false }, fits: true });
    expect(await fit(92, 81_000)).toMatchObject({ percent: 63, fits: true });
    expect(await fit(92, 2_000)).toMatchObject({ percent: 10, fits: false });
  });

  it.each([0.9, 1.15])('fits the whole file when the estimate from its parts is off by %s', async (short) => {
    const found = await fit(92, 81_000, short);
    expect(found).toMatchObject({ fits: true, size: { estimated: false } });
    expect(found!.size.bytes).toBeLessThanOrEqual(81_000);
    expect(found!.percent).toBeGreaterThan(59);
  });
});
