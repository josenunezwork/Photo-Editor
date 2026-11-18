import { sha256Bytes } from '@/lib/automation/core/digest';
import { resolveMethodSamSubject, type MethodSamPort } from '@/lib/automation/generalImage/methodLocalSam';
import { methodRequiresSubject } from '@/lib/automation/generalImage/methodLocalSubject';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID, loadProjectDocumentSnapshotResource } from '@/lib/library/projectDocuments';
import type { LibraryProject } from '@/lib/library/types';

export const PROJECT_METHOD_SNAPSHOT_DECODER = 'library-snapshot-composite-v1';
export const PROJECT_METHOD_FILE_DECODER = 'browser-srgb-file-v1';

export class ProjectMethodSourceError extends Error {
  constructor(readonly reason: 'source-unavailable' | 'unsupported-source-intake', message: string, options?: ErrorOptions) {
    super(message, options);
  }
}

/** Reads one project photo on this device. Nothing here prompts for access or leaves the device. */
export async function readProjectMethodSource(project: LibraryProject, documentRefId: string,
  options: { readonly ensureReadPermission?: (handle: FileSystemFileHandle) => Promise<boolean> } = {}): Promise<LocalMethodSource> {
  // Older rows can share a ref ID; reading the first match could bind a method to the wrong photo.
  const matches = project.documents.filter(row => row.id === documentRefId);
  if (matches.length > 1) throw new ProjectMethodSourceError('source-unavailable', 'project-photo-ambiguous');
  const ref = matches[0];
  if (!ref) throw new ProjectMethodSourceError('source-unavailable', 'project-photo-missing');
  if (ref.source.kind === 'snapshot') {
    const pixels = await loadProjectDocumentSnapshotResource(ref.source.tileDocumentId, PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID);
    if (!pixels || pixels.data.length !== pixels.width * pixels.height * 4) throw new ProjectMethodSourceError('source-unavailable', 'project-photo-unavailable');
    const rgba = pixels.data instanceof Uint8Array ? pixels.data : new Uint8Array(pixels.data);
    return { width: pixels.width, height: pixels.height, rgba, identity: ref.id,
      revision: `snapshot:${ref.source.tileDocumentId}:${ref.revisionAtAdd ?? 0}`, decoder: PROJECT_METHOD_SNAPSHOT_DECODER,
      orientation: 1, profile: 'srgb', originalByteDigest: await sha256Bytes(rgba), originalByteLength: rgba.byteLength };
  }
  if (ref.source.kind !== 'handle') throw new ProjectMethodSourceError('source-unavailable', 'project-photo-unavailable');
  const handle = ref.source.handle;
  if (options.ensureReadPermission && !await options.ensureReadPermission(handle)) throw new ProjectMethodSourceError('source-unavailable', 'project-photo-unavailable');
  const file = await handle.getFile().catch((error: unknown) => {
    if (error instanceof DOMException && ['NotFoundError', 'NotAllowedError', 'SecurityError'].includes(error.name)) {
      throw new ProjectMethodSourceError('source-unavailable', 'project-photo-unavailable', { cause: error });
    }
    throw error;
  });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const { decodeBlobToSrgbBitmap, ImageDecodeError } = await import('@/lib/image/open');
  const bitmap = await decodeBlobToSrgbBitmap(new Blob([bytes], { type: file.type })).catch((error: unknown) => {
    if (error instanceof ImageDecodeError) {
      throw new ProjectMethodSourceError('unsupported-source-intake', 'project-photo-decode-failed', { cause: error });
    }
    throw error;
  });
  try {
    // A decode readback, not compositing: the editor's own open path uploads this same sRGB surface.
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
    if (!context) throw new Error('project-photo-unavailable');
    context.drawImage(bitmap, 0, 0);
    const data = context.getImageData(0, 0, bitmap.width, bitmap.height, { colorSpace: 'srgb' }).data;
    const rgba = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    return { width: bitmap.width, height: bitmap.height, rgba, identity: ref.id,
      revision: `file:${file.lastModified}:${file.size}`, decoder: PROJECT_METHOD_FILE_DECODER, orientation: 1, profile: 'srgb',
      originalByteDigest: await sha256Bytes(bytes), originalByteLength: bytes.byteLength };
  } finally { bitmap.close(); }
}

export async function withProjectMethodSubject(definition: GeneralImageMethodDefinition, source: LocalMethodSource, segmenter?: MethodSamPort,
  signal?: AbortSignal): Promise<LocalMethodSource> {
  if (!segmenter || definition.schema !== 'general-image-method-v6' || !methodRequiresSubject(definition.artifact) || source.evidence) return source;
  const { evidence } = await resolveMethodSamSubject(definition.artifact, source, segmenter, { signal });
  return { ...source, evidence };
}
