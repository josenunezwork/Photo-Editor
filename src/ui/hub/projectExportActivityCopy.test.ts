import { afterEach, describe, expect, it } from 'vitest';

import {
  projectExportReceiptStatus,
  type ProjectExportReceipt,
} from '@/lib/library/projectExportActivity';
import { installPlatformHost, webPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';

import { PROJECT_EXPORT_ACTIVITY_COPY as COPY } from './projectExportActivityCopy';

const desktopHost = Object.freeze({
  ...webPlatformHost,
  memory: Object.freeze({ limits: () => Promise.resolve({ totalBytes: 1, jsHeapBytes: 1 }) }),
}) as unknown as PlatformHost;

const makeReceipt = (overrides: Partial<ProjectExportReceipt> = {}): ProjectExportReceipt => ({
  id: 'r-1',
  projectId: 'p-1',
  projectCreatedAt: 1,
  at: 100,
  delivery: 'zip',
  total: 4,
  requested: 4,
  failed: 0,
  unrequested: 0,
  outcome: 'completed',
  ...overrides,
});

afterEach(() => {
  installPlatformHost(webPlatformHost);
});

describe('PROJECT_EXPORT_ACTIVITY_COPY', () => {
  it('keeps the existing browser wording on the web', () => {
    installPlatformHost(webPlatformHost);
    expect(COPY.description).toBe(
      'What each export on this device sent. It does not show whether the files are still there.',
    );
    expect(COPY.summary(makeReceipt({ delivery: 'zip' }), 'complete')).toBe('ZIP sent to Downloads · 4 photos');
    expect(COPY.summary(makeReceipt({ delivery: 'downloads' }), 'complete')).toBe('Sent to Downloads · 4 photos');
    expect(COPY.summary(makeReceipt({ delivery: 'folder' }), 'complete')).toBe('Saved to folder · 4 photos');
    expect(COPY.summary(makeReceipt({ delivery: 'zip', requested: 3, unrequested: 1 }), 'partial'))
      .toBe('ZIP sent to Downloads · 3 of 4 photos');
    expect(COPY.summary(makeReceipt({ delivery: 'downloads', requested: 3, failed: 1 }), 'partial'))
      .toBe('Sent to Downloads · 3 of 4 photos');
    expect(COPY.summary(makeReceipt({ delivery: 'zip', requested: 0, failed: 4 }), 'failed'))
      .toBe('Export failed · 0 of 4 photos sent');
    expect(COPY.summary(makeReceipt({ delivery: 'downloads', requested: 1, unrequested: 3, outcome: 'stopped' }), 'stopped'))
      .toBe('Export stopped · 1 of 4 photos sent');
    expect(COPY.summary(makeReceipt({ delivery: 'folder', requested: 2, unrequested: 2, outcome: 'unconfirmed' }), 'unconfirmed'))
      .toBe('Export unconfirmed · 2 of 4 photos saved');
  });

  it('uses desktop Mac wording on desktop while keeping non-complete states honest', () => {
    installPlatformHost(desktopHost);
    expect(COPY.description).toBe('Exports saved on this Mac');

    const cases: Array<{ receipt: ProjectExportReceipt; expected: string }> = [
      { receipt: makeReceipt({ delivery: 'zip' }), expected: 'Saved ZIP · 4 photos' },
      { receipt: makeReceipt({ delivery: 'downloads' }), expected: 'Saved to Downloads · 4 photos' },
      { receipt: makeReceipt({ delivery: 'folder' }), expected: 'Saved to folder · 4 photos' },
      { receipt: makeReceipt({ delivery: 'zip', requested: 3, unrequested: 1 }), expected: 'Saved ZIP · 3 of 4 photos' },
      { receipt: makeReceipt({ delivery: 'downloads', requested: 3, failed: 1 }), expected: 'Saved to Downloads · 3 of 4 photos' },
      { receipt: makeReceipt({ delivery: 'folder', requested: 3, unrequested: 1 }), expected: 'Saved to folder · 3 of 4 photos' },
      { receipt: makeReceipt({ delivery: 'zip', requested: 0, failed: 4 }), expected: 'Export failed · 0 of 4 photos saved' },
      { receipt: makeReceipt({ delivery: 'downloads', requested: 0, failed: 4 }), expected: 'Export failed · 0 of 4 photos saved' },
      { receipt: makeReceipt({ delivery: 'zip', requested: 1, unrequested: 3, outcome: 'stopped' }), expected: 'Export stopped · 1 of 4 photos saved' },
      { receipt: makeReceipt({ delivery: 'downloads', requested: 1, unrequested: 3, outcome: 'stopped' }), expected: 'Export stopped · 1 of 4 photos saved' },
      { receipt: makeReceipt({ delivery: 'zip', requested: 2, unrequested: 2, outcome: 'unconfirmed' }), expected: 'Export unconfirmed · 2 of 4 photos saved' },
      { receipt: makeReceipt({ delivery: 'downloads', requested: 2, unrequested: 2, outcome: 'unconfirmed' }), expected: 'Export unconfirmed · 2 of 4 photos saved' },
    ];

    const outputs = [COPY.description];
    for (const { receipt, expected } of cases) {
      const status = projectExportReceiptStatus(receipt);
      const summary = COPY.summary(receipt, status);
      expect(summary).toBe(expected);
      if (status !== 'complete') {
        expect(summary).not.toMatch(/^(Saved ZIP|Saved to Downloads|Saved to folder) · \d+ photos?$/u);
      }
      outputs.push(summary);
    }

    for (const text of outputs) {
      expect(text, text).not.toMatch(/requested|browser/iu);
    }
  });

  it('reads the platform host dynamically so installing a desktop host after import flips the copy', () => {
    const completeZip = makeReceipt({ delivery: 'zip' });
    expect(COPY.description).toContain('sent');
    expect(COPY.summary(completeZip, 'complete')).toBe('ZIP sent to Downloads · 4 photos');

    installPlatformHost(desktopHost);
    expect(COPY.description).toBe('Exports saved on this Mac');
    expect(COPY.summary(completeZip, 'complete')).toBe('Saved ZIP · 4 photos');

    installPlatformHost(webPlatformHost);
    expect(COPY.description).toBe(
      'What each export on this device sent. It does not show whether the files are still there.',
    );
    expect(COPY.summary(completeZip, 'complete')).toBe('ZIP sent to Downloads · 4 photos');
  });

  it('formats the export list expansion toggle copy', () => {
    expect(COPY.showAll(1)).toBe('Show all 1 export');
    expect(COPY.showAll(12)).toBe('Show all 12 exports');
    expect(COPY.showFewer).toBe('Show fewer exports');
  });
});
