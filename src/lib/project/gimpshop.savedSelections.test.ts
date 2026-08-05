import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

import { createBlankDocument } from '@/model/Document';
import { createSelectionFromMask } from '@/model/Selection';
import { createSavedSelection, type SavedSelection } from '@/model/SavedSelection';

import { createGimpshopArchive, parseGimpshopProject } from './gimpshop';

interface MutableManifest {
  document: Record<string, unknown>;
  format: unknown;
  layers: unknown;
  savedAt: unknown;
  version: unknown;
  viewport: unknown;
}

function projectFile(archive: Uint8Array): File {
  return {
    arrayBuffer: async () => archive.buffer.slice(archive.byteOffset, archive.byteOffset + archive.byteLength),
    size: archive.byteLength,
  } as File;
}

function rewrite(
  archive: Uint8Array,
  mutate: (manifest: MutableManifest, files: Record<string, Uint8Array>) => void,
): Uint8Array {
  const files = unzipSync(archive);
  const manifest = JSON.parse(strFromU8(files['manifest.json']!)) as MutableManifest;
  mutate(manifest, files);
  files['manifest.json'] = strToU8(JSON.stringify(manifest));
  return zipSync(files);
}

function savedSelection(name: string, id: string): SavedSelection {
  const data = new Float32Array(16 * 16);

  for (let y = 4; y < 6; y += 1) {
    for (let x = 4; x < 6; x += 1) {
      data[y * 16 + x] = 1;
    }
  }

  return createSavedSelection({ id, name, selection: createSelectionFromMask(16, 16, data, 3) })!;
}

async function archiveWith(savedSelections: readonly SavedSelection[]): Promise<Uint8Array> {
  return createGimpshopArchive({
    document: createBlankDocument(16, 16, 'Saved selection project'),
    viewport: { zoom: 1, panX: 0, panY: 0 },
    readLayerPixels: () => ({ width: 16, height: 16, data: new Uint8Array(16 * 16 * 4) }),
    readMaskPixels: () => null,
    savedSelections,
    encodePixels: async () => new Uint8Array([1, 2, 3]),
  });
}

describe('.gimpshop saved selections', () => {
  it('round-trips stored selections through the archive', async () => {
    const source = savedSelection('Sky line', 'saved-1');
    const parsed = await parseGimpshopProject(projectFile(await archiveWith([source])));

    expect(parsed.savedSelections).toHaveLength(1);

    const restored = parsed.savedSelections[0]!;
    expect(restored.id).toBe('saved-1');
    expect(restored.name).toBe('Sky line');
    expect(restored.width).toBe(16);
    expect(restored.height).toBe(16);
    expect(restored.feather).toBe(3);
    expect(restored.bounds).toEqual({ x: 4, y: 4, w: 2, h: 2 });
    expect(restored.encoding).toBe(source.encoding);
    expect(Array.from(restored.data)).toEqual(Array.from(source.data));
  });

  it('writes each stored selection as its own archive entry, not a PNG', async () => {
    const files = unzipSync(await archiveWith([savedSelection('Sky', 'saved-1')]));

    expect(Object.keys(files)).toContain('selections/saved-1.bin');
  });

  it('loads a legacy archive that has no savedSelections field at all', async () => {
    const archive = rewrite(await archiveWith([savedSelection('Sky', 'saved-1')]), (manifest, files) => {
      delete manifest.document.savedSelections;
      delete files['selections/saved-1.bin'];
    });

    const parsed = await parseGimpshopProject(projectFile(archive));
    expect(parsed.savedSelections).toEqual([]);
    expect(parsed.document.name).toBe('Saved selection project');
  });

  it('omits the field for a caller that passes no stored selections', async () => {
    const parsed = await parseGimpshopProject(projectFile(await archiveWith([])));

    expect(parsed.savedSelections).toEqual([]);
  });

  it('drops a malformed row without failing the whole project load', async () => {
    const archive = rewrite(await archiveWith([savedSelection('Sky', 'saved-1')]), (manifest) => {
      const rows = manifest.document.savedSelections as Array<Record<string, unknown>>;
      rows.push({ ...rows[0], id: 'saved-2', encoding: 'rle16', asset: 'selections/saved-2.bin' });
      rows.push({ ...rows[0], id: 'saved-3', bounds: { x: 40, y: 40, w: 2, h: 2 } });
    });

    const parsed = await parseGimpshopProject(projectFile(archive));
    expect(parsed.savedSelections.map((entry) => entry.id)).toEqual(['saved-1']);
  });

  it('drops a row whose asset is missing rather than throwing', async () => {
    const archive = rewrite(await archiveWith([savedSelection('Sky', 'saved-1')]), (_manifest, files) => {
      delete files['selections/saved-1.bin'];
    });

    const parsed = await parseGimpshopProject(projectFile(archive));
    expect(parsed.savedSelections).toEqual([]);
  });

  it('rejects coverage bytes that disagree with their manifest bounds', async () => {
    const archive = rewrite(await archiveWith([savedSelection('Sky', 'saved-1')]), (manifest) => {
      const rows = manifest.document.savedSelections as Array<Record<string, unknown>>;
      rows[0]!.bounds = { x: 4, y: 4, w: 3, h: 3 };
    });

    const parsed = await parseGimpshopProject(projectFile(archive));
    expect(parsed.savedSelections).toEqual([]);
  });
});
