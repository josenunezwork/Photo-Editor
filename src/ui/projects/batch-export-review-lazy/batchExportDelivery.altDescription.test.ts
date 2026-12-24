import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as encoding from '@/lib/export/exportFormats';
import { EXPORT_METADATA_CHARACTER_LIMITS } from '@/lib/export/metadata';
import { encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';
import { runControlledProjectExport } from '@/lib/library/batchExport';
import { DEFAULT_BATCH_EXPORT_SETTINGS, type BatchExportFormat, type BatchExportSettings } from '@/lib/library/batchExportSettings';
import { loadProjectDocumentComposite } from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef } from '@/lib/library/types';

vi.mock('@/engine/readExportBitmapPixels', () => ({ readExportBitmapPixels: vi.fn() }));
vi.mock('@/lib/library/projectDocuments', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/library/projectDocuments')>(),
  loadProjectDocumentComposite: vi.fn(),
}));

import { resetSessionDownloadedNamesForTests, runConfiguredBatchExport } from './batchExportDelivery';
import { exportConfiguredProjectPhotoDetailed, MAX_BATCH_EXPORT_FILE_DESCRIPTION_LENGTH } from './convertBatchExportFile';
import type { PresetExportRun } from './exportPresetBatch';

const latin1 = new TextDecoder('latin1');
const utf8 = new TextDecoder();

const SIZES: Record<string, [number, number]> = { a: [6, 4], b: [5, 5], c: [3, 7] };

function pixelsFor(id: string): { width: number; height: number; data: Uint8Array } {
  const [width, height] = SIZES[id] ?? [4, 4];
  const data = new Uint8Array(width * height * 4);
  for (let index = 0; index < data.length; index += 4) {
    data[index] = (index * 7 + id.charCodeAt(0)) & 0xff;
    data[index + 1] = (index * 13) & 0xff;
    data[index + 2] = (index * 29) & 0xff;
    data[index + 3] = 255;
  }
  return { width, height, data };
}

const refs = [
  { id: 'a', title: 'Steel locker', product: { sku: 'LK-1', imagePosition: 1 } },
  { id: 'b', title: 'Mail <box> & "slot"' },
  { id: 'c', title: 'The Classic box', product: { handle: 'classic-box', imagePosition: 1 } },
].map(ref => ({
  ...ref, width: SIZES[ref.id]![0], height: SIZES[ref.id]![1], layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `snap-${ref.id}`, fidelity: 'editable' },
})) as LibraryDocumentRef[];

const extension = (format: BatchExportFormat) => (format === 'jpeg' ? 'jpg' : format);

beforeEach(() => {
  vi.mocked(loadProjectDocumentComposite).mockImplementation(async id => pixelsFor(String(id).replace('snap-', '')));
});

afterEach(() => {
  vi.restoreAllMocks();
  resetSessionDownloadedNamesForTests();
});

/** An in-memory folder; files in a subfolder are keyed `sub/name`. */
function memoryDirectory(files: Map<string, Blob>, prefix = ''): FileSystemDirectoryHandle {
  return {
    async *keys() {
      for (const key of files.keys()) if (key.startsWith(prefix) && !key.slice(prefix.length).includes('/')) yield key.slice(prefix.length);
    },
    async getDirectoryHandle(name: string) { return memoryDirectory(files, `${prefix}${name}/`); },
    async getFileHandle(name: string, options?: FileSystemGetFileOptions) {
      const key = prefix + name;
      if (!files.has(key) && !options?.create) throw new DOMException('Missing', 'NotFoundError');
      return {
        getFile: async () => new File([files.get(key) ?? ''], name),
        createWritable: async () => {
          let pending: Blob;
          return {
            write: async (file: Blob) => { pending = file; },
            close: async () => { files.set(key, pending); },
            abort: async () => {},
          };
        },
      };
    },
  } as unknown as FileSystemDirectoryHandle;
}

const planFor = (format: BatchExportFormat) => refs.map(ref => ({ id: ref.id, title: ref.title, fileName: `${ref.id}.${extension(format)}` }));

/** Runs the production delivery into an in-memory folder; returns every written file's bytes by name. */
async function exportFolder(
  settings: BatchExportSettings, look?: string, presetRuns?: readonly PresetExportRun[],
): Promise<Map<string, Uint8Array>> {
  const files = new Map<string, Blob>();
  const directory = memoryDirectory(files);
  const current = () => true;
  await runConfiguredBatchExport({
    project: { id: 'p', name: 'Shop', createdAt: 1, updatedAt: 1, documents: refs } as never,
    scope: 'Selected',
    refs,
    names: planFor(settings.format),
    settings,
    destination: { kind: 'folder', directory },
    resolveDocumentFile: async () => null,
    runBatch: async (_project, _scope, documents, deps) => ({
      ...await runControlledProjectExport(documents, deps, {
        current, sourceCurrent: () => true, sourceChangedReason: 'changed', progress: vi.fn(),
      }),
      current,
    }),
    request: { current },
    ...(look ? { look } : {}),
    ...(presetRuns ? { presetRuns } : {}),
  });
  const out = new Map<string, Uint8Array>();
  for (const [name, blob] of files) out.set(name, new Uint8Array(await blob.arrayBuffer()));
  return out;
}

/** Main's call for each photo: the same arguments delivery passed before this change (no describer). */
async function mainBytes(settings: BatchExportSettings): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>();
  for (const ref of refs) {
    const name = `${ref.id}.${extension(settings.format)}`;
    const result = await exportConfiguredProjectPhotoDetailed(ref, name, settings, async () => null, () => true);
    out.set(name, new Uint8Array(await result!.file.arrayBuffer()));
  }
  return out;
}

function unescapeXml(value: string): string {
  return value.replace(/&lt;/gu, '<').replace(/&gt;/gu, '>').replace(/&amp;/gu, '&');
}

/** dc:creator, dc:rights and dc:description from the JPEG's XMP APP1 packets. */
function jpegXmp(bytes: Uint8Array): { creator: string[]; rights: string[]; description: string[] } {
  const found = { creator: [] as string[], rights: [] as string[], description: [] as string[] };
  let offset = 2;
  while (offset + 4 <= bytes.length && bytes[offset] === 0xff) {
    const marker = bytes[offset + 1]!;
    if (marker === 0xda || marker === 0xd9) break;
    const length = (bytes[offset + 2]! << 8) | bytes[offset + 3]!;
    const text = utf8.decode(bytes.subarray(offset + 4, offset + 2 + length));
    if (marker === 0xe1 && text.startsWith('http://ns.adobe.com/xap/1.0/\0')) {
      for (const m of text.matchAll(/<dc:creator><rdf:Seq><rdf:li>([^<]*)<\/rdf:li>/gu)) found.creator.push(unescapeXml(m[1]!));
      for (const m of text.matchAll(/<dc:rights><rdf:Alt><rdf:li xml:lang="x-default">([^<]*)<\/rdf:li>/gu)) found.rights.push(unescapeXml(m[1]!));
      for (const m of text.matchAll(/<dc:description><rdf:Alt><rdf:li xml:lang="x-default">([^<]*)<\/rdf:li>/gu)) found.description.push(unescapeXml(m[1]!));
    }
    offset += 2 + length;
  }
  return found;
}

/** Text chunk keyword → value pairs from a PNG. */
function pngText(bytes: Uint8Array): Record<string, string> {
  const out: Record<string, string> = {};
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset);
    const type = latin1.decode(bytes.subarray(offset + 4, offset + 8));
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === 'iTXt' || type === 'tEXt') {
      const nul = data.indexOf(0);
      out[latin1.decode(data.subarray(0, nul))] = type === 'iTXt' ? utf8.decode(data.subarray(nul + 5)) : latin1.decode(data.subarray(nul + 1));
    }
    offset += 12 + length;
  }
  return out;
}

/** The CSV's Alt Text cell per file name (the last column; these cells hold no commas inside quotes but one). */
function altTextCells(csvBytes: Uint8Array): Map<string, string> {
  const rows = utf8.decode(csvBytes).trim().split('\r\n').slice(1);
  const cells = new Map<string, string>();
  for (const row of rows) {
    const fields = [...row.matchAll(/"((?:[^"]|"")*)"/gu)].map(m => m[1]!.replace(/""/gu, '"'));
    cells.set(fields[0]!, fields.at(-1)!);
  }
  return cells;
}

const descriptionsReachingWriter = (spy: { readonly mock: { readonly calls: readonly Parameters<typeof encoding.encodePixelsToBlob>[] } }) =>
  spy.mock.calls.filter(([, options]) => options.metadata?.description !== undefined).length;

describe('alt text written as each file\'s Description', () => {
  it.each(['jpeg', 'png'] as const)('%s: each photo carries its own CSV alt text as the Description, beside Author and Copyright', async format => {
    const encode = vi.spyOn(encoding, 'encodePixelsToBlob');
    const files = await exportFolder({
      ...DEFAULT_BATCH_EXPORT_SETTINGS, format, includeExportListCsv: true,
      altTextTemplate: '{title}, {look} {width}x{height}', fileAuthor: 'Ana Ruiz', fileCopyright: '© 2026 Ana Ruiz',
    }, 'Studio white');
    const cells = altTextCells(files.get('export-list.csv')!);
    expect([...cells.keys()]).toEqual(['a', 'b', 'c'].map(id => `${id}.${extension(format)}`));
    expect(cells.get(`b.${extension(format)}`)).toBe('Mail <box> & "slot", Studio white 5x5');
    for (const [name, cell] of cells) {
      const bytes = files.get(name)!;
      if (format === 'jpeg') {
        expect(jpegXmp(bytes)).toEqual({ creator: ['Ana Ruiz'], rights: ['© 2026 Ana Ruiz'], description: [cell] });
      } else {
        expect(pngText(bytes)).toEqual({ Author: 'Ana Ruiz', Copyright: '© 2026 Ana Ruiz', Description: cell });
      }
    }
    // Rule 12: the production delivery reaches the writer with a description once per photo.
    expect(descriptionsReachingWriter(encode)).toBe(3);
  });

  it.each([
    ['no template', { format: 'jpeg', includeExportListCsv: true }],
    ['list off', { format: 'jpeg', altTextTemplate: '{title}' }],
    ['no template (PNG)', { format: 'png', includeExportListCsv: true, fileAuthor: 'Ana' }],
    ['list off (PNG)', { format: 'png', altTextTemplate: '{title}', fileCopyright: 'Ana' }],
  ] as const)('%s: every photo\'s bytes equal main\'s and no description reaches the writer', async (_label, extra) => {
    const settings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, ...extra } as BatchExportSettings;
    const encode = vi.spyOn(encoding, 'encodePixelsToBlob');
    const files = await exportFolder(settings);
    expect(descriptionsReachingWriter(encode)).toBe(0);
    const main = await mainBytes(settings);
    expect(main.size).toBe(3);
    for (const [name, bytes] of main) expect(files.get(name)).toEqual(bytes);
  });

  it('WebP with a template: encoder options and bytes equal main\'s; the CSV still has the cell', async () => {
    // Node has no WebP encoder: the stand-in's bytes are the options it was called with.
    const encode = vi.spyOn(encoding, 'encodePixelsToBlob').mockImplementation(async (_pixels, options) => new Blob([JSON.stringify(options)]));
    const settings: BatchExportSettings = {
      ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'webp', includeExportListCsv: true, altTextTemplate: '{title}', fileAuthor: 'Ana',
    };
    const files = await exportFolder(settings);
    expect(descriptionsReachingWriter(encode)).toBe(0);
    expect(altTextCells(files.get('export-list.csv')!).get('a.webp')).toBe('Steel locker');
    const main = await mainBytes(settings);
    for (const [name, bytes] of main) expect(files.get(name)).toEqual(bytes);
  });

  it('a plain PNG is encoded to carry its Description, and still copied when the alt text renders empty', async () => {
    const source = pixelsFor('a');
    const plain = encodeRgba8PngFastBytes(source);
    const linked = { ...refs[0]!, source: { kind: 'handle', handle: {} as FileSystemFileHandle } } as LibraryDocumentRef;
    const settings: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'png' };
    const run = async (describe?: (size: { width: number; height: number }) => string) => {
      const result = await exportConfiguredProjectPhotoDetailed(
        linked, 'a.png', settings, async () => new File([plain as BlobPart], 'a.png'), () => true, ...(describe ? [describe] : []),
      );
      return new Uint8Array(await result!.file.arrayBuffer());
    };
    expect(await run()).toEqual(plain);
    expect(await run(() => '   ')).toEqual(plain);
    const described = await run(({ width, height }) => `Locker ${width}x${height}`);
    expect(pngText(described)).toEqual({ Description: 'Locker 6x4' });
  });

  it('a Description over the writer\'s limit is cut to it, as the single-photo export\'s field allows', async () => {
    expect(MAX_BATCH_EXPORT_FILE_DESCRIPTION_LENGTH).toBe(EXPORT_METADATA_CHARACTER_LIMITS.description);
    const encode = vi.spyOn(encoding, 'encodePixelsToBlob');
    const long = '\u{1F512}'.repeat(3_000);
    const result = await exportConfiguredProjectPhotoDetailed(
      refs[0]!, 'a.jpg', { ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'jpeg' }, async () => null, () => true, () => long,
    );
    const description = jpegXmp(new Uint8Array(await result!.file.arrayBuffer())).description;
    expect(description).toEqual(['\u{1F512}'.repeat(EXPORT_METADATA_CHARACTER_LIMITS.description)]);
    expect(descriptionsReachingWriter(encode)).toBe(1);
  });

  it('several presets: each preset\'s files carry that preset\'s own alt text', async () => {
    const run = (presetId: string, settings: BatchExportSettings): PresetExportRun => ({
      presetId, presetName: presetId, folderName: presetId, settings, names: planFor(settings.format),
    });
    const encode = vi.spyOn(encoding, 'encodePixelsToBlob');
    const jpeg = { ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'jpeg', includeExportListCsv: true, altTextTemplate: 'A {title}' } as const;
    const png = { ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'png', includeExportListCsv: true, altTextTemplate: 'B {sku}' } as const;
    const files = await exportFolder(jpeg, undefined, [run('one', jpeg), run('two', png)]);
    expect(jpegXmp(files.get('one/a.jpg')!).description).toEqual(['A Steel locker']);
    expect(pngText(files.get('two/a.png')!).Description).toBe('B LK-1');
    // A photo with no SKU renders the trimmed text, the same as its CSV cell.
    expect(pngText(files.get('two/b.png')!).Description).toBe(altTextCells(files.get('two/export-list.csv')!).get('b.png'));
    expect(descriptionsReachingWriter(encode)).toBe(6);
  });
});
