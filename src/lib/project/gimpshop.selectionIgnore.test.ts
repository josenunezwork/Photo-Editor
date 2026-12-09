import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { createRasterLayer } from '@/model/Layer';
import { createDocument } from '@/model/Document';
import { createGimpshopArchive, parseGimpshopProject } from './gimpshop';

const projectFile = (archive: Uint8Array): File => ({
  arrayBuffer: async () => archive.buffer.slice(archive.byteOffset, archive.byteOffset + archive.byteLength),
  size: archive.byteLength,
}) as File;

// ADR draft j-askmarquee: a kept Ask look marks the photo layer's effects whole, so a later marquee cannot clip them.
// The marker has to survive a save, or the look vanishes outside a selection after reopening the project.
describe('.gimpshop selection-independent raster effects', () => {
  it('round-trips the marker on a raster layer and writes the version that carries it', async () => {
    const layer = { ...createRasterLayer({ id: 'photo', name: 'Photo', width: 4, height: 4 }), adjustmentSelection: 'ignore' as const,
      effects: [{ id: 'warm', type: 'color-temperature' as const, enabled: true, params: { temperature: 0.3, tint: 0 } }] };
    const pixels = { width: 4, height: 4, data: new Uint8Array(4 * 4 * 4).fill(200) };
    const archive = await createGimpshopArchive({ document: createDocument({ name: 'Kept look', width: 4, height: 4, layers: [layer] }),
      readLayerPixels: () => pixels, readMaskPixels: () => null, viewport: { zoom: 1, panX: 0, panY: 0 } });
    const manifest = JSON.parse(strFromU8(unzipSync(archive)['manifest.json']!)) as { version: number };
    expect(manifest.version).toBeGreaterThanOrEqual(6);
    const parsed = await parseGimpshopProject(projectFile(archive));
    expect(parsed.document.layers[0]).toMatchObject({ type: 'raster', adjustmentSelection: 'ignore' });
  });
});
