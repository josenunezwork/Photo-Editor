import { sha256Bytes } from '@/lib/automation/core/digest';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import type { MethodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import { probeImageMetadataDimensionsFast } from '@/lib/image/fastHeaderProbe';
import { readLinkedFile } from '@/lib/library/linkedSource';
import { PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID, loadProjectDocumentSnapshotResource, type ProjectSnapshotResourceCache } from '@/lib/library/projectDocuments';
import type { LibraryDocumentFolderSource, LibraryDocumentSource, LibraryProject } from '@/lib/library/types';

export const PROJECT_METHOD_SNAPSHOT_DECODER = 'library-snapshot-composite-v1';
export const PROJECT_METHOD_FILE_DECODER = 'browser-srgb-file-v1';

export class ProjectMethodSourceError extends Error {
  /** Why a linked original could not be opened: gone from disk, or this tab no longer holds read access. */
  readonly unreadable?: 'missing' | 'no-access' | 'replaced';

  constructor(readonly reason: 'source-unavailable' | 'unsupported-source-intake', message: string,
    options?: ErrorOptions & { readonly unreadable?: 'missing' | 'no-access' | 'replaced' }) {
    super(message, options);
    if (options?.unreadable) this.unreadable = options.unreadable;
  }
}

export type ProjectMethodSourceInput =
  | { readonly kind: 'snapshot'; readonly id: string; readonly tileDocumentId: string; readonly revisionAtAdd?: number }
  /** `folder` names the desktop folder link the file was read through; a browser file handle never sets it. */
  | { readonly kind: 'handle'; readonly id: string; readonly file: File; readonly folder?: LibraryDocumentFolderSource };

export type ProjectMethodReadPermission = (handle: FileSystemFileHandle) => Promise<boolean>;

/** Resolve a linked File in the permission-owning tab. A worker receives only that local File. */
export async function projectMethodSourceInput(project: Pick<LibraryProject, 'documents'>, documentRefId: string,
  ensureReadPermission?: ProjectMethodReadPermission, openedFile?: File): Promise<ProjectMethodSourceInput> {
  // Older rows can share a ref ID; reading the first match could bind a method to the wrong photo.
  const matches = project.documents.filter(row => row.id === documentRefId);
  if (matches.length !== 1) throw new ProjectMethodSourceError('source-unavailable', matches.length ? 'project-photo-ambiguous' : 'project-photo-missing');
  const ref = matches[0]!;
  if (ref.source.kind === 'snapshot') return { kind: 'snapshot', id: ref.id, tileDocumentId: ref.source.tileDocumentId, revisionAtAdd: ref.revisionAtAdd };
  // Background readers inject a query-only check; none means the caller already holds access.
  const read = await readLinkedFile(ref.source, { mustBe: ref, prompt: false, permission: ensureReadPermission ?? null, opened: openedFile });
  if (!read.ok) {
    if (read.reason === 'denied') throw new ProjectMethodSourceError('source-unavailable', 'project-photo-unavailable', { unreadable: 'no-access' });
    if ('error' in read) throw new ProjectMethodSourceError('source-unavailable', 'project-photo-unavailable', { cause: read.error, unreadable: read.reason });
    throw new ProjectMethodSourceError('source-unavailable', 'project-photo-unavailable');
  }
  const { file } = read;
  return { kind: 'handle', id: ref.id, file, ...(ref.source.kind === 'folder' ? { folder: ref.source } : {}) };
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

/** The byte length a linked-file witness revision (`file:<lastModified>:<size>`) recorded, or null. */
export function linkedWitnessFileSize(revision: string): string | null {
  return /^file:-?\d+:(\d+)$/.exec(revision)?.[1] ?? null;
}

/** The desktop folder link of the one row with this ID, or null for any other source (or a missing or repeated ID). */
export function projectMethodFolderSource(project: Pick<LibraryProject, 'documents'> | null | undefined, documentRefId: string):
  Extract<LibraryDocumentSource, { kind: 'folder' }> | null {
  const matches = project?.documents.filter(row => row.id === documentRefId) ?? [];
  const source = matches.length === 1 ? matches[0]!.source : null;
  return source?.kind === 'folder' ? source : null;
}

let folderWitnessChecks = 0;
/** How many folder witness comparisons ran: a guard test proves the folder branch is reached, and only for folder photos. */
export function projectMethodFolderWitnessCheckCount(): number { return folderWitnessChecks; }

/**
 * A folder File's lastModified is the time it was read (the host returns bytes only), so a folder photo's witness
 * revision `file:<lastModified>:<size>` can never repeat. Every other witness field must: the same link (grant and
 * relative path), the byte length from the revision, the full sha256 of the file bytes, and the decoded pixels.
 * A witness without a recorded byte digest never passes, and one without a recorded size passes only unchanged.
 */
export function sameProjectMethodFolderWitness(expected: MethodSampleWitness, current: MethodSampleWitness | null,
  expectedLink: Extract<LibraryDocumentSource, { kind: 'folder' }>, currentLink: Extract<LibraryDocumentSource, { kind: 'folder' }> | null): boolean {
  folderWitnessChecks++;
  if (!current || !currentLink || currentLink.grantId !== expectedLink.grantId || currentLink.path !== expectedLink.path) return false;
  if (typeof expected.originalByteDigest !== 'string') return false;
  // An identical revision passes as on main; a file revision may differ only in its read-time lastModified.
  const size = linkedWitnessFileSize(expected.revision);
  const sameSize = size !== null && linkedWitnessFileSize(current.revision) === size;
  const keys = Object.keys(expected) as (keyof MethodSampleWitness)[];
  return keys.length === Object.keys(current).length
    && keys.every(key => current[key] === expected[key] || key === 'revision' && sameSize);
}
