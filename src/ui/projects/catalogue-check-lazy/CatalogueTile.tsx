import { useEffect, useState } from 'react';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { dimensionText } from '@/lib/shell/copyFormat';
import { LibraryThumbnailImage, useLibraryThumbnailVisibility } from '@/ui/projects/LibraryThumbnailImage';
import { catalogueLinkedFile, type createCatalogueWorker } from './catalogueAnalysis';
import { CATALOGUE_CHECK_COPY as COPY } from './catalogueCheckCopy';
import type { CatalogueLookResult } from './catalogueLookResults';

const IMAGE = 'h-full w-full object-contain';
const STAGE = 'aspect-square w-full overflow-hidden bg-app';
const TILE_STOREFRONT = 'flex min-w-0 flex-col overflow-hidden rounded-floating bg-control-fill shadow-[inset_0_0_0_1px_var(--hairline)]';
const TILE_COMPACT = 'flex w-[124px] shrink-0 flex-col overflow-hidden rounded bg-elevated shadow-[inset_0_0_0_1px_var(--hairline)]';
type Preview = { readonly thumbnail: string } | Blob | null;
export type CataloguePreviewCache = Map<string, Preview>;

function TileCaption({ photo, compact }: { readonly photo: LibraryDocumentRef; readonly compact: boolean }) {
  const hasSize = photo.width > 0 && photo.height > 0;
  return <div className={compact ? 'flex min-w-0 flex-col px-2 py-1.5' : 'flex min-w-0 flex-col gap-0.5 px-2.5 py-2'}>
    <span className="truncate text-[11px] font-medium leading-4 text-primary">{photo.title}</span>
    {hasSize ? <span className="truncate text-[11px] leading-4 tabular-nums text-muted">
      {dimensionText(photo.width, photo.height, compact ? '' : 'px')}
    </span> : null}
  </div>;
}

export function CatalogueTile({ photo, compact = false }: {
  readonly photo: LibraryDocumentRef;
  readonly compact?: boolean;
}) {
  return <li className={compact ? TILE_COMPACT : TILE_STOREFRONT} title={photo.title}>
    <div className={STAGE}>
      <LibraryThumbnailImage alt={photo.title} className={IMAGE} fallback={null} value={photo.thumbnail} />
    </div>
    <TileCaption compact={compact} photo={photo} />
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
  return <li className={TILE_STOREFRONT} ref={host} title={photo.title}>
    <div className={STAGE}>
      {!needsPreview ? <LibraryThumbnailImage alt={photo.title} className={IMAGE} fallback={null} value={photo.thumbnail} />
        : preview?.key === key ? preview.url ? <img alt={photo.title} className={IMAGE} src={preview.url} />
          : preview.thumbnail ? <LibraryThumbnailImage alt={photo.title} className={IMAGE} fallback={null} value={preview.thumbnail} />
            : <span className="grid h-full place-items-center bg-app px-2 text-center text-[11px] text-secondary">{COPY.noResultPreview}</span>
          : null}
    </div>
    <TileCaption compact={false} photo={photo} />
  </li>;
}
