import { useEffect, useState } from 'react';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { LibraryThumbnailImage, useLibraryThumbnailVisibility } from '@/ui/projects/LibraryThumbnailImage';
import { catalogueLinkedFile, type createCatalogueWorker } from './catalogueAnalysis';
import { CATALOGUE_CHECK_COPY as COPY } from './catalogueCheckCopy';
import type { CatalogueLookResult } from './catalogueLookResults';

const IMAGE = 'h-full w-full object-contain';
const TILE = 'aspect-square min-w-0 overflow-hidden bg-white';
type Preview = { readonly thumbnail: string } | Blob | null;
export type CataloguePreviewCache = Map<string, Preview>;

export function CatalogueTile({ photo }: { readonly photo: LibraryDocumentRef }) {
  return <li className={TILE} title={photo.title}>
    <LibraryThumbnailImage alt={photo.title} className={IMAGE} fallback={null} value={photo.thumbnail} />
  </li>;
}

async function readPreview(result: CatalogueLookResult, photo: LibraryDocumentRef, after: boolean, worker: ReturnType<typeof createCatalogueWorker>, signal: AbortSignal): Promise<Preview> {
  const { keptOperation, fileRevision, jobId, ordinal, candidateId, digest } = result;
  if (keptOperation && after && photo.source.kind === 'snapshot') {
    const preview = await worker.run({ kind: 'snapshot-preview', tileId: photo.source.tileDocumentId }, signal);
    return preview instanceof Blob ? preview : null;
  }
  if (keptOperation) {
    const publication = await automationJobsDatabase.readMethodPublicationData(keptOperation).catch(() => null);
    if (publication?.priorRef.thumbnail) return { thumbnail: publication.priorRef.thumbnail };
  }
  const preview = await worker.run(async () => {
    const linked = fileRevision ? await catalogueLinkedFile(photo) : null;
    if (signal.aborted || (fileRevision && (!linked || fileRevision !== `file:${linked.lastModified}:${linked.size}`))) return null;
    // Read through the guarded Jobs database one preview at a time to bound full-size buffer residency.
    const record = await automationJobsDatabase.readMethodCandidate(jobId, ordinal);
    if (signal.aborted || !record || record.id !== candidateId || record.payloadDigest !== digest) return null;
    const originalDigest = record.candidate.source.originalByteDigest;
    if (linked && !originalDigest) return null;
    const { width, height, rgba } = keptOperation ? record.candidate.source : record.candidate.preview;
    return { kind: 'preview', pixels: { width, height, data: rgba },
      ...(linked && originalDigest ? { linked: { file: linked, originalDigest } } : {}) };
  }, signal);
  return preview instanceof Blob ? preview : null;
}

export function CatalogueResultTile({ photo, result, after, worker, cache }: {
  readonly photo: LibraryDocumentRef;
  readonly result: CatalogueLookResult;
  readonly after: boolean;
  readonly worker: ReturnType<typeof createCatalogueWorker>;
  readonly cache: CataloguePreviewCache;
}) {
  const { host, near } = useLibraryThumbnailVisibility<HTMLLIElement>();
  const needsPreview = Boolean(result.keptOperation) || after;
  const key = `${result.candidateId}:${result.digest}:${result.keptOperation ?? ''}:${after}`;
  const [preview, setPreview] = useState<{ key: string; url?: string; thumbnail?: string } | null>(null);
  useEffect(() => {
    if (!near || !needsPreview) return;
    const controller = new AbortController();
    let url: string | undefined;
    const cached = cache.get(key);
    void (cached !== undefined ? Promise.resolve(cached) : readPreview(result, photo, after, worker, controller.signal)).then(value => {
      if (controller.signal.aborted) return;
      if (value) {
        cache.delete(key);
        cache.set(key, value);
        if (cache.size > 120) cache.delete(cache.keys().next().value!);
      }
      if (value instanceof Blob) {
        url = URL.createObjectURL(value);
        setPreview({ key, url });
      } else setPreview({ key, thumbnail: value?.thumbnail });
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
      setPreview(null);
    };
  }, [after, cache, key, near, needsPreview, photo, result, worker]);
  return <li className={TILE} ref={host} title={photo.title}>
    {!needsPreview ? <LibraryThumbnailImage alt={photo.title} className={IMAGE} fallback={null} value={photo.thumbnail} />
      : preview?.key === key ? preview.url ? <img alt={photo.title} className={IMAGE} src={preview.url} />
        : preview.thumbnail ? <LibraryThumbnailImage alt={photo.title} className={IMAGE} fallback={null} value={preview.thumbnail} />
          : <span className="grid h-full place-items-center bg-panel px-2 text-center text-xs text-secondary">{COPY.noResultPreview}</span>
        : null}
  </li>;
}
