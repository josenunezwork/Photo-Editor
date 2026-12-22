import { describe, expect, it } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { exactTimeText } from '@/lib/shell/timeFormat';
import { INFO_COPY as COPY } from './infoCopy';
import { fileTypeName, infoSheetText, type InfoSection } from './infoSheetModel';
import { photoFileName, photoInfoSections, photoPrivacyLine } from './photoInfoModel';

const imported = { tileDocumentId: 't', revision: 1, sourceByteHash: 'a', byteLength: 2048, compositeHash: 'b', sourceFilename: 'IMG_1.JPG' };
const photo = (extra: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef => ({
  id: 'p', title: 'Blue chair', width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: 1_700_000_000_000,
  source: { kind: 'snapshot', tileDocumentId: 't' }, ...extra,
});
const handle = { kind: 'file', name: 'IMG_2.png' } as FileSystemFileHandle;
const rows = (sections: readonly InfoSection[], title: string) =>
  Object.fromEntries(sections.find(section => section.title === title)!.rows.map(row => [row.label, row.value]));

describe('photoInfoSections', () => {
  it('shows what the project recorded about an imported photo', () => {
    const sections = photoInfoSections(photo({
      importedSnapshot: imported, capture: { capturedAt: 1_600_000_000_000, make: 'FUJIFILM', model: 'X-T5' }, flag: 'pick', rating: 3,
    }), null, 'Kept');
    expect(rows(sections, COPY.sections.file)).toEqual({
      Name: 'Blue chair', 'File name': 'IMG_1.JPG', Type: 'JPEG', Size: '4000 × 3000 px · 12 MP', 'File size': '2.0 KB', Where: COPY.whereSaved,
    });
    expect(rows(sections, COPY.sections.camera)).toEqual({ 'Date taken': exactTimeText(1_600_000_000_000), Camera: 'FUJIFILM X-T5' });
    expect(rows(sections, COPY.sections.project)).toMatchObject({ Status: 'Kept', Flag: 'Pick', Rating: '3 stars' });
  });

  it('leaves out facts nobody recorded, and says so once where a whole group is empty', () => {
    const sections = photoInfoSections(photo(), null);
    expect(Object.keys(rows(sections, COPY.sections.file))).toEqual(['Name', 'Size', 'Where']);
    expect(Object.keys(rows(sections, COPY.sections.project))).toEqual(['Added']);
    expect(sections.find(section => section.title === COPY.sections.camera)).toMatchObject({ rows: [], note: COPY.noCamera });
    expect(sections.find(section => section.title === COPY.sections.versions)).toMatchObject({ rows: [], note: COPY.noVersions });
  });

  it('takes a linked file’s size and type from the file, and never guesses them while access is missing', () => {
    const linked = photo({ source: { kind: 'handle', handle }, importedSnapshot: imported });
    expect(rows(photoInfoSections(linked, { state: 'ready', type: 'image/png', byteSize: 1024, modified: 1_650_000_000_000 }), COPY.sections.file))
      .toMatchObject({ 'File name': 'IMG_2.png', Type: 'PNG', 'File size': '1.0 KB', Modified: exactTimeText(1_650_000_000_000) });
    const denied = photoInfoSections(linked, { state: 'no-access' })[0]!;
    expect(denied.note).toBe(COPY.noFileAccess);
    expect(denied.rows.map(row => row.label)).not.toContain(COPY.fileSize);
  });

  it('lists saved versions newest first, numbered from the oldest, then the linked original', () => {
    const version = (id: string, savedAt: number) => ({ id, tileDocumentId: id, savedAt, estimatedBytes: 1, revisionAtSave: 1 });
    const section = photoInfoSections(photo({ versions: [version('b', 200_000), { ...version('a', 100_000), pinned: true }], originalHandle: handle }), null).at(-1)!;
    expect(section.rows).toEqual([
      { label: 'Version 2', value: exactTimeText(200_000) },
      { label: 'Version 1', value: `${exactTimeText(100_000)} · Pinned` },
      { label: 'Original', value: COPY.whereLinked },
    ]);
  });
});

it('does not name the first import’s file once the photo was replaced', () => {
  const replacedSource = { tileDocumentId: 't2', archivedVersionId: 'v', priorVersionIds: ['v'] };
  expect(photoFileName(photo({ importedSnapshot: imported }))).toBe('IMG_1.JPG');
  expect(photoFileName(photo({ importedSnapshot: imported, replacedSource }))).toBeNull();
});

describe('photoPrivacyLine', () => {
  it('promises clean exports only where every export is made from pixels', () => {
    expect(photoPrivacyLine(photo())).toBe(COPY.privacy.saved);
    for (const linked of [photo({ source: { kind: 'handle', handle } }), photo({ originalHandle: handle })]) {
      expect(photoPrivacyLine(linked)).toContain('unchanged, including any location in it');
    }
  });
});

it('names a type from the file, then its ending, and stays silent otherwise', () => {
  expect(fileTypeName('image/jpeg', 'a.png')).toBe('JPEG');
  expect(fileTypeName('', 'a.HEIC')).toBe('HEIC');
  expect(fileTypeName(null, 'notes')).toBeNull();
});

it('copies the whole sheet as headed plain text without empty groups', () => {
  expect(infoSheetText([{ title: 'File', rows: [{ label: 'Name', value: 'A' }] }, { title: 'Camera', rows: [], note: 'x' }])).toBe('File\nName: A');
});
