import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { createRasterLayer } from '@/model/Layer';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { createDocument } from '@/model/Document';
import { createGimpshopArchive, parseGimpshopProject } from './gimpshop';

const projectFile = (archive: Uint8Array): File => ({
  arrayBuffer: async () => archive.buffer.slice(archive.byteOffset, archive.byteOffset + archive.byteLength),
  size: archive.byteLength,
}) as File;

// ADR draft j-askmarquee: a kept Ask look marks its own nodes whole, so a later marquee cannot clip them.
// The marker has to survive a save, or the look vanishes outside a selection after reopening the project.
describe('.gimpshop selection-independent effect nodes', () => {
  it('round-trips the node marker and writes the version that carries it', async () => {
    const layer = { ...createRasterLayer({ id: 'photo', name: 'Photo', width: 4, height: 4 }),
      effects: [{ id: 'warm', type: 'color-temperature', enabled: true, params: { temperature: 0.3, tint: 0 }, selection: 'ignore' },
        { id: 'own', type: 'exposure', enabled: true, params: { exposure: 0.1 } }] as AdjustmentNode[] };
    const pixels = { width: 4, height: 4, data: new Uint8Array(4 * 4 * 4).fill(200) };
    const archive = await createGimpshopArchive({ document: createDocument({ name: 'Kept look', width: 4, height: 4, layers: [layer] }),
      readLayerPixels: () => pixels, readMaskPixels: () => null, viewport: { zoom: 1, panX: 0, panY: 0 } });
    const manifest = JSON.parse(strFromU8(unzipSync(archive)['manifest.json']!)) as { version: number };
    expect(manifest.version).toBeGreaterThanOrEqual(6);
    const parsed = await parseGimpshopProject(projectFile(archive));
    expect(parsed.document.layers[0]!.adjustmentSelection).toBeUndefined();
    expect(parsed.document.layers[0]!.effects.map(effect => [effect.id, effect.selection])).toEqual([['warm', 'ignore'], ['own', undefined]]);
  });

  it('refuses a malformed node marker, on open and on save', async () => {
    const node = { id: 'warm', type: 'color-temperature', enabled: true, params: { temperature: 0.3, tint: 0 }, selection: 'ignore' } as AdjustmentNode;
    const save = (effect: AdjustmentNode) => {
      const pixels = { width: 4, height: 4, data: new Uint8Array(4 * 4 * 4).fill(200) };
      const layer = { ...createRasterLayer({ id: 'photo', name: 'Photo', width: 4, height: 4 }), effects: [effect] };
      return createGimpshopArchive({ document: createDocument({ name: 'Bad marker', width: 4, height: 4, layers: [layer] }),
        readLayerPixels: () => pixels, readMaskPixels: () => null, viewport: { zoom: 1, panX: 0, panY: 0 } });
    };
    const files = unzipSync(await save(node));
    await expect(parseGimpshopProject(projectFile(zipSync(files)))).resolves.toBeDefined();
    files['manifest.json'] = strToU8(strFromU8(files['manifest.json']!).replace('"selection": "ignore"', '"selection": "sometimes"'));
    await expect(parseGimpshopProject(projectFile(zipSync(files)))).rejects.toThrow();

    await expect(save({ ...node, selection: 'sometimes' as unknown as 'ignore' })).rejects.toThrow(/nothing was saved/);
  });
});
