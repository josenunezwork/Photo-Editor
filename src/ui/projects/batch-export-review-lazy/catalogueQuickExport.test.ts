import { describe, expect, it } from 'vitest';
import { DEFAULT_BATCH_EXPORT_SETTINGS, type BatchExportSettings } from '@/lib/library/batchExportSettings';
import type { LibraryDocumentRef } from '@/lib/library/types';
import {
  catalogueExportDestination,
  catalogueExportSettings,
  catalogueExportSummary,
  catalogueQuickExport,
} from './catalogueQuickExport';

function photo(id: string, title: string, kind: 'snapshot' | 'placeholder' = 'snapshot'): LibraryDocumentRef {
  return { id, title, width: 1200, height: 900, source: { kind } } as unknown as LibraryDocumentRef;
}

const photos = [photo('a', 'Red chair'), photo('b', 'Blue lamp'), photo('c', 'Oak table'), photo('d', 'Missing', 'placeholder')];

describe('catalogueExportSettings', () => {
  it('replays the remembered settings but always from the saved appearance, never Replace', () => {
    const remembered: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'png', longEdgePreset: '2048',
      sourceChoice: 'originals', conflictPolicy: 'skip' };
    const settings = catalogueExportSettings(remembered);
    expect(settings).toEqual({ ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'png', longEdgePreset: '2048' });
    expect('conflictPolicy' in settings).toBe(false);
  });
});

describe('catalogueExportSummary', () => {
  it('names format, size and where the photos go', () => {
    expect(catalogueExportSummary(DEFAULT_BATCH_EXPORT_SETTINGS, 12)).toBe('JPEG, full size, as a ZIP');
    expect(catalogueExportSummary({ ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'webp', longEdgePreset: '1600' }, 2))
      .toBe('WebP, 1600 px long edge');
    expect(catalogueExportSummary({ ...DEFAULT_BATCH_EXPORT_SETTINGS, longEdgePreset: 'square', customLongEdgePx: 1500 }, 9))
      .toBe('JPEG, 1500 px square, as a ZIP');
    expect(catalogueExportSummary({ ...DEFAULT_BATCH_EXPORT_SETTINGS, longEdgePreset: 'custom', customLongEdgePx: 3000 }, 9))
      .toBe('JPEG, 3000 px long edge, as a ZIP');
  });

  it('downloads one or two photos one by one, as the dialog’s main button does', () => {
    expect(catalogueExportDestination(1)).toBe('downloads');
    expect(catalogueExportDestination(2)).toBe('downloads');
    expect(catalogueExportDestination(3)).toBe('zip');
  });
});

describe('catalogueQuickExport', () => {
  const request = { documents: photos, namingUniverse: photos.slice(0, 3), projectName: 'Spring', scope: 'All photos',
    lookStates: new Map([['a', 'kept' as const]]), settings: DEFAULT_BATCH_EXPORT_SETTINGS, now: 5 };

  it('builds the confirmed review the dialog would hand back, without placeholders', () => {
    const review = catalogueQuickExport(request);
    expect(review?.documents.map(ref => ref.id)).toEqual(['a', 'b', 'c']);
    expect(review?.destination).toEqual({ kind: 'zip' });
    expect(review?.scope).toBe('All photos');
    expect(review?.names.map(entry => entry.fileName)).toEqual(['Red chair.jpg', 'Blue lamp.jpg', 'Oak table.jpg']);
    expect(review?.auditContext).toBeUndefined();
  });

  it('captures the audit context when the remembered settings ask for the audit CSV', () => {
    const review = catalogueQuickExport({ ...request, settings: { ...DEFAULT_BATCH_EXPORT_SETTINGS, includeExportAuditCsv: true } });
    expect(review?.auditContext?.selectedIds).toEqual(new Set(['a', 'b', 'c']));
    expect(review?.auditContext?.lookStates.get('a')).toBe('kept');
    expect(review?.auditContext?.capturedAt).toBe(5);
  });

  it('exports nothing when every photo is a placeholder', () => {
    expect(catalogueQuickExport({ ...request, documents: [photos[3]!] })).toBeNull();
  });
});
