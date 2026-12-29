import { encodePixelsToBlob, type EncodeOptions } from '@/lib/export/exportFormats';
import { readFileAiMark } from '@/lib/export/fileAiMark';
import type { QuickExportPreset } from '@/lib/export/quickPresets';
import { aiMarkChoice } from '@/lib/layer/aiMark';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { projectEditExportFile } from '@/ui/projects/projectEditExport';
import { isLinkedSource, readLinkedFile } from '@/lib/library/linkedSource';
import { ASK_PROJECT_COPY as COPY } from './askProjectCopy';

export async function askProjectExportFile(projectId: string, ref: LibraryDocumentRef, choice: 'edited' | 'originals', preset: QuickExportPreset, actions: CanvasActions): Promise<File | null> {
  const source = await projectEditExportFile(projectId, ref, choice, actions, async original => {
    if (isLinkedSource(original.source)) {
      const read = await readLinkedFile(original.source, { mustBe: original, prompt: true });
      if (read.ok) return read.file;
      throw 'error' in read ? read.error : new Error(COPY.sourceChanged);
    }
    return (await import('@/lib/library/projectDocuments')).projectDocumentToFile(original);
  }, { untouched: true });
  if (!source) return null;
  let pixels, aiMade: EncodeOptions['aiMade'];
  const bytes = new Uint8Array(await source.arrayBuffer());
  if (aiMarkChoice.getState().on) aiMade = readFileAiMark(bytes);
  if (source.type === 'image/png') {
    const { canDecodePngWithoutColorConversion, decodePngPixels } = await import('@/lib/image/pngDecoder');
    if (canDecodePngWithoutColorConversion(bytes)) pixels = await decodePngPixels(bytes);
  }
  if (!pixels) {
    const { decodeBlobToSrgbBitmap } = await import('@/lib/image/open');
    const bitmap = await decodeBlobToSrgbBitmap(source);
    try { pixels = (await import('@/engine/readExportBitmapPixels')).readExportBitmapPixels(bitmap); }
    finally { bitmap.close(); }
  }
  const blob = await encodePixelsToBlob(pixels, {
    format: 'jpeg', quality: preset.quality, matte: [255, 255, 255], flattenAlpha: true, metadataPolicy: 'strip-all', aiMade,
    ...(preset.size.kind === 'square'
      ? { squareSize: preset.size.pixels }
      : preset.size.kind === 'long-edge' && Math.max(pixels.width, pixels.height) > preset.size.pixels
        ? { resize: { mode: 'long-edge', value: preset.size.pixels } }
        : {}),
  });
  return new File([blob], `${ref.title.replace(/\.[^.]+$/u, '')}.jpg`, { type: 'image/jpeg' });
}
