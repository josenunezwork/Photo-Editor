import { describe, expect, it } from 'vitest';

import { canonicalExportFileName, exportFileNameDraft } from '@/lib/export/encode';
import {
  FolderConflictWriteError,
  folderNameKey,
  isValidFolderFileName,
  writeFolderFile,
} from '@/lib/export/folderConflictWriter';
import { exportFileNamePreview } from '@/lib/export/summary';
import { exportTargetFileName } from '@/lib/export/workspace';
import { batchExportBaseName, planUniqueExportNames } from '@/lib/library/batchExportNames';
import { photoshopDownloadName } from '@/lib/project/photoshop';
import { openRasterDownloadName, projectFileNamePreview, sanitizeFileName } from '@/lib/project/projectFileKinds';

function makeMemoryDirectory(initial: readonly (readonly [string, string | null])[], maxBytes = 255) {
  const entries = new Map<string, string | null>(initial);
  const encoder = new TextEncoder();
  const directory = {
    async removeEntry(name: string) {
      if (!entries.delete(name)) throw new DOMException('Missing', 'NotFoundError');
    },
    async *keys() {
      yield* entries.keys();
    },
    async getFileHandle(name: string, options?: FileSystemGetFileOptions) {
      if (encoder.encode(name).length > maxBytes) {
        throw new DOMException(`Name exceeds ${maxBytes.toString()} bytes`, 'TypeError');
      }
      if (!entries.has(name) && !options?.create) throw new DOMException('Missing', 'NotFoundError');
      if (entries.get(name) === null) throw new DOMException('Directory', 'TypeMismatchError');
      if (!entries.has(name)) entries.set(name, '');
      return {
        getFile: async () => new File([entries.get(name) ?? ''], name, { lastModified: 1 }),
        createWritable: async () => {
          let pending = '';
          return {
            write: async (file: Blob) => { pending = await file.text(); },
            close: async () => { entries.set(name, pending); },
            abort: async () => undefined,
          };
        },
      };
    },
  } as unknown as FileSystemDirectoryHandle;
  return { entries, directory };
}

describe('file name handling — uncovered edge cases and defects', () => {
  it.fails('photoshopDownloadName strips an existing .psd or .psb extension instead of doubling it', () => {
    // Defect: src/lib/project/photoshop.ts:284-286 appends `.psd` without stripping `.psd`/`.psb`,
    // unlike openRasterDownloadName, projectFileNamePreview, and exportFileNamePreview.
    expect(photoshopDownloadName({ name: 'portrait.psd' })).toBe('portrait.psd');
    expect(photoshopDownloadName({ name: 'banner.PSB' })).toBe('banner.psd');
  });

  it.fails('photoshopDownloadName does not emit a leading-dot hidden file for ".."', () => {
    // Defect: src/lib/project/photoshop.ts:2958-2965 retains "." in sanitizeBaseName, turning ".." into "...psd".
    expect(photoshopDownloadName({ name: '..' })).toBe('Untitled.psd');
  });

  it.fails('exportTargetFileName agrees with exportFileNamePreview for double-extension names and preserves suffix text', () => {
    // Defect: src/lib/export/workspace.ts:221-232 passes the stripped stem back into exportFileNamePreview,
    // which strips a second extension ("photo.jpg.png" -> "photo.png" instead of "photo.jpg.png") and
    // strips extensions from user suffixes ("-web.jpg" -> "-web").
    const singlePreview = exportFileNamePreview('photo.jpg.png', 'png').downloadName;
    expect(singlePreview).toBe('photo.jpg.png');
    expect(exportTargetFileName('photo.jpg.png', 'png', { scale: 1, suffix: '' }, 1)).toBe(singlePreview);
    expect(exportTargetFileName('photo', 'png', { scale: 1, suffix: '-web.jpg' }, 1)).toBe('photo-web.jpg.png');
  });

  it.fails('exportFileNameDraft and canonicalExportFileName fall back to Untitled for extension-only names', () => {
    // Defect: src/lib/export/encode.ts:161-166 strips the extension without falling back when the stem
    // becomes empty, yielding hidden dotfiles ".jpg" and ".png".
    expect(exportFileNameDraft('.png', 'jpeg')).toBe('Untitled.jpg');
    expect(canonicalExportFileName('.png', 'png')).toBe('Untitled.png');
  });

  it.fails('writeFolderFile keep-both keeps de-collided names within the 255-byte filesystem limit', async () => {
    // Defect: src/lib/export/folderConflictWriter.ts:154-166 validates plannedName <= 255 bytes, then
    // appends ` (2)` when occupied without trimming the stem or re-checking isValidFolderFileName,
    // generating a 259-byte name that filesystems reject.
    const existing = `${'b'.repeat(251)}.jpg`;
    expect(isValidFolderFileName(existing)).toBe(true);
    const folder = makeMemoryDirectory([[existing, 'old']]);
    const names = new Set([folderNameKey(existing)]);
    const result = await writeFolderFile(folder.directory, new File(['new'], existing), existing, {
      policy: 'keep-both',
      current: () => true,
      names,
      plannedNames: new Set([folderNameKey(existing)]),
    });
    expect(result.status).toBe('written');
    if (result.status === 'written') {
      expect(isValidFolderFileName(result.name)).toBe(true);
    }
  });

  it.fails('planUniqueExportNames produces folder-valid names for titles with C1 control chars or >255 UTF-8 bytes', async () => {
    // Defect: src/lib/library/batchExportNames.ts:16-39 does not strip C1 control characters (\u0080-\u009f)
    // or cap UTF-8 byte length to 255 bytes, so writeFolderFile (folderConflictWriter.ts:43-55) refuses them
    // with FolderConflictWriteError('invalid-name').
    const plan = planUniqueExportNames([
      { id: 'c1', title: 'Look \u0085 Name' },
      { id: 'long', title: 'é'.repeat(130) },
    ], '.png');
    for (const entry of plan) {
      expect(isValidFolderFileName(entry.fileName)).toBe(true);
      const folder = makeMemoryDirectory([]);
      const result = await writeFolderFile(folder.directory, new File(['x'], entry.fileName), entry.fileName, {
        policy: 'keep-both',
        current: () => true,
        names: new Set(),
        plannedNames: new Set([folderNameKey(entry.fileName)]),
      });
      expect(result).toEqual({ status: 'written', name: entry.fileName });
    }
  });

  it.fails('writeFolderFile keep-both does not emit a leading-space name when a dotfile already exists', async () => {
    // Defect: src/lib/export/folderConflictWriter.ts:154-156 uses `dot >= 0` instead of `dot > 0`,
    // splitting ".png" into stem "" and extension ".png", producing " (2).png".
    const folder = makeMemoryDirectory([['.png', 'old']]);
    const result = await writeFolderFile(folder.directory, new File(['new'], '.png'), '.png', {
      policy: 'keep-both',
      current: () => true,
      names: new Set([folderNameKey('.png')]),
      plannedNames: new Set([folderNameKey('.png')]),
    });
    expect(result.status).toBe('written');
    if (result.status === 'written') {
      expect(result.name.startsWith(' ')).toBe(false);
    }
  });

  it('projectFileNamePreview strips repeated .gimpshop extensions and falls back on extension-only names', () => {
    expect(projectFileNamePreview('poster.gimpshop.GIMPSHOP').downloadName).toBe('poster.gimpshop');
    expect(projectFileNamePreview('.gimpshop').downloadName).toBe('Untitled.gimpshop');
    expect(projectFileNamePreview('🎨 café / 2026?').downloadName).toBe('🎨 café _ 2026_.gimpshop');
  });

  it('openRasterDownloadName falls back to Untitled on extension-only names and preserves Unicode', () => {
    expect(openRasterDownloadName({ name: '.ora' })).toBe('Untitled.ora');
    expect(openRasterDownloadName({ name: '  Poster.ORA  ' })).toBe('Poster.ora');
    expect(sanitizeFileName('a\r\nb')).toBe('a__b');
  });

  it('batchExportBaseName prefixes Windows reserved stems, keeps numeric versions, and de-collides NFC/NFD equivalents', () => {
    expect(batchExportBaseName('CON')).toBe('_CON');
    expect(batchExportBaseName('nul.png')).toBe('_nul');
    expect(batchExportBaseName('LPT1')).toBe('_LPT1');
    expect(batchExportBaseName('Look 1.5')).toBe('Look 1.5');
    expect(batchExportBaseName('   ...   ')).toBe('document');

    const planned = planUniqueExportNames([
      { id: 'nfc', title: 'Caf\u00e9.jpg' },
      { id: 'nfd', title: 'Cafe\u0301.png' },
      { id: 'upper', title: 'CAF\u00c9.webp' },
    ], '.png');
    expect(planned.map((entry) => entry.fileName)).toEqual(['Caf\u00e9.png', 'Cafe\u0301 (2).png', 'CAF\u00c9 (3).png']);
  });

  it('writeFolderFile rejects C1 control characters before touching the directory', async () => {
    const folder = makeMemoryDirectory([]);
    await expect(writeFolderFile(folder.directory, new File(['x'], 'bad'), 'bad\u0085.png', {
      policy: 'replace',
      current: () => true,
      names: new Set(),
      plannedNames: new Set(),
    })).rejects.toBeInstanceOf(FolderConflictWriteError);
  });
});
