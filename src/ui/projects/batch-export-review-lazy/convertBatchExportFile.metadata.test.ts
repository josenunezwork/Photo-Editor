import { createHash } from 'node:crypto';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import * as encoding from '@/lib/export/exportFormats';
import { readFileAiMark } from '@/lib/export/fileAiMark';
import { embedPngExportMetadata, fileMetadata, formatCarriesExportMetadata } from '@/lib/export/metadata';
import { encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';
import { chooseAiMark } from '@/lib/layer/aiMark';
import { readBatchExportPresets, BATCH_EXPORT_PRESETS_STORAGE_KEY } from '@/lib/library/batchExportPresets';
import {
  BATCH_EXPORT_SETTINGS_STORAGE_KEY,
  DEFAULT_BATCH_EXPORT_SETTINGS,
  batchExportFormatCarriesFileMetadata,
  normalizeBatchExportSettings,
  readRememberedBatchExportSettings,
  type BatchExportFormat,
  type BatchExportSettings,
} from '@/lib/library/batchExportSettings';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { loadProjectDocumentComposite } from '@/lib/library/projectDocuments';
import { pngChunk } from '@/test/pngFixtures';

vi.mock('@/engine/readExportBitmapPixels', () => ({ readExportBitmapPixels: vi.fn() }));
vi.mock('@/lib/library/projectDocuments', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/library/projectDocuments')>(),
  loadProjectDocumentComposite: vi.fn(),
}));

import { exportConfiguredProjectPhotoDetailed } from './convertBatchExportFile';
import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';
import { ExportFileMetadataFields, withExportFileMetadataField } from './ExportFileMetadataFields';

const W = 6;
const H = 4;
const latin1 = new TextDecoder('latin1');
const utf8 = new TextDecoder();

function pixels(): { width: number; height: number; data: Uint8Array } {
  const data = new Uint8Array(W * H * 4);
  for (let index = 0; index < data.length; index += 4) {
    data[index] = (index * 7) & 0xff;
    data[index + 1] = (index * 13) & 0xff;
    data[index + 2] = (index * 29) & 0xff;
    data[index + 3] = 255;
  }
  return { width: W, height: H, data };
}

const snapshotRef: LibraryDocumentRef = {
  id: 'snap', title: 'Snapshot', width: W, height: H, layerCount: 1, thumbnail: null, addedAt: 0,
  source: { kind: 'snapshot', tileDocumentId: 'saved-head' },
};
const linkedRef: LibraryDocumentRef = { ...snapshotRef, id: 'linked', source: { kind: 'handle', handle: {} as FileSystemFileHandle } };

function settingsFor(format: BatchExportFormat, extra: Partial<BatchExportSettings> = {}): BatchExportSettings {
  return { ...DEFAULT_BATCH_EXPORT_SETTINGS, format, ...extra };
}

async function exportBytes(ref: LibraryDocumentRef, settings: BatchExportSettings, source: File | null = null): Promise<Uint8Array> {
  const result = await exportConfiguredProjectPhotoDetailed(ref, 'out', settings, async () => source);
  if (!result) throw new Error('no export');
  return new Uint8Array(await result.file.arrayBuffer());
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** Every XMP packet's dc:creator and dc:rights, read back from the JPEG's APP1 segments. */
function jpegXmpValues(bytes: Uint8Array): { creator: string[]; rights: string[]; exif: number } {
  const creator: string[] = [];
  const rights: string[] = [];
  let exif = 0;
  let offset = 2;
  while (offset + 4 <= bytes.length && bytes[offset] === 0xff) {
    const marker = bytes[offset + 1]!;
    if (marker === 0xda || marker === 0xd9) break;
    const length = (bytes[offset + 2]! << 8) | bytes[offset + 3]!;
    const body = bytes.subarray(offset + 4, offset + 2 + length);
    if (marker === 0xe1) {
      const text = utf8.decode(body);
      if (text.startsWith('Exif\0')) exif += 1;
      if (text.startsWith('http://ns.adobe.com/xap/1.0/\0')) {
        for (const match of text.matchAll(/<dc:creator><rdf:Seq><rdf:li>([^<]*)<\/rdf:li>/gu)) creator.push(match[1]!);
        for (const match of text.matchAll(/<dc:rights><rdf:Alt><rdf:li xml:lang="x-default">([^<]*)<\/rdf:li>/gu)) rights.push(match[1]!);
      }
    }
    offset += 2 + length;
  }
  return { creator, rights, exif };
}

/** Text chunk keyword → value pairs from a PNG. */
function pngTextValues(bytes: Uint8Array): { type: string; keyword: string; value: string }[] {
  const out: { type: string; keyword: string; value: string }[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset);
    const type = latin1.decode(bytes.subarray(offset + 4, offset + 8));
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === 'iTXt' || type === 'tEXt' || type === 'zTXt' || type === 'eXIf') {
      const nul = data.indexOf(0);
      const keyword = latin1.decode(data.subarray(0, nul));
      const value = type === 'iTXt' ? utf8.decode(data.subarray(nul + 5)) : latin1.decode(data.subarray(nul + 1));
      out.push({ type, keyword, value });
    }
    offset += 12 + length;
  }
  return out;
}

function jpegSegment(marker: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(payload.length + 4);
  out.set([0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 0xff]);
  out.set(payload, 4);
  return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

describe('batch export Author and Copyright', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('JPEG carries exactly the typed values and none of the source EXIF/XMP/GPS', async () => {
    const enc = new TextEncoder();
    const source = new File([concat([
      Uint8Array.of(0xff, 0xd8),
      jpegSegment(0xe1, concat([enc.encode('Exif\0\0'), enc.encode('SOURCE-GPS-48.85N')])),
      jpegSegment(0xe1, enc.encode('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>SOURCE-XMP-CREATOR</x:xmpmeta>')),
      Uint8Array.of(0xff, 0xd9),
    ]) as BlobPart], 'linked.jpg', { type: 'image/jpeg' });
    const decoded = pixels();
    vi.spyOn(encoding, 'decodeBlobToImageData').mockResolvedValue({
      width: W, height: H, data: new Uint8ClampedArray(decoded.data), colorSpace: 'srgb',
    });
    vi.mocked(loadProjectDocumentComposite).mockImplementation(async () => pixels());
    const settings = normalizeBatchExportSettings(settingsFor('jpeg', { fileAuthor: ' Ana  Ruiz ', fileCopyright: '© 2026 Ana Ruiz' }));

    for (const ref of [snapshotRef, linkedRef]) {
      const bytes = await exportBytes(ref, settings, source);
      expect(jpegXmpValues(bytes)).toEqual({ creator: ['Ana Ruiz'], rights: ['© 2026 Ana Ruiz'], exif: 0 });
      expect(latin1.decode(bytes)).not.toMatch(/SOURCE-/u);
    }
  });

  it('PNG carries exactly the typed values, and a plain PNG is re-encoded rather than copied without them', async () => {
    const plain = encodeRgba8PngFastBytes(pixels());
    const withSourceText = concat([
      plain.subarray(0, 33),
      pngChunk('tEXt', new TextEncoder().encode('Comment\0SOURCE-GPS-48.85N')),
      plain.subarray(33),
    ]);
    const typed = settingsFor('png', { fileAuthor: 'Ana Ruiz', fileCopyright: '© 2026 Ana Ruiz' });

    // Without metadata the plain PNG is copied as main does.
    expect(sha256(await exportBytes(linkedRef, settingsFor('png'), new File([plain as BlobPart], 'a.png')))).toBe(sha256(plain));

    for (const source of [plain, withSourceText]) {
      const bytes = await exportBytes(linkedRef, typed, new File([source as BlobPart], 'a.png'));
      expect(pngTextValues(bytes)).toEqual([
        { type: 'iTXt', keyword: 'Author', value: 'Ana Ruiz' },
        { type: 'iTXt', keyword: 'Copyright', value: '© 2026 Ana Ruiz' },
      ]);
      expect(latin1.decode(bytes)).not.toMatch(/SOURCE-/u);
    }
  });

  it.each(['jpeg', 'png'] as const)('%s: empty fields give main\'s encoder options and bytes; set fields reach the metadata option once per file', async (format) => {
    vi.mocked(loadProjectDocumentComposite).mockImplementation(async () => pixels());
    const encode = vi.spyOn(encoding, 'encodePixelsToBlob');
    const main = await exportBytes(snapshotRef, settingsFor(format));
    const mainOptions = encode.mock.calls.at(-1)![1];
    expect('metadata' in mainOptions).toBe(false);

    for (const empty of [{ fileAuthor: '', fileCopyright: '' }, { fileAuthor: '  \t', fileCopyright: '\u0000' }]) {
      const bytes = await exportBytes(snapshotRef, normalizeBatchExportSettings(settingsFor(format, empty)));
      expect(sha256(bytes)).toBe(sha256(main));
      // Raw, unnormalized settings straight from a draft take the same path.
      expect(sha256(await exportBytes(snapshotRef, settingsFor(format, empty)))).toBe(sha256(main));
    }
    expect(encode.mock.calls.every(([, options]) => !('metadata' in options))).toBe(true);

    encode.mockClear();
    for (let file = 0; file < 3; file += 1) {
      await exportBytes(snapshotRef, settingsFor(format, { fileCopyright: 'Ana' }));
    }
    expect(encode.mock.calls.map(([, options]) => options.metadata)).toEqual([
      { copyright: 'Ana' }, { copyright: 'Ana' }, { copyright: 'Ana' },
    ]);
  });

  it('WebP exports as main with the fields set, and the dialog says once that those files carry no copyright', async () => {
    vi.mocked(loadProjectDocumentComposite).mockImplementation(async () => pixels());
    const encode = vi.spyOn(encoding, 'encodePixelsToBlob').mockResolvedValue(new Blob(['webp']));
    await exportConfiguredProjectPhotoDetailed(snapshotRef, 'a.webp', settingsFor('webp'), async () => null);
    await exportConfiguredProjectPhotoDetailed(
      snapshotRef, 'a.webp', settingsFor('webp', { fileAuthor: 'Ana', fileCopyright: 'Ana' }), async () => null,
    );
    expect(encode.mock.calls[1]![1]).toEqual(encode.mock.calls[0]![1]);
    expect('metadata' in encode.mock.calls[1]![1]).toBe(false);

    const render = (format: BatchExportFormat, values: { fileAuthor?: string }) => renderToStaticMarkup(createElement(ExportFileMetadataFields, {
      id: 'm', format, values, onChange: () => undefined, labelClassName: '', fieldClassName: '', metaClassName: '',
    }));
    const count = (html: string, text: string) => html.split(text).length - 1;
    expect(count(render('webp', { fileAuthor: 'Ana' }), COPY.fileMetadata.webpNote)).toBe(1);
    expect(count(render('webp', {}), COPY.fileMetadata.webpNote)).toBe(0);
    expect(count(render('jpeg', { fileAuthor: 'Ana' }), COPY.fileMetadata.webpNote)).toBe(0);
    expect(render('jpeg', {})).toContain('value=""');
  });

  it('agrees with the export writer on which formats carry metadata', () => {
    for (const format of ['jpeg', 'png', 'webp'] as const) {
      expect(batchExportFormatCarriesFileMetadata(format)).toBe(formatCarriesExportMetadata(format));
    }
  });

  it('old remembered settings and presets without the fields read deep-equal to main', () => {
    // As main writes them today.
    const mainShaped = {
      format: 'png', longEdgePreset: '2048', customLongEdgePx: 2048, quality: 85, namingPattern: 'sku',
      customPrefix: 'catalogue', sourceChoice: 'edited', includeExportListCsv: true, maxFileKb: 500,
    };
    const store = new Map<string, string>([
      [BATCH_EXPORT_SETTINGS_STORAGE_KEY, JSON.stringify(mainShaped)],
      [BATCH_EXPORT_PRESETS_STORAGE_KEY, JSON.stringify([{ id: 'p1', name: 'Shop', settings: mainShaped }])],
    ]);
    const storage = { getItem: (key: string) => store.get(key) ?? null };
    expect(readRememberedBatchExportSettings(storage)).toStrictEqual(Object.freeze(mainShaped));
    expect(readBatchExportPresets(storage)[0]!.settings).toStrictEqual(Object.freeze(mainShaped));
    expect(normalizeBatchExportSettings(DEFAULT_BATCH_EXPORT_SETTINGS)).toStrictEqual(DEFAULT_BATCH_EXPORT_SETTINGS);
  });

  it('remembers typed values cleaned to what the writer accepts, and drops empty ones', () => {
    const normalized = normalizeBatchExportSettings({
      ...DEFAULT_BATCH_EXPORT_SETTINGS,
      fileAuthor: '  Ana\u0007\nRuiz  ',
      fileCopyright: 'x'.repeat(600),
    });
    expect(normalized.fileAuthor).toBe('Ana Ruiz');
    expect(normalized.fileCopyright).toBe('x'.repeat(512));
    expect('fileAuthor' in normalizeBatchExportSettings({ ...DEFAULT_BATCH_EXPORT_SETTINGS, fileAuthor: ' ' })).toBe(false);
    expect(normalizeBatchExportSettings({ ...DEFAULT_BATCH_EXPORT_SETTINGS, fileAuthor: '\ud800' })).toStrictEqual(DEFAULT_BATCH_EXPORT_SETTINGS);
    const cleared = withExportFileMetadataField({ ...DEFAULT_BATCH_EXPORT_SETTINGS, fileAuthor: 'Ana' }, 'fileAuthor', '');
    expect(cleared).toStrictEqual({ ...DEFAULT_BATCH_EXPORT_SETTINGS });
  });

  it('preserves a marked linked photo AI mark on export when on, and omits it when switched off', async () => {
    const markedPng = embedPngExportMetadata(encodeRgba8PngFastBytes(pixels()), fileMetadata(undefined, 'part'));
    const source = new File([markedPng as BlobPart], 'marked.png', { type: 'image/png' });
    chooseAiMark(true);
    expect(readFileAiMark(await exportBytes(linkedRef, settingsFor('png'), source))).toBe('part');
    expect(readFileAiMark(await exportBytes(linkedRef, settingsFor('jpeg'), source))).toBe('part');
    chooseAiMark(false);
    try {
      expect(readFileAiMark(await exportBytes(linkedRef, settingsFor('png'), source))).toBeUndefined();
      expect(readFileAiMark(await exportBytes(linkedRef, settingsFor('jpeg'), source))).toBeUndefined();
    } finally {
      chooseAiMark(true);
    }
  });
});
