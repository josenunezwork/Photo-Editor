// The project page's saved line after Export Photos or Back Up Project, and the desktop last-export wording.
// Both run against the real copy with a desktop host (offering files.reveal) or the web host.

import { describe, expect, it, vi } from 'vitest';

import type { ProjectExportReceipt } from '@/lib/library/projectExportActivity';
import { webPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';
import { PROJECT_DELIVERY_LEDGER_COPY } from './projectDeliveryLedgerCopy';
import { PROJECT_DETAIL_COPY, projectLedgerSavedSummary, projectSavedResult } from './projectDetailCopy';

function desktopHost(): { host: PlatformHost; reveal: ReturnType<typeof vi.fn> } {
  const reveal = vi.fn(() => Promise.resolve({ ok: true }));
  return { reveal, host: { ...webPlatformHost, files: { reveal } } as unknown as PlatformHost };
}

const receipt = (delivery: ProjectExportReceipt['delivery'], requested = 4): ProjectExportReceipt => ({
  id: 'r', projectId: 'p', projectCreatedAt: 1, at: 1, delivery, total: 4, outcome: 'completed', requested, failed: 0, unrequested: 0,
});

describe('projectSavedResult', () => {
  it('says what an export saved and offers Show in Finder on desktop, revealing the last file by name', () => {
    const { host, reveal } = desktopHost();
    const result = projectSavedResult('photos', 4, 'Shoe-4.png', host);
    expect(result.line).toBe('Saved 4 photos to Downloads');
    expect(result.reveal?.label).toBe('Show in Finder');
    result.reveal?.run();
    expect(reveal).toHaveBeenCalledExactlyOnceWith({ name: 'Shoe-4.png' });
  });

  it('does the same for a backup', () => {
    const { host, reveal } = desktopHost();
    const result = projectSavedResult('backup', 1, 'Catalogue.gimpshop-project.zip', host);
    expect(result.line).toBe('Saved a backup of 1 photo to Downloads');
    result.reveal?.run();
    expect(reveal).toHaveBeenCalledExactlyOnceWith({ name: 'Catalogue.gimpshop-project.zip' });
  });

  it('keeps only the line on the web', () => {
    expect(projectSavedResult('photos', 4, 'a.png', webPlatformHost)).toEqual({ line: 'Sent 4 photos to your browser downloads' });
    expect(projectSavedResult('backup', 4, 'a.zip', webPlatformHost)).toEqual({ line: 'Sent a backup of 4 photos to your browser downloads' });
  });
});

describe('projectLedgerSavedSummary', () => {
  it('says what happened on desktop', () => {
    const { host } = desktopHost();
    expect(projectLedgerSavedSummary(receipt('zip'), 'complete', host)).toBe('Saved ZIP · 4 photos');
    expect(projectLedgerSavedSummary(receipt('downloads'), 'complete', host)).toBe('Saved to Downloads · 4 photos');
    expect(projectLedgerSavedSummary(receipt('zip', 3), 'partial', host)).toBe('Saved ZIP · 3 of 4 photos');
  });

  it('leaves the web, folder exports and unfinished endings to the shared wording', () => {
    const { host } = desktopHost();
    expect(projectLedgerSavedSummary(receipt('zip'), 'complete', webPlatformHost)).toBeNull();
    expect(projectLedgerSavedSummary(receipt('folder'), 'complete', host)).toBeNull();
    expect(projectLedgerSavedSummary(receipt('zip', 2), 'stopped', host)).toBeNull();
  });

  it('keeps the disclaimer short', () => {
    expect(PROJECT_DELIVERY_LEDGER_COPY.meaning).toBe('Counted from saved versions on this device.');
  });
});

describe('openPixelsUnavailable', () => {
  it('says the photo’s saved copy is gone, that nothing else changed and what to do, never "document" or "pixels"', () => {
    const text = PROJECT_DETAIL_COPY.openPixelsUnavailable;
    expect(text).toBe('This photo’s saved copy is no longer on this device. Nothing else in the project changed. Add the original file to the project again.');
    expect(text).not.toMatch(/document|pixels/i);
  });
});
