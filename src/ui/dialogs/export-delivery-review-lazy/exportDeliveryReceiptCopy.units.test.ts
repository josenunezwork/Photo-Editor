import { describe, expect, it } from 'vitest';

import type { ExportDeliveryReceipt, ExportDeliveryReceiptFile } from '@/ui/dialogs/exportDeliveryReceiptModel';
import { exportPresetApplied } from '@/ui/dialogs/exportPresetInventoryCopy';
import { exportSettingSummary } from '@/ui/dialogs/exportWorkspaceCopy';
import {
  exportReceiptFileSettings,
  exportReceiptFileValue,
  exportReceiptMoreFiles,
  exportReceiptScope,
  exportReceiptSource,
} from './exportDeliveryReceiptCopy';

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

  it('formats compact checklist values and overflow file counts', () => {
    expect(exportReceiptFileValue(makeFile({ width: 960, height: 720, format: 'jpeg', quality: 0.82 }))).toBe(
      '960 × 720 · JPEG 82%',
    );
    expect(exportReceiptFileValue(makeFile({ width: 1200, height: 800, format: 'png', quality: undefined }))).toBe(
      '1,200 × 800 · PNG',
    );
    expect(exportReceiptFileValue(makeFile({ width: 800, height: 600, format: 'webp', quality: 0.8 }))).toBe(
      '800 × 600 · WebP 80%',
    );
    expect(exportReceiptMoreFiles(1)).toBe('1 more file');
    expect(exportReceiptMoreFiles(3)).toBe('3 more files');
  });
});

it('names the three scopes the same way in the settings, a preset and the export list', () => {
  const names = (['document', 'selection', 'active-layer'] as const).map(exportReceiptScope);
  expect(names).toEqual(['Whole image', 'Selection', 'Layer']);
  for (const [index, scope] of ['document', 'selection', 'active-layer'].entries()) {
    expect(exportSettingSummary(scope, 'png', 'transparent', 0.9).startsWith(names[index]! + ' · ')).toBe(true);
  }
  expect(exportPresetApplied('Shop', true, false)).toBe('Applied “Shop”. Export now covers the whole image.');
});
