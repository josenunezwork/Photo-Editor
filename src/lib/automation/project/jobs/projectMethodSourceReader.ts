import { sha256Bytes } from '@/lib/automation/core/digest';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { probeImageMetadataDimensionsFast } from '@/lib/image/fastHeaderProbe';
import { PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID, loadProjectDocumentSnapshotResource, type ProjectSnapshotResourceCache } from '@/lib/library/projectDocuments';
import type { LibraryProject } from '@/lib/library/types';

export const PROJECT_METHOD_SNAPSHOT_DECODER = 'library-snapshot-composite-v1';
export const PROJECT_METHOD_FILE_DECODER = 'browser-srgb-file-v1';

export class ProjectMethodSourceError extends Error {
  /** Why a linked original could not be opened: gone from disk, or this tab no longer holds read access. */
  readonly unreadable?: 'missing' | 'no-access';

  constructor(readonly reason: 'source-unavailable' | 'unsupported-source-intake', message: string,
    options?: ErrorOptions & { readonly unreadable?: 'missing' | 'no-access' }) {
    super(message, options);
    if (options?.unreadable) this.unreadable = options.unreadable;
  }
}

export type ProjectMethodSourceInput =
  | { readonly kind: 'snapshot'; readonly id: string; readonly tileDocumentId: string; readonly revisionAtAdd?: number }
  | { readonly kind: 'handle'; readonly id: string; readonly file: File };

export type ProjectMethodReadPermission = (handle: FileSystemFileHandle) => Promise<boolean>;

/** Resolve a linked File in the permission-owning tab. A worker receives only that local File. */
export async function projectMethodSourceInput(project: Pick<LibraryProject, 'documents'>, documentRefId: string,
  ensureReadPermission?: ProjectMethodReadPermission, openedFile?: File): Promise<ProjectMethodSourceInput> {
  // Older rows can share a ref ID; reading the first match could bind a method to the wrong photo.
  const matches = project.documents.filter(row => row.id === documentRefId);
  if (matches.length !== 1) throw new ProjectMethodSourceError('source-unavailable', matches.length ? 'project-photo-ambiguous' : 'project-photo-missing');
  const ref = matches[0]!;
  if (ref.source.kind === 'snapshot') return { kind: 'snapshot', id: ref.id, tileDocumentId: ref.source.tileDocumentId, revisionAtAdd: ref.revisionAtAdd };
  if (ref.source.kind !== 'handle') throw new ProjectMethodSourceError('source-unavailable', 'project-photo-unavailable');
  const handle = ref.source.handle;
  if (ensureReadPermission && !await ensureReadPermission(handle)) throw new ProjectMethodSourceError('source-unavailable', 'project-photo-unavailable', { unreadable: 'no-access' });
  const file = openedFile ?? await handle.getFile().catch((error: unknown) => {
    if (error instanceof DOMException && ['NotFoundError', 'NotAllowedError', 'SecurityError'].includes(error.name)) {
      throw new ProjectMethodSourceError('source-unavailable', 'project-photo-unavailable',
        { cause: error, unreadable: error.name === 'NotFoundError' ? 'missing' : 'no-access' });
    }
    throw error;
  });
  return { kind: 'handle', id: ref.id, file };
}

export async function readProjectMethodPixels(input: ProjectMethodSourceInput, options: {
  readonly maxPixels?: number;
  readonly snapshotCache?: ProjectSnapshotResourceCache;
  readonly expectedFileDigest?: string;
} = {}): Promise<LocalMethodSource> {
  if (input.kind === 'snapshot') {
    const pixels = await loadProjectDocumentSnapshotResource(input.tileDocumentId, PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID, options.maxPixels, options.snapshotCache);
    if (!pixels || pixels.data.length !== pixels.width * pixels.height * 4) throw new ProjectMethodSourceError('source-unavailable', 'project-photo-unavailable');
    const rgba = pixels.data instanceof Uint8Array ? pixels.data : new Uint8Array(pixels.data);
    return { width: pixels.width, height: pixels.height, rgba, identity: input.id,
      revision: `snapshot:${input.tileDocumentId}:${input.revisionAtAdd ?? 0}`, decoder: PROJECT_METHOD_SNAPSHOT_DECODER,
      orientation: 1, profile: 'srgb', originalByteDigest: await sha256Bytes(rgba), originalByteLength: rgba.byteLength };
  }
  const { file } = input;
  if (options.maxPixels !== undefined) {
    // A linked file can change since import, so the stored dimensions cannot bound its decode.
    const size = await probeImageMetadataDimensionsFast(file);
    if (!size || size.width * size.height > options.maxPixels) {
      throw new ProjectMethodSourceError('unsupported-source-intake', 'project-photo-decode-limit');
    }
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const digest = await sha256Bytes(bytes);
  if (options.expectedFileDigest !== undefined && options.expectedFileDigest !== digest) {
    throw new ProjectMethodSourceError('source-unavailable', 'project-photo-changed');
  }
  const { decodeBlobToSrgbBitmap, ImageDecodeError } = await import('@/lib/image/open');
  const bitmap = await decodeBlobToSrgbBitmap(new Blob([bytes], { type: file.type }), bytes).catch((error: unknown) => {
    if (error instanceof ImageDecodeError) {
      throw new ProjectMethodSourceError('unsupported-source-intake', 'project-photo-decode-failed', { cause: error });
    }
    throw error;
  });
  let canvas: OffscreenCanvas | undefined;
  try {
    if (options.maxPixels !== undefined && bitmap.width * bitmap.height > options.maxPixels) {
      throw new ProjectMethodSourceError('unsupported-source-intake', 'project-photo-decode-limit');
    }
    // A decode readback, not compositing: the editor's own open path uploads this same sRGB surface.
    canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
    if (!context) throw new Error('project-photo-unavailable');
    context.drawImage(bitmap, 0, 0);
    const data = context.getImageData(0, 0, bitmap.width, bitmap.height, { colorSpace: 'srgb' }).data;
    const rgba = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    return { width: bitmap.width, height: bitmap.height, rgba, identity: input.id,
      revision: `file:${file.lastModified}:${file.size}`, decoder: PROJECT_METHOD_FILE_DECODER, orientation: 1, profile: 'srgb',
      originalByteDigest: digest, originalByteLength: bytes.byteLength };
  } finally {
    bitmap.close();
    // The ImageData owns its readback. Drop the canvas backing before the next photo.
    if (canvas) canvas.width = 0;
  }
}

/** Reads one project photo on this device through the same decode path as Apply workers. */
export async function readProjectMethodSource(project: Pick<LibraryProject, 'documents'>, documentRefId: string,
  options: { readonly ensureReadPermission?: ProjectMethodReadPermission; readonly maxPixels?: number; readonly file?: File } = {}): Promise<LocalMethodSource> {
  return readProjectMethodPixels(await projectMethodSourceInput(project, documentRefId, options.ensureReadPermission, options.file), options);
}
