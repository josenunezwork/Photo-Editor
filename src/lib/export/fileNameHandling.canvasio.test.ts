import { describe, expect, it } from 'vitest';

import { canonicalExportFileName, exportFileNameDraft } from '@/lib/export/exportFormats';
import {
  FolderConflictWriteError,
  folderNameKey,
  isValidFolderFileName,
  writeFolderFile,
} from '@/lib/export/folderConflictWriter';
import { exportFileNamePreview } from '@/lib/export/summary';
import { exportTargetFileName, suggestedExportSuffix } from '@/lib/export/exportSizePresets';
import { planUniqueExportNames, reserveExportFileName } from '@/lib/library/batchExportNames';
import { photoshopDownloadName } from '@/lib/project/photoshop';

function makeMemoryDirectory(initial: readonly (readonly [string, string | null])[], maxBytes = 255) {
  const entries = new Map<string, string | null>(initial);
  const calls: string[] = [];
  const encoder = new TextEncoder();
  const directory = {
    async removeEntry(name: string) {
      calls.push(`removeEntry ${name}`);
      if (!entries.delete(name)) throw new DOMException('Missing', 'NotFoundError');
    },
    async *keys() {
      calls.push('keys');
      yield* entries.keys();
    },
    async getFileHandle(name: string, options?: FileSystemGetFileOptions) {
      calls.push(`getFileHandle ${name}`);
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
  return { calls, entries, directory };
}

describe('file name handling — uncovered edge cases and defects', () => {
  it('photoshopDownloadName strips an existing .psd or .psb extension instead of doubling it', () => {
    expect(photoshopDownloadName({ name: 'portrait.psd' })).toBe('portrait.psd');
    expect(photoshopDownloadName({ name: 'banner.PSB' })).toBe('banner.psd');
    expect(photoshopDownloadName({ name: 'layered.psd.psb' })).toBe('layered.psd');
    expect(photoshopDownloadName({ name: '.psd' })).toBe('Untitled.psd');
  });

  it('exportTargetFileName agrees with exportFileNamePreview for double-extension names and preserves suffix text', () => {
    const singlePreview = exportFileNamePreview('photo.jpg.png', 'png').downloadName;
    expect(singlePreview).toBe('photo.jpg.png');
    expect(exportTargetFileName('photo.jpg.png', 'png', { scale: 1, suffix: '' }, 1)).toBe(singlePreview);
    expect(exportTargetFileName('photo', 'png', { scale: 1, suffix: '-web.jpg' }, 1)).toBe('photo-web.jpg.png');
  });

  it('exportFileNameDraft and canonicalExportFileName fall back to Untitled for extension-only names', () => {
    expect(exportFileNameDraft('.png', 'jpeg')).toBe('Untitled.jpg');
    expect(canonicalExportFileName('.png', 'png')).toBe('Untitled.png');
    expect(canonicalExportFileName('  .PDF  ', 'pdf')).toBe('Untitled.pdf');
  });

  it('writeFolderFile keep-both keeps de-collided names within the 255-byte filesystem limit', async () => {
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

    // Multi-byte / surrogate-pair stems trim cleanly on code-point boundaries.
    const emojiExisting = `${'🎨'.repeat(62)}abc.jpg`;
    expect(isValidFolderFileName(emojiExisting)).toBe(true);
    const emojiFolder = makeMemoryDirectory([[emojiExisting, 'old']]);
    const emojiResult = await writeFolderFile(emojiFolder.directory, new File(['new'], emojiExisting), emojiExisting, {
      policy: 'keep-both',
      current: () => true,
      names: new Set([folderNameKey(emojiExisting)]),
      plannedNames: new Set([folderNameKey(emojiExisting)]),
    });
    expect(emojiResult.status).toBe('written');
    if (emojiResult.status === 'written') {
      expect(isValidFolderFileName(emojiResult.name)).toBe(true);
      expect(emojiResult.name).toBe(`${'🎨'.repeat(61)} (2).jpg`);
    }
  });

  it('planUniqueExportNames produces folder-valid names for titles with C1 control chars or >255 UTF-8 bytes', async () => {
    const plan = planUniqueExportNames([
      { id: 'c1', title: 'Look \u0085 Name' },
      { id: 'long', title: 'é'.repeat(130) },
      { id: 'long-dup', title: 'é'.repeat(130) },
    ], '.png');
    expect(new Set(plan.map((entry) => folderNameKey(entry.fileName))).size).toBe(plan.length);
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

  it('leaves names that already fit unchanged and trims only the file name of a folder-prefixed ZIP entry', () => {
    const fitsLeaf = 'a'.repeat(240);
    expect(reserveExportFileName(`Large/${fitsLeaf}`, '.png', new Set())).toBe(`Large/${fitsLeaf}.png`);
    const used = new Set<string>();
    expect(reserveExportFileName('Photo', '.png', used)).toBe('Photo.png');
    expect(reserveExportFileName('Photo', '.png', used)).toBe('Photo (2).png');
    // Only the file name is trimmed; the folder prefix stays whole.
    expect(reserveExportFileName(`Large/${'a'.repeat(260)}`, '.png', new Set())).toBe(`Large/${'a'.repeat(251)}.png`);
    expect(photoshopDownloadName({ name: 'photo ' })).toBe('photo_.psd');
    expect(photoshopDownloadName({ name: '  Cover  ' })).toBe('Cover.psd');
    expect(photoshopDownloadName({ name: 'cover.psd ' })).toBe('cover.psd');
    expect(exportTargetFileName('photo', 'jpeg', { scale: 0.5, suffix: '' }, 2)).toBe(`photo${suggestedExportSuffix(0.5)}.jpg`);
    expect(canonicalExportFileName('Holiday.jpeg', 'jpeg')).toBe('Holiday.jpg');
  });

  it('writeFolderFile rejects C1 control characters before touching the directory', async () => {
    const folder = makeMemoryDirectory([]);
    await expect(writeFolderFile(folder.directory, new File(['x'], 'bad'), 'bad\u0085.png', {
      policy: 'replace',
      current: () => true,
      names: new Set(),
      plannedNames: new Set(),
    })).rejects.toBeInstanceOf(FolderConflictWriteError);
    expect(folder.calls).toEqual([]);
  });

  it('canonicalExportFileName, exportFileNamePreview and exportTargetFileName sanitize C1 controls and keep >255-byte emoji names with suffixes folder-valid', () => {
    const tricky = `dir/sub_${'a'.repeat(180)}_📷_"quoted"_\u0085_'apos'_\\back`;
    for (const format of ['jpeg', 'png', 'webp', 'tiff', 'pdf'] as const) {
      const out = canonicalExportFileName(tricky, format);
      expect(isValidFolderFileName(out)).toBe(true);
      expect(out).not.toMatch(/[/\\"]/);
      const preview = exportFileNamePreview(tricky, format).downloadName;
      expect(preview).toBe(out);
      expect(isValidFolderFileName(preview)).toBe(true);
    }
    const emojiHeavy = '📷'.repeat(80);
    const outEmoji = canonicalExportFileName(emojiHeavy, 'jpeg');
    expect(isValidFolderFileName(outEmoji)).toBe(true);
    expect(new TextEncoder().encode(outEmoji).length).toBeLessThanOrEqual(255);
    expect(exportFileNamePreview(emojiHeavy, 'jpeg').downloadName).toBe(outEmoji);

    const scaled2x = exportTargetFileName(emojiHeavy, 'png', { scale: 2, suffix: '-2x' }, 2);
    expect(isValidFolderFileName(scaled2x)).toBe(true);
    expect(scaled2x.endsWith('-2x.png')).toBe(true);
    expect(new TextEncoder().encode(scaled2x).length).toBeLessThanOrEqual(255);

    const autoSuffix = exportTargetFileName(`${emojiHeavy}\u0085`, 'png', { scale: 0.5, suffix: '' }, 2);
    expect(isValidFolderFileName(autoSuffix)).toBe(true);
    expect(autoSuffix.endsWith(`${suggestedExportSuffix(0.5)}.png`)).toBe(true);
    expect(new TextEncoder().encode(autoSuffix).length).toBeLessThanOrEqual(255);
  });
});
