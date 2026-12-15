import { describe, expect, it } from 'vitest';

import type { ExportDeliveryReceipt, ExportDeliveryReceiptFile } from '@/ui/dialogs/exportDeliveryReceiptModel';
import { exportReceiptFileSettings, exportReceiptSource } from './exportDeliveryReceiptCopy';

type ReceiptSource = NonNullable<ExportDeliveryReceipt['details']>['source'];

function makeFile(overrides: Partial<ExportDeliveryReceiptFile> = {}): ExportDeliveryReceiptFile {
  return {
    fileName: 'photo.png',
    plannedFileName: 'photo.png',
    width: 100,
    height: 100,
    scale: 1,
    suffix: '',
    format: 'png',
    background: 'transparent',
    bitDepth: 8,
    quality: undefined,
    maxBytes: undefined,
    metadata: null,
    status: 'download-requested',
    omitted: false,
    earlierUnconfirmed: false,
    reason: null,
    sourceChanged: false,
    ...overrides,
  };
}

function makeSource(overrides: Partial<ReceiptSource> = {}): ReceiptSource {
  return {
    documentId: 'doc-1',
    documentName: 'Photo',
    documentRevision: 1,
    documentWidth: 1200,
    documentHeight: 800,
    documentDpi: 300,
    activeLayerId: null,
    activeLayerName: null,
    hasSelection: false,
    ...overrides,
  };
}

describe('export delivery receipt copy units', () => {
  it('formats file scale without float noise and keeps up to two percent decimals', () => {
    const fiftySeven = exportReceiptFileSettings(makeFile({ scale: 0.57 }));
    expect(fiftySeven).toContain('Scale: 57%');
    expect(fiftySeven).not.toContain('%%');
    expect(fiftySeven).not.toMatch(/\d\.\d{4,}/);

    expect(exportReceiptFileSettings(makeFile({ scale: 0.3333 }))).toContain('Scale: 33.33%');
    expect(exportReceiptFileSettings(makeFile({ scale: 0.125 }))).toContain('Scale: 12.5%');
    expect(exportReceiptFileSettings(makeFile({ scale: 1 }))).toContain('Scale: 100%');
  });

  it('formats source dpi with formatDpi', () => {
    const nearWhole = exportReceiptSource(makeSource({ documentDpi: 72.009 }));
    expect(nearWhole).toContain('72 dpi');
    expect(nearWhole).not.toContain('72.009');

    expect(exportReceiptSource(makeSource({ documentDpi: 72.4 }))).toContain('72.4 dpi');
  });
});
