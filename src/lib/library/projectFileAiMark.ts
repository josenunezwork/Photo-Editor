import { readBlobAiMark } from '@/lib/export/blobAiMark';
import { aiMadeIn } from '@/lib/layer/aiMade';
import { ARCHIVE_LABEL, MANIFEST_PATH, MAX_PROJECT_MANIFEST_BYTES } from '@/lib/project/projectArchiveLayout';
import { hasProjectFileExtension } from '@/lib/project/projectFileKinds';
import { createDocument } from '@/model/Document';
import type { AiMade } from '@/model/Layer';

/** The flattened picture of an OpenRaster file (`MERGED_IMAGE_PATH` in openRaster.ts). */
const OPEN_RASTER_MERGED_IMAGE_PATH = 'mergedimage.png';

/** Reads the AI mark from any openable project file, including ZIP-based `.ora` files and our own without decompressing layer pixels. */
export async function readProjectFileAiMark(file: File): Promise<AiMade | undefined> {
  const flat = await readBlobAiMark(file);
  if (flat) return flat;
  const sig = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (sig[0] !== 0x50 || sig[1] !== 0x4b || sig[2] !== 0x03 || sig[3] !== 0x04) return undefined;
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.ora')) {
    try {
      const [{ openOversizedArchive }, { OPEN_RASTER_ARCHIVE_LABEL, OPEN_RASTER_MIMETYPE_PATH, OPEN_RASTER_STACK_PATH, readOpenRasterStructure }] = await Promise.all([
        import('@/lib/project/oversizedArchive'),
        import('@/lib/project/openRaster'),
      ]);
      const archive = await openOversizedArchive(file, OPEN_RASTER_ARCHIVE_LABEL);
      const mimetype = await archive.read(OPEN_RASTER_MIMETYPE_PATH, 64);
      const stack = await archive.read(OPEN_RASTER_STACK_PATH, 16 * 1024 * 1024);
      if (!mimetype || !stack) return undefined;
      const files = Object.create(null) as Record<string, Uint8Array>;
      files[OPEN_RASTER_MIMETYPE_PATH] = mimetype;
      files[OPEN_RASTER_STACK_PATH] = stack;
      for (const name of archive.entries.keys()) {
        if (name === OPEN_RASTER_MIMETYPE_PATH || name === OPEN_RASTER_STACK_PATH) continue;
        if (name === OPEN_RASTER_MERGED_IMAGE_PATH || name.toLowerCase().endsWith('.png')) {
          files[name] = await archive.readHead(name, name === 'Thumbnails/thumbnail.png' ? 64 : 65_536);
        }
      }
      const head = new Uint8Array(await file.slice(0, 30 + 2 * 0xffff).arrayBuffer());
      return aiMadeIn(readOpenRasterStructure(head, files).document);
    } catch {
      return undefined;
    }
  }
  if (hasProjectFileExtension(lower)) {
    try {
      const [{ openOversizedArchive }, { readGimpshopManifest }] = await Promise.all([
        import('@/lib/project/oversizedArchive'),
        import('@/lib/project/gimpshop'),
      ]);
      const archive = await openOversizedArchive(file, ARCHIVE_LABEL);
      const manifest = readGimpshopManifest(await archive.read(MANIFEST_PATH, MAX_PROJECT_MANIFEST_BYTES));
      return aiMadeIn(createDocument({
        name: manifest.document.name,
        width: manifest.document.width,
        height: manifest.document.height,
        layers: manifest.layers,
      }));
    } catch {
      return undefined;
    }
  }
  return undefined;
}
