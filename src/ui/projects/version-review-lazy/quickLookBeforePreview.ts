import { loadProjectDocumentFittedComposite, loadProjectDocumentSnapshotHeader } from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { loadOriginalVersionPreview } from './originalVersionPreview';
import {
  admittedVersionReviewBuffer, admittedVersionReviewDimensions, fittedVersionReviewSize, isOriginalVersionSource,
  VERSION_REVIEW_PREVIEW_EDGE,
} from './versionReviewModel';

type BeforeSources = Pick<LibraryDocumentRef, 'title' | 'originalHandle' | 'originalFolder' | 'versions'>;

type BeforePreview =
  | { status: 'ready'; image: ImageData }
  | { status: 'no-access' | 'unavailable' };

async function loadOldestStoredPreview(versions: NonNullable<BeforeSources['versions']>) {
  const oldest = versions.reduce((earliest, version) => version.savedAt < earliest.savedAt ? version : earliest);
  const header = await loadProjectDocumentSnapshotHeader(oldest.tileDocumentId);
  if (!header) return null;
  const { width, height } = header.document;
  if ((oldest.width !== undefined && oldest.width !== width)
    || (oldest.height !== undefined && oldest.height !== height)
    || (oldest.fidelity !== undefined && oldest.fidelity !== header.fidelity)
    || !admittedVersionReviewDimensions(width, height)) return null;

  const fitted = await loadProjectDocumentFittedComposite(oldest.tileDocumentId, VERSION_REVIEW_PREVIEW_EDGE);
  return fitted?.sourceWidth === width && fitted.sourceHeight === height ? fitted : null;
}

const UNAVAILABLE = { status: 'unavailable' } as const;
const NO_ACCESS = { status: 'no-access' } as const;

export async function loadQuickLookBeforePreview(photo: BeforeSources): Promise<BeforePreview> {
  const handle = photo.originalHandle;
  const original = isOriginalVersionSource(photo);
  try {
    // A linked original predates every saved entry. Keep that identity even when the file is unavailable.
    const fitted = original
      ? await loadOriginalVersionPreview({ tileDocumentId: '', title: photo.title,
        ...(handle ? { originalHandle: handle } : photo.originalFolder ? { originalFolder: photo.originalFolder } : {}) })
      : photo.versions?.length ? await loadOldestStoredPreview(photo.versions) : null;
    if (!fitted) {
      if (handle?.queryPermission && await handle.queryPermission({ mode: 'read' }) !== 'granted') return NO_ACCESS;
      return UNAVAILABLE;
    }
    const { pixels, sourceWidth, sourceHeight } = fitted;
    const { width, height } = fittedVersionReviewSize(sourceWidth, sourceHeight);
    if (pixels.width !== width || pixels.height !== height || pixels.data.byteLength !== width * height * 4
      || !admittedVersionReviewBuffer(pixels.data.buffer.byteLength, width, height)) return UNAVAILABLE;

    return { status: 'ready', image: new ImageData(new Uint8ClampedArray(pixels.data), width, height) };
  } catch (error) {
    return original && error instanceof DOMException && error.name === 'NotAllowedError' ? NO_ACCESS : UNAVAILABLE;
  }
}
