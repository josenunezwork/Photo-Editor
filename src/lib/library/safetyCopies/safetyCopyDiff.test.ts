import { describe, expect, it } from 'vitest';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { copyProject } from './copyProject';
import { copyContentSignature, describeSafetyCopyDiff, diffSafetyCopyAgainstProject, hasSafetyCopyChanges, localProjectContentSignature } from './safetyCopyDiff';
import { Disk } from './safetyCopyDisk.fixture';
import { openSafetyCopyFolder, readSafetyCopy, type SafetyCopy } from './safetyCopyFolder';
import { base64ToBytes, bytesToBase64, mergeWorkspaceSnapshots, readSafetyWorkspace, writeSafetyWorkspace, type SafetyWorkspaceFile, type WorkspaceSnapshot } from './workspaceCopy';

const photo = (id: string, title: string, over: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef => ({
  id, title, width: 100, height: 100, layerCount: 1, addedAt: 1, thumbnail: null,
  source: { kind: 'snapshot', tileDocumentId: `tiles-${id}` },
  ...over,
} as unknown as LibraryDocumentRef);

describe('safetyCopyDiff & content comparison', () => {
  it('treats identical copies as equal and detects rating or note changes', async () => {
    const disk = new Disk();
    const folder = await openSafetyCopyFolder(disk.directory(), 'Read me');
    const pixels = new Map([['tiles-a', 'alpha'], ['tiles-b', 'beta']]);
    const deps = {
      seen: new Map<string, string>(),
      remember: async () => undefined,
      opens: async () => true,
      readSnapshot: async (id: string) => new TextEncoder().encode(pixels.get(id) ?? ''),
      details: {},
    };
    const p1: LibraryProject = {
      id: 'proj-1', name: 'Autumn Mugs', notes: 'Warm lighting', createdAt: 1, updatedAt: 10,
      documents: [photo('a', 'mug-001', { rating: 4 }), photo('b', 'mug-002')],
    };
    const r1 = await copyProject(folder, p1, null, 's1', { ...deps, deviceId: 'mac-1', deviceName: 'Mac 1' });
    // Brought back on mac-2 with fresh photo ids, identical content.
    const p2Same: LibraryProject = {
      id: 'proj-2', name: 'Autumn Mugs', notes: 'Warm lighting', createdAt: 2, updatedAt: 20,
      documents: [photo('x1', 'mug-001', { rating: 4, source: { kind: 'snapshot', tileDocumentId: 'tiles-a' } }), photo('x2', 'mug-002', { source: { kind: 'snapshot', tileDocumentId: 'tiles-b' } })],
    };
    const r2 = await copyProject(folder, p2Same, null, 's2', { ...deps, deviceId: 'mac-2', deviceName: 'Mac 2' });
    const c1 = (await readSafetyCopy(folder, r1.copyId)) as SafetyCopy;
    const c2 = (await readSafetyCopy(folder, r2.copyId)) as SafetyCopy;
    expect(copyContentSignature(c1)).toBe(copyContentSignature(c2));
    expect(localProjectContentSignature(p1, r1.photos, c1)).toBe(copyContentSignature(c2));

    // Change 1 photo edit, 2 ratings and project notes on mac-2.
    pixels.set('tiles-a-edited', 'alpha-edited');
    const p2Changed: LibraryProject = {
      id: 'proj-2', name: 'Autumn Mugs', notes: 'Warm lighting + crop', createdAt: 2, updatedAt: 30,
      documents: [
        photo('x1', 'mug-001', { rating: 5, edited: true, source: { kind: 'snapshot', tileDocumentId: 'tiles-a-edited' } }),
        photo('x2', 'mug-002', { rating: 3, source: { kind: 'snapshot', tileDocumentId: 'tiles-b' } }),
      ],
    };
    const r2Changed = await copyProject(folder, p2Changed, r2, 's3', { ...deps, deviceId: 'mac-2', deviceName: 'Mac 2' });
    const c2Changed = (await readSafetyCopy(folder, r2Changed.copyId)) as SafetyCopy;
    expect(copyContentSignature(c1)).not.toBe(copyContentSignature(c2Changed));

    const diff = diffSafetyCopyAgainstProject(c2Changed, p1, r1.photos, c1);
    expect(hasSafetyCopyChanges(diff)).toBe(true);
    expect(diff).toMatchObject({ edited: 1, ratings: 2, added: 0, removed: 0 });
    expect(diff.notesChanged).toBe(true);
    expect(describeSafetyCopyDiff(diff)).toBe('1 photo, 2 ratings, notes');
    // Without a copy of its own this computer does not know the bytes here, so no photo is said to differ.
    expect(diffSafetyCopyAgainstProject(c2Changed, p1, {}, null)).toMatchObject({ edited: 0, ratings: 2 });

    const p2Product: LibraryProject = {
      ...p2Same, updatedAt: 40, productSheet: { version: 1, products: [{ id: 'x1', name: 'Mug', code: '4702' }] },
      documents: [{ ...p2Same.documents[0]!, product: { sku: '4702' } }, p2Same.documents[1]!],
    };
    const r2Product = await copyProject(folder, p2Product, r2Changed, 's4', { ...deps, deviceId: 'mac-2', deviceName: 'Mac 2' });
    const c2Product = (await readSafetyCopy(folder, r2Product.copyId)) as SafetyCopy;
    expect(localProjectContentSignature(p1, r1.photos, c1)).not.toBe(copyContentSignature(c2Product));
    expect(describeSafetyCopyDiff(diffSafetyCopyAgainstProject(c2Product, p1, r1.photos, c1))).toBe('products of 1 photo, project details');
  });
});

describe('workspaceCopy in safety folder', () => {
  it('writes brand kits with logos, looks, styles and export presets beside Projects without overwriting other devices', async () => {
    const disk = new Disk();
    const folder = await openSafetyCopyFolder(disk.directory(), 'Read me');
    const logoBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
    const mac1: WorkspaceSnapshot = {
      deviceId: 'mac-1',
      deviceName: 'Mac 1',
      copiedAt: 100,
      brandKits: [{ id: 'bk-12345678', name: 'Acme', swatches: ['#112233'], updatedAt: 100, logoPngBase64: bytesToBase64(logoBytes) }],
      adjustLooks: [{ id: 'look-1', label: 'Warm Film', nodes: [] }],
      textStyles: [{ id: 'ts-1', label: 'Hero', patch: { align: 'left', bold: true, color: '#ffffff', fontFamily: 'sans-serif', fontSize: 48, italic: false, letterSpacing: 0, lineHeight: 1.2 } }],
      layerStyles: [{ id: 'ls-1', label: 'Soft Shadow', styles: [] }],
      exportPresets: [{ name: 'Shop Web', format: 'jpeg', background: 'white', previewBackdrop: 'white', quality: 0.9, sizes: [{ scale: 1, suffix: '' }], scope: 'document' }],
      batchExportPresets: [],
    };
    expect(await writeSafetyWorkspace(folder, mac1)).toBe(true);
    expect(disk.files.has('/Project Copies/workspace.json')).toBe(true);

    const mac2: WorkspaceSnapshot = {
      deviceId: 'mac-2',
      deviceName: 'Mac 2',
      copiedAt: 200,
      brandKits: [{ id: 'bk-87654321', name: 'Studio', swatches: ['#fafafa'], updatedAt: 200 }],
      adjustLooks: [],
      textStyles: [],
      layerStyles: [],
      exportPresets: [],
      batchExportPresets: [],
    };
    expect(await writeSafetyWorkspace(folder, mac2)).toBe(true);
    const read = await readSafetyWorkspace(folder);
    expect(read && typeof read !== 'string').toBe(true);
    const merged = mergeWorkspaceSnapshots(read as Exclude<typeof read, string | null>);
    expect(merged.brandKits.map(kit => kit.name)).toEqual(['Studio', 'Acme']);
    expect(base64ToBytes(merged.brandKits[1]!.logoPngBase64!)).toEqual(logoBytes);
    expect(merged.adjustLooks).toHaveLength(1);
    expect(merged.textStyles).toHaveLength(1);
    expect(merged.layerStyles).toHaveLength(1);
    expect(merged.exportPresets).toHaveLength(1);

    // A logo that cannot be read this time does not take the copied one away; one the person removed goes.
    const { logoPngBase64: _, ...withoutLogo } = mac1.brandKits[0]!;
    const later: WorkspaceSnapshot = { ...mac1, copiedAt: 300, brandKits: [{ ...withoutLogo, swatches: ['#445566'] }] };
    const logoInFolder = async () => ((await readSafetyWorkspace(folder)) as SafetyWorkspaceFile).byDevice['mac-1']!.brandKits[0];
    await writeSafetyWorkspace(folder, later, ['bk-12345678']);
    expect(await logoInFolder()).toMatchObject({ swatches: ['#445566'], logoPngBase64: bytesToBase64(logoBytes) });
    await writeSafetyWorkspace(folder, later);
    expect((await logoInFolder())?.logoPngBase64).toBeUndefined();
  });
});
