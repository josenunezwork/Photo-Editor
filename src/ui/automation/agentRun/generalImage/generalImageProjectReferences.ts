import {
  boundGeneralImageReferenceAsset,
  boundGeneralImageReferencePixels,
  GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS,
} from '@/lib/automation/generalImage/approvedReferences';
import type { GeneralImageAsset } from '@/lib/automation/generalImage/types';

export interface GeneralImageProjectReferencePhoto {
  readonly id: string;
  readonly title: string;
  readonly width: number;
  readonly height: number;
  readonly thumbnailUrl: string | null;
}

const rememberedByProject = new Map<string, readonly GeneralImageAsset[]>();

/**
 * Local-only per-project reference photo attachment memory (ADR 0164).
 * Nothing is remembered across requests unless the person explicitly ticks "Use for this project".
 * Only the local bounded attachment is remembered; per-request image-service send consent is never remembered.
 */
export const generalImageProjectReferences = Object.freeze({
  get(projectId: string | null): readonly GeneralImageAsset[] {
    if (!projectId) return [];
    return rememberedByProject.get(projectId) ?? [];
  },
  has(projectId: string | null): boolean {
    if (!projectId) return false;
    return (rememberedByProject.get(projectId)?.length ?? 0) > 0;
  },
  set(projectId: string, assets: readonly GeneralImageAsset[]): void {
    const bounded = assets
      .filter(asset => asset.role === 'reference')
      .slice(0, GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS.maxCount)
      .map(boundGeneralImageReferenceAsset)
      .filter((asset): asset is GeneralImageAsset => asset !== null);
    if (bounded.length === 0) {
      rememberedByProject.delete(projectId);
      return;
    }
    rememberedByProject.set(projectId, Object.freeze(bounded.map(asset => Object.freeze({ ...asset }))));
  },
  clear(projectId: string | null): void {
    if (!projectId) return;
    rememberedByProject.delete(projectId);
  },
  clearAll(): void {
    rememberedByProject.clear();
  },
});

/** Lists photos already stored in a local Library project without fetching anything from the network. */
export async function listProjectReferencePhotos(projectId: string): Promise<readonly GeneralImageProjectReferencePhoto[]> {
  try {
    const libraryDb = await import('@/lib/library/libraryDb');
    const project = await libraryDb.loadProjectStrict(projectId);
    if (!project) return [];
    const snapshotRefs = project.documents.filter(doc => doc.source.kind === 'snapshot').slice(0, 60);
    const resolved = await libraryDb.refsWithLibraryThumbnailDataUrls(snapshotRefs);
    return Object.freeze(resolved.map(doc => Object.freeze({
      id: doc.id,
      title: doc.title,
      width: doc.width,
      height: doc.height,
      thumbnailUrl: typeof doc.thumbnail === 'string' && doc.thumbnail.startsWith('data:image/') ? doc.thumbnail : null,
    })));
  } catch {
    return [];
  }
}

/** Loads one photo already stored in a local Library project as a bounded reference asset; never fetches. */
export async function loadProjectReferencePhotoAsset(
  projectId: string,
  refId: string,
): Promise<GeneralImageAsset | null> {
  try {
    const [libraryDb, projectDocuments] = await Promise.all([
      import('@/lib/library/libraryDb'),
      import('@/lib/library/projectDocuments'),
    ]);
    const project = await libraryDb.loadProjectStrict(projectId);
    const ref = project?.documents.find(doc => doc.id === refId);
    if (!ref || ref.source.kind !== 'snapshot') return null;
    const fitted = await projectDocuments.loadProjectDocumentFittedComposite(
      ref.source.tileDocumentId,
      GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS.maxEdge,
    );
    if (!fitted) return null;
    const pixels = boundGeneralImageReferencePixels(
      fitted.pixels.width,
      fitted.pixels.height,
      fitted.pixels.data,
    );
    if (!pixels) return null;
    return Object.freeze({
      ...pixels,
      id: `reference-${crypto.randomUUID()}`,
      name: ref.title,
      role: 'reference' as const,
    });
  } catch {
    return null;
  }
}
