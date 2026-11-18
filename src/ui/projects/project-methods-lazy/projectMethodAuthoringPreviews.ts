import { PROJECT_METHOD_AUTHORING, type ProjectMethodAuthoringPreview } from '@/lib/automation/generalImage/methodAuthoringProtocol';
import type { LibraryProject } from '@/lib/library/types';
import { ProjectMethodStaleSampleError, type ProjectMethodSourceReader } from './projectMethodFlow';

export interface ProjectMethodPreview {
  readonly refId: string;
  readonly title: string;
  readonly byteDigest: string;
  readonly copy: ProjectMethodAuthoringPreview;
}

function asDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Preview is unavailable.'));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function prepareProjectMethodPreviews(project: LibraryProject, ids: readonly string[], readSource: ProjectMethodSourceReader, signal: AbortSignal): Promise<readonly ProjectMethodPreview[]> {
  const previews: ProjectMethodPreview[] = [];
  for (const refId of ids) {
    signal.throwIfAborted();
    const source = await readSource(project, refId);
    signal.throwIfAborted();
    if (!source.originalByteDigest) throw new Error('Sample identity is unavailable.');
    const scale = Math.min(1, PROJECT_METHOD_AUTHORING.previewEdge / Math.max(source.width, source.height));
    const width = Math.max(1, Math.round(source.width * scale));
    const height = Math.max(1, Math.round(source.height * scale));
    const sourcePixels = new ImageData(new Uint8ClampedArray(source.rgba), source.width, source.height);
    const bitmap = await createImageBitmap(sourcePixels, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' });
    try {
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext('2d', { alpha: false });
      if (!context) throw new Error('Preview is unavailable.');
      // The white backing is only for the disclosed JPEG copy. Proof reads the original on this device.
      context.fillStyle = '#fff';
      context.fillRect(0, 0, width, height);
      context.drawImage(bitmap, 0, 0);
      const dataUrl = await asDataUrl(await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 }));
      if (dataUrl.length > PROJECT_METHOD_AUTHORING.previewBytes || !dataUrl.startsWith('data:image/jpeg;base64,')) throw new Error('Preview is too large or unavailable.');
      previews.push({ refId, title: project.documents.find(ref => ref.id === refId)?.title ?? '', byteDigest: source.originalByteDigest,
        copy: { id: `sample-${previews.length + 1}`, role: 'sample', width, height, dataUrl } });
    } finally { bitmap.close(); }
  }
  return previews;
}

/** A file changed after disclosure needs a new preview and a new authoring choice. */
export function readConfirmedProjectMethodSource(previews: readonly ProjectMethodPreview[], readSource: ProjectMethodSourceReader): ProjectMethodSourceReader {
  return async (project, refId) => {
    const source = await readSource(project, refId);
    if (previews.find(preview => preview.refId === refId)?.byteDigest !== source.originalByteDigest) throw new ProjectMethodStaleSampleError();
    return source;
  };
}
