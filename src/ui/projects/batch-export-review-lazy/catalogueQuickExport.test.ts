import { describe, expect, it } from 'vitest';
import { writeBatchExportPresets, writeRememberedSeveralPresetIds, type BatchExportPreset } from '@/lib/library/batchExportPresets';
import { DEFAULT_BATCH_EXPORT_SETTINGS, normalizeBatchExportSettings, type BatchExportSettings } from '@/lib/library/batchExportSettings';
import { writeProjectExportSettings } from '@/lib/library/projectExportSettings';
import { lastWrittenNamesOf } from '@/lib/library/exportRecord/exportChanged';
import type { LibraryDocumentRef } from '@/lib/library/types';
import {
  catalogueExportDestination,
  catalogueExportLeftOut,
  catalogueExportSettings,
  catalogueExportSummary,
  catalogueQuickExport,
} from './catalogueQuickExport';
import { presetChangeInWords } from './exportSettingsWords';
import { projectExportStart } from './projectExportStart';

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

describe('catalogueExportLeftOut', () => {
  const decisions = { lookStates: new Map([['a', 'kept' as const], ['b', 'needs-check' as const]]), fixKinds: new Map() };
  const project = [photos[0]!, photos[1]!, { ...photos[2]!, flag: 'reject' as const }, photos[3]!];

  it('names every photo one click leaves behind, those on another device included', () => {
    expect(catalogueExportLeftOut({ documents: [photos[0]!], project, decisions, changedOnly: false }))
      .toBe('3 left out: 1 still needs you, 1 rejected, 1 on another device');
    expect(catalogueExportLeftOut({ documents: photos.slice(0, 3), project: photos.slice(0, 3), decisions, changedOnly: false })).toBeNull();
  });

  it('names a photo the person left out as their own choice, not as one that still needs them', () => {
    expect(catalogueExportLeftOut({ documents: [photos[0]!], project, decisions: { ...decisions, fixKinds: new Map([['b', 'left-out' as const]]) }, changedOnly: false }))
      .toBe('3 left out: 1 by your choice, 1 rejected, 1 on another device');
  });

  it('names only the photos still waiting for the person when it sends just what changed', () => {
    expect(catalogueExportLeftOut({ documents: [photos[0]!], project, decisions, changedOnly: true })).toBe('1 left out: still needs you');
  });

  it('does not claim "no look" for plain photos left out when nothing in the export has a kept look', () => {
    const plain = photos.slice(0, 3);
    const none = { lookStates: new Map(), fixKinds: new Map() };
    expect(catalogueExportLeftOut({ documents: plain.slice(0, 2), project: plain, decisions: none, changedOnly: false }))
      .toBe('1 left out');
    expect(catalogueExportLeftOut({
      documents: [plain[0]!], project: [plain[0]!, plain[1]!, { ...plain[2]!, flag: 'reject' as const }], decisions: none, changedOnly: false,
    })).toBe('2 left out: 1 rejected, 1 not chosen');
  });
});

describe('two customers on one device', () => {
  it('exports a project again with its own names and copyright, never with those of the project exported last', () => {
    const elm: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'prefix-seq', customPrefix: 'ELM', fileCopyright: 'Elm' };
    const again = (projectId: string, first = false) => catalogueQuickExport({
      projectId, first, documents: photos, namingUniverse: photos, projectName: 'P', scope: 'All photos', lookStates: new Map(),
    });
    writeProjectExportSettings('elm', { settings: elm });
    writeProjectExportSettings('birch', { settings: { ...elm, customPrefix: 'BIRCH', fileCopyright: 'Birch' } });
    expect(again('elm')?.names[0]?.fileName).toBe('ELM_001.jpg');
    expect(again('elm')?.settings.fileCopyright).toBe('Elm');
    // A project that only went to its destinations has no settings of its own: the window opens instead.
    expect(again('cedar')).toBeNull();
    expect(again('cedar', true)?.settings).toEqual(DEFAULT_BATCH_EXPORT_SETTINGS);
    localStorage.clear();
  });

  it('opens the window when one of its presets has changed, is gone, or was never seen by this project', () => {
    const preset = (id: string, fileCopyright?: string): BatchExportPreset =>
      ({ id, name: id, settings: { ...DEFAULT_BATCH_EXPORT_SETTINGS, ...(fileCopyright ? { fileCopyright } : {}) } });
    const seen = [preset('web'), preset('shop')];
    const again = () => catalogueQuickExport({
      projectId: 'birch', first: true, documents: photos, namingUniverse: photos, projectName: 'P', scope: 'All photos', lookStates: new Map(),
    });
    writeProjectExportSettings('birch', { settings: DEFAULT_BATCH_EXPORT_SETTINGS });
    writeBatchExportPresets(seen);
    writeRememberedSeveralPresetIds('birch', ['web', 'shop']);
    expect(again()).toBeNull();
    writeProjectExportSettings('birch', { presets: seen });
    expect(again()?.presetRuns?.map(run => run.presetId)).toEqual(['web', 'shop']);
    writeBatchExportPresets([preset('web', '(c) Alder'), preset('shop')]);
    expect(again()).toBeNull();
    expect(projectExportStart('birch').changed.map(presetChangeInWords)).toEqual(['“web” has changed: copyright “(c) Alder”, before none.']);
    writeBatchExportPresets([preset('web')]);
    expect(again()).toBeNull();
    expect(projectExportStart('birch').changed.map(presetChangeInWords)).toEqual(['“shop” was deleted.']);
    localStorage.clear();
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

  it('opens the dialog when the format cannot hold a photo at the remembered size', () => {
    const wide = { ...photo('w', 'Panorama'), width: 16_384 };
    const ask = (settings: BatchExportSettings) => catalogueQuickExport({ ...request, documents: [wide], namingUniverse: [wide], settings });
    expect(ask({ ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'webp' })).toBeNull();
    expect(ask({ ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'webp', longEdgePreset: '2048' })).not.toBeNull();
    expect(ask(DEFAULT_BATCH_EXPORT_SETTINGS)).not.toBeNull();
  });

  it('exports nothing when every photo is a placeholder', () => {
    expect(catalogueQuickExport({ ...request, documents: [photos[3]!] })).toBeNull();
  });

  // A remembered template with {width}/{height} or {look}: one click names with the real sizes, and a value it
  // cannot fill sends the person to the dialog (null) instead of writing empty-part names like 'A_x.jpg'.
  const template = (nameTemplate: string): BatchExportSettings => normalizeBatchExportSettings(
    { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'template', nameTemplate, longEdgePreset: 'custom', customLongEdgePx: 600 });

  it('fills {width} and {height} from the stored sizes and the remembered size settings', () => {
    const review = catalogueQuickExport({ ...request, settings: template('{title}_{width}x{height}') });
    expect(review?.names.map(entry => entry.fileName)).toEqual(['Red chair_600x450.jpg', 'Blue lamp_600x450.jpg', 'Oak table_600x450.jpg']);
  });

  it('never writes an empty size part when a photo has no stored size', () => {
    const unsized = { id: 'a', title: 'A.png', width: 0, height: 0, source: { kind: 'embedded' } } as unknown as LibraryDocumentRef;
    expect(catalogueQuickExport({ ...request, documents: [unsized], namingUniverse: [unsized], settings: template('{title}_{width}x{height}') }))
      .toBeNull();
  });

  it('never writes an empty {look} part: one click has no Look', () => {
    expect(catalogueQuickExport({ ...request, settings: template('{look}_{title}') })).toBeNull();
  });

  // A remembered subfolder pattern: one click never downloads a name with '/' (browsers rewrite it), and a folder
  // part it cannot fill sends the person to the dialog instead of inventing a 'document/' folder.
  const foldered = (folderTemplate: string): BatchExportSettings => catalogueExportSettings(
    normalizeBatchExportSettings({ ...DEFAULT_BATCH_EXPORT_SETTINGS, folderTemplate }));

  it('sends one or two photos with a remembered subfolder to a ZIP, never to downloads with slashed names', () => {
    const two = photos.slice(0, 2);
    const review = catalogueQuickExport({ ...request, documents: two, namingUniverse: two, settings: foldered('{project}') });
    expect(review?.destination).toEqual({ kind: 'zip' });
    expect(review?.names.map(entry => entry.fileName)).toEqual(['Spring/Red chair.jpg', 'Spring/Blue lamp.jpg']);
    expect(catalogueExportSummary(foldered('{project}'), 2)).toBe('JPEG, full size, as a ZIP');
    expect(catalogueExportSummary(DEFAULT_BATCH_EXPORT_SETTINGS, 2)).toBe('JPEG, full size');
  });

  it('never invents a folder for a remembered {look} subfolder: one click has no Look', () => {
    expect(catalogueQuickExport({ ...request, settings: foldered('{look}') })).toBeNull();
  });

  describe('remembered multi-preset setup', () => {
    const threePresets: BatchExportPreset[] = [
      { id: 'large', name: 'Large', settings: { ...DEFAULT_BATCH_EXPORT_SETTINGS, longEdgePreset: '2048' } },
      { id: 'thumb', name: 'Thumb', settings: { ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'webp', longEdgePreset: '1080' } },
      { id: 'square', name: 'Square', settings: { ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'png', longEdgePreset: 'square', customLongEdgePx: 1600 } },
    ];

    it('summarizes 2+ remembered presets as a preset ZIP', () => {
      expect(catalogueExportSummary(DEFAULT_BATCH_EXPORT_SETTINGS, 2, threePresets)).toBe('3 presets, as a ZIP');
      expect(catalogueExportSummary(DEFAULT_BATCH_EXPORT_SETTINGS, 2, threePresets.slice(0, 1))).toBe('JPEG, full size');
    });

    it('exports 2 changed photos across all 3 presets into one ZIP, never loose downloads', () => {
      const twoChanged = photos.slice(0, 2);
      const review = catalogueQuickExport({
        ...request,
        documents: twoChanged,
        scope: 'Changed or new since last export',
        presets: threePresets,
      });
      expect(review).not.toBeNull();
      expect(review?.destination).toEqual({ kind: 'zip' });
      expect(review?.presetRuns?.map(run => [run.presetId, run.folderName])).toEqual([
        ['large', 'Large'],
        ['thumb', 'Thumb'],
        ['square', 'Square'],
      ]);
      expect(review?.presetRuns?.[0]?.names.map(entry => entry.fileName)).toEqual(['Red chair.jpg', 'Blue lamp.jpg']);
      expect(review?.presetRuns?.[1]?.names.map(entry => entry.fileName)).toEqual(['Red chair.webp', 'Blue lamp.webp']);
      expect(review?.presetRuns?.[2]?.names.map(entry => entry.fileName)).toEqual(['Red chair.png', 'Blue lamp.png']);
    });

    it('falls back to opening the dialog when any preset hits a format limit, template gap, or subfolder gap', () => {
      const wide = { ...photo('w', 'Panorama'), width: 16_384 };
      const webpFull: BatchExportPreset = { id: 'w', name: 'Full WebP', settings: { ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'webp' } };
      expect(catalogueQuickExport({ ...request, documents: [wide], namingUniverse: [wide], presets: [threePresets[0]!, webpFull] })).toBeNull();

      const lookTemplate: BatchExportPreset = { id: 'l', name: 'Look', settings: template('{look}_{title}') };
      expect(catalogueQuickExport({ ...request, presets: [threePresets[0]!, lookTemplate] })).toBeNull();

      const lookFolder: BatchExportPreset = { id: 'lf', name: 'Look Folder', settings: foldered('{look}') };
      expect(catalogueQuickExport({ ...request, presets: [threePresets[0]!, lookFolder] })).toBeNull();
    });

    it('keeps catalogue sequence numbers on Export Changed for both single-preset and multi-preset runs', () => {
      const catalogue = Array.from({ length: 1000 }, (_, index) => photo(`p${index + 1}`, `Photo ${index + 1}`));
      const twoChanged = [catalogue[41]!, catalogue[316]!];
      const seqSettings: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'project-seq' };

      const single = catalogueQuickExport({
        ...request,
        documents: twoChanged,
        namingUniverse: catalogue,
        projectName: 'Summer',
        scope: 'Changed or new since last export',
        settings: seqSettings,
      });
      expect(single?.names.map(entry => entry.fileName)).toEqual(['Summer_0042.jpg', 'Summer_0317.jpg']);

      const seqPresets: BatchExportPreset[] = [
        { id: 'large', name: 'Large', settings: seqSettings },
        { id: 'thumb', name: 'Thumb', settings: { ...seqSettings, format: 'webp' } },
      ];
      const multi = catalogueQuickExport({
        ...request,
        documents: twoChanged,
        namingUniverse: catalogue,
        projectName: 'Summer',
        scope: 'Changed or new since last export',
        presets: seqPresets,
      });
      expect(multi?.presetRuns?.[0]?.names.map(entry => entry.fileName)).toEqual(['Summer_0042.jpg', 'Summer_0317.jpg']);
      expect(multi?.presetRuns?.[1]?.names.map(entry => entry.fileName)).toEqual(['Summer_0042.webp', 'Summer_0317.webp']);
    });

    it('reuses each photo’s last written file name per size from the export record on Export Changed', () => {
      const H = '1'.repeat(64);
      const row = (seq: number, refId: string, fileName: string) => ({
        type: 'exported', seq, at: seq, refId, receiptId: 'r-1', fileName, fileDigest: H, fileByteLength: 100, contentKey: null,
      });
      const seqSettings: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'project-seq' };
      const seqPresets: BatchExportPreset[] = [
        { id: 'large', name: 'Large', settings: seqSettings },
        { id: 'thumb', name: 'Thumb', settings: { ...seqSettings, format: 'webp' } },
      ];
      // Earlier export left out photo 'b', so 'c' was written as _002 in both sizes; sort is now reversed.
      const lastExportedNames = lastWrittenNamesOf([
        row(1, 'a', 'Summer_001.jpg'),
        row(2, 'c', 'Summer_002.jpg'),
        row(3, 'a', 'Large/Summer_001.jpg'),
        row(4, 'c', 'Large/Summer_002.jpg'),
        row(5, 'a', 'Thumb/Summer_001.webp'),
        row(6, 'c', 'Thumb/Summer_002.webp'),
      ]);
      const reversed = [photos[2]!, photos[1]!, photos[0]!];
      const single = catalogueQuickExport({
        ...request,
        documents: [photos[2]!, photos[1]!],
        namingUniverse: reversed,
        projectName: 'Summer',
        scope: 'Changed or new since last export',
        settings: seqSettings,
        lastExportedNames,
      });
      expect(single?.names.map(entry => entry.fileName)).toEqual(['Summer_002.jpg', 'Summer_003.jpg']);

      const multi = catalogueQuickExport({
        ...request,
        documents: [photos[2]!, photos[1]!],
        namingUniverse: reversed,
        projectName: 'Summer',
        scope: 'Changed or new since last export',
        presets: seqPresets,
        lastExportedNames,
      });
      expect(multi?.presetRuns?.[0]?.names.map(entry => entry.fileName)).toEqual(['Summer_002.jpg', 'Summer_003.jpg']);
      expect(multi?.presetRuns?.[1]?.names.map(entry => entry.fileName)).toEqual(['Summer_002.webp', 'Summer_003.webp']);
    });
  });
});
