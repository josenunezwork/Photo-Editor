import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { AlertTriangle, ArrowRightLeft, X } from 'lucide-react';
import { isRecord } from '@/lib/guards';
import type { LibraryDocumentRef, LibraryProductFamilyOverride } from '@/lib/library/types';
import { countNoun } from '@/lib/shell/copyFormat';
import { useLibraryStore } from '@/state/libraryStore';
import { documentFlag, documentRating } from '@/ui/projects/browserModel';
import { flagBadge, ratingLabel } from '@/ui/projects/detailModel';
import { ProjectGridThumbnail } from '@/ui/projects/ProjectGridThumbnail';
import { PROJECT_DOCUMENT_SELECTION_COPY } from '@/ui/projects/projectDetailCopy';
import { PROJECT_GRID_COPY } from '@/ui/projects/projectGridCopy';
import { projectPhotoCardMetaLine, projectPhotoCardTooltip, projectPhotoProductLabel } from '@/ui/projects/projectPhotoCardMeta';
import { customFamilyForPair, groupProductFamilies, type ProductFamilyGroup } from './productFamilies';
import { PRODUCT_FAMILY_COPY as COPY } from './productFamilyCopy';
import type { ProductShapeSignature } from './productFamilyShapes';
import { cachedProductShape, scanProjectFamilyShapes } from './projectFamilyScan';

const FAMILY_DRAG_MIME = 'application/x-gimpshop-family-photo';

export interface ProjectProductFamiliesGridProps {
  readonly projectId: string;
  readonly photos: readonly LibraryDocumentRef[];
  readonly selectedIds: ReadonlySet<string>;
  readonly selectionMode: boolean;
  readonly showProductSlot?: boolean;
  readonly tileSize: { readonly width: number; readonly height: number };
  readonly square: boolean;
  readonly working: boolean;
  readonly methodsRefusal: string | null;
  readonly onActivatePhoto: (
    photo: LibraryDocumentRef,
    event: MouseEvent<HTMLButtonElement>,
    orderedPhotos: readonly LibraryDocumentRef[],
  ) => void;
  readonly onToggleCheckPhoto: (
    photo: LibraryDocumentRef,
    extendRange: boolean,
    orderedPhotos: readonly LibraryDocumentRef[],
  ) => void;
  readonly onOpenPhoto: (photo: LibraryDocumentRef) => void;
  readonly onQuickLookPhoto: (photo: LibraryDocumentRef) => void;
  readonly onRenamePhoto: (photo: LibraryDocumentRef) => void;
  readonly onRatePhoto?: (photo: LibraryDocumentRef, rating: number) => void;
  readonly onFlagPhoto?: (photo: LibraryDocumentRef, flag: 'pick' | 'reject') => void;
  readonly onUndo?: () => void;
  readonly onOrderChange?: (photos: readonly LibraryDocumentRef[] | null) => void;
  readonly onMakeFamilyConsistent: (photos: readonly LibraryDocumentRef[], opener?: HTMLButtonElement | null) => void;
}

function isFamilyDrag(event: DragEvent): boolean {
  return Array.from(event.dataTransfer.types).includes(FAMILY_DRAG_MIME);
}

function readDraggedPhotoId(event: DragEvent, expectedProjectId: string): string | null {
  try {
    const raw = event.dataTransfer.getData(FAMILY_DRAG_MIME);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;
    if (parsed.projectId !== expectedProjectId || typeof parsed.refId !== 'string' || !parsed.refId) return null;
    return parsed.refId;
  } catch {
    return null;
  }
}

export function ProjectProductFamiliesGrid({
  projectId,
  photos,
  selectedIds,
  selectionMode,
  showProductSlot,
  tileSize,
  square,
  working,
  methodsRefusal,
  onActivatePhoto,
  onToggleCheckPhoto,
  onOpenPhoto,
  onQuickLookPhoto,
  onRenamePhoto,
  onRatePhoto,
  onFlagPhoto,
  onUndo,
  onOrderChange,
  onMakeFamilyConsistent,
}: ProjectProductFamiliesGridProps) {
  const setDocumentProductFamily = useLibraryStore(state => state.setDocumentProductFamily);
  const hasProductsInPhotos = useMemo(() => photos.some(photo => Boolean(projectPhotoProductLabel(photo))), [photos]);
  const reserveProductSlot = showProductSlot ?? hasProductsInPhotos;

  const initialShapes = useMemo(() => {
    const map = new Map<string, ProductShapeSignature | null>();
    for (const photo of photos) {
      const cached = cachedProductShape(photo.thumbnail);
      if (cached !== undefined) map.set(photo.id, cached);
    }
    return map;
  }, [photos]);

  const [shapes, setShapes] = useState<ReadonlyMap<string, ProductShapeSignature | null>>(initialShapes);
  const [scanProgress, setScanProgress] = useState<{ done: number; total: number } | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<{ error: boolean; message: string } | null>(null);
  const sectionRef = useRef<HTMLElement | null>(null);
  const rowRefs = useRef<Map<string, HTMLElement>>(new Map());

  useEffect(() => {
    setShapes(initialShapes);
    const needsScan = photos.some(photo => photo.thumbnail && cachedProductShape(photo.thumbnail) === undefined);
    if (!needsScan) {
      setScanProgress(null);
      return undefined;
    }
    const controller = new AbortController();
    void scanProjectFamilyShapes(photos, controller.signal, (partial, done, total) => {
      if (controller.signal.aborted) return;
      setShapes(partial);
      setScanProgress(done < total ? { done, total } : null);
    }).then(
      finalMap => {
        if (!controller.signal.aborted) {
          setShapes(finalMap);
          setScanProgress(null);
        }
      },
      () => {
        if (!controller.signal.aborted) setScanProgress(null);
      },
    );
    return () => controller.abort();
  }, [photos, initialShapes]);

  const activeShapes = useMemo(() => {
    if (shapes === initialShapes) return initialShapes;
    const merged = new Map<string, ProductShapeSignature | null>(initialShapes);
    for (const photo of photos) {
      if (!merged.has(photo.id) && shapes.has(photo.id)) {
        merged.set(photo.id, shapes.get(photo.id) ?? null);
      }
    }
    return merged;
  }, [initialShapes, photos, shapes]);

  const projection = useMemo(() => groupProductFamilies(photos, activeShapes), [photos, activeShapes]);
  const familyPhotoCount = useMemo(
    () => projection.families.reduce((sum, family) => sum + family.photos.length, 0),
    [projection.families],
  );
  const orderedPhotos = useMemo(
    () => [...projection.families.flatMap(family => family.photos), ...projection.loose],
    [projection.families, projection.loose],
  );

  useLayoutEffect(() => {
    onOrderChange?.(orderedPhotos);
    return () => onOrderChange?.(null);
  }, [onOrderChange, orderedPhotos]);

  const applyOverride = async (refId: string, override: LibraryProductFamilyOverride | null) => {
    if (working) return;
    try {
      const result = await setDocumentProductFamily(projectId, refId, override);
      if (result.status === 'changed' || result.status === 'no-op') {
        setStatusNotice({ error: false, message: COPY.savedCorrection });
      } else {
        setStatusNotice({ error: true, message: COPY.failedCorrection });
      }
    } catch {
      setStatusNotice({ error: true, message: COPY.failedCorrection });
    }
  };

  const pairLoosePhotos = async (draggedId: string, anchor: LibraryDocumentRef) => {
    if (working || draggedId === anchor.id) return;
    const family = customFamilyForPair(anchor);
    try {
      await setDocumentProductFamily(projectId, anchor.id, { kind: 'family', id: family.id, label: family.label });
      const second = await setDocumentProductFamily(projectId, draggedId, { kind: 'family', id: family.id, label: family.label });
      setStatusNotice(second.status === 'missing'
        ? { error: true, message: COPY.failedCorrection }
        : { error: false, message: COPY.savedCorrection });
    } catch {
      setStatusNotice({ error: true, message: COPY.failedCorrection });
    }
  };

  const onTileKeyDown = (event: KeyboardEvent<HTMLButtonElement>, photo: LibraryDocumentRef) => {
    if (working || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) {
      if (!working && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && !event.shiftKey && onUndo) {
        event.preventDefault();
        event.stopPropagation();
        onUndo();
      }
      return;
    }
    const key = event.key;
    if (key === 'ArrowLeft' || key === 'ArrowUp' || key === 'ArrowRight' || key === 'ArrowDown') {
      const index = orderedPhotos.findIndex(candidate => candidate.id === photo.id);
      if (index < 0) return;
      const delta = key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1;
      const next = orderedPhotos[index + delta];
      if (!next) return;
      event.preventDefault();
      event.stopPropagation();
      const target = [...(sectionRef.current?.querySelectorAll<HTMLButtonElement>('[data-project-photo-target]') ?? [])]
        .find(node => node.dataset.projectPhotoTarget === next.id);
      target?.focus();
      target?.scrollIntoView({ block: 'nearest' });
      if (event.shiftKey) onToggleCheckPhoto(next, true, orderedPhotos);
      return;
    }
    if (key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      onQuickLookPhoto(photo);
    } else if (key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      if (photo.source.kind !== 'placeholder') onOpenPhoto(photo);
    } else if (key === 'F2') {
      event.preventDefault();
      event.stopPropagation();
      onRenamePhoto(photo);
    } else if (/^[1-5]$/u.test(key) && onRatePhoto) {
      event.preventDefault();
      event.stopPropagation();
      onRatePhoto(photo, Number(key));
    } else if ((key === 'p' || key === 'P' || key === 'x' || key === 'X') && onFlagPhoto) {
      event.preventDefault();
      event.stopPropagation();
      onFlagPhoto(photo, key.toLowerCase() === 'p' ? 'pick' : 'reject');
    }
  };

  const renderVariantTile = (photo: LibraryDocumentRef, owningFamily: ProductFamilyGroup | null) => {
    const selected = selectedIds.has(photo.id);
    const cardMeta = projectPhotoCardMetaLine(photo);
    const productLabel = projectPhotoProductLabel(photo);
    const isPlaceholder = photo.source.kind === 'placeholder';
    const rating = documentRating(photo);
    const flag = documentFlag(photo);
    const flagLabel = flagBadge(photo);
    const otherFamilies = projection.families.filter(candidate => candidate.id !== owningFamily?.id);
    const looseCandidates = owningFamily === null
      ? projection.loose.filter(candidate => candidate.id !== photo.id).slice(0, 12)
      : [];

    return (
      <div
        className={
          'group relative flex shrink-0 flex-col rounded border bg-panel transition-colors duration-150 ease-pro hover:bg-panel-raised '
          + (selected ? 'border-accent ring-2 ring-accent' : 'border-border')
        }
        data-product-family-tile={photo.id}
        data-project-doc-flag={flag ?? 'none'}
        data-project-doc-rating={(rating ?? 0).toString()}
        data-project-doc-tile={photo.id}
        draggable={!working}
        key={photo.id}
        onDragEnd={() => setDropTargetId(null)}
        onDragOver={owningFamily === null ? event => {
          if (!isFamilyDrag(event)) return;
          event.preventDefault();
          event.stopPropagation();
          setDropTargetId(`pair:${photo.id}`);
        } : undefined}
        onDragStart={event => {
          if (working) {
            event.preventDefault();
            return;
          }
          event.stopPropagation();
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData(FAMILY_DRAG_MIME, JSON.stringify({ projectId, refId: photo.id }));
        }}
        onDrop={owningFamily === null ? event => {
          if (!isFamilyDrag(event)) return;
          event.preventDefault();
          event.stopPropagation();
          setDropTargetId(null);
          const draggedId = readDraggedPhotoId(event, projectId);
          if (draggedId && draggedId !== photo.id) {
            void pairLoosePhotos(draggedId, photo);
          }
        } : undefined}
        style={{ width: tileSize.width }}
      >
        <div
          className={'relative w-full overflow-hidden rounded-t border-b border-border bg-inset ' + (square ? '' : 'p-1')}
          style={{ height: square ? undefined : tileSize.height, aspectRatio: square ? '1 / 1' : undefined }}
        >
          <button
            aria-disabled={working || undefined}
            aria-label={PROJECT_GRID_COPY.select(photo.title)}
            aria-pressed={selected}
            className={'focus-ring absolute h-full w-full ' + (square ? 'inset-0' : 'inset-0 p-1')}
            data-project-photo-target={photo.id}
            onClick={event => onActivatePhoto(photo, event, orderedPhotos)}
            onDoubleClick={() => { if (!working && !isPlaceholder) onOpenPhoto(photo); }}
            onKeyDown={event => onTileKeyDown(event, photo)}
            type="button"
          >
            <ProjectGridThumbnail photo={photo} preview={null} projectId={projectId} square={square} />
          </button>
          {selectionMode ? (
            <input
              aria-label={PROJECT_DOCUMENT_SELECTION_COPY.checkbox(photo.title)}
              checked={selected}
              className="focus-ring absolute left-1.5 top-1.5 z-10 h-4 w-4 accent-accent"
              disabled={working}
              onChange={event => onToggleCheckPhoto(photo, (event.nativeEvent as globalThis.MouseEvent).shiftKey, orderedPhotos)}
              type="checkbox"
            />
          ) : null}
          {flagLabel ? (
            <span
              className={
                'pointer-events-none absolute right-1.5 top-1.5 rounded border px-1.5 py-0.5 text-[9px] font-semibold text-primary '
                + (flag === 'pick'
                  ? 'border-accent bg-accent-surface'
                  : 'border-danger bg-danger-surface')
              }
              data-project-doc-flag-badge={flag ?? 'none'}
            >
              {flagLabel}
            </span>
          ) : null}
          {rating !== null ? (
            <span
              className="pointer-events-none numeric absolute bottom-1.5 left-1.5 rounded border border-warn-border bg-warn-surface px-1.5 py-0.5 text-[9px] font-semibold text-primary"
              data-project-doc-rating-badge={rating.toString()}
            >
              <span aria-hidden="true">{'★'.repeat(rating)}</span>
              <span className="sr-only">{ratingLabel(photo)}</span>
            </span>
          ) : null}
        </div>
        <div
          className={`flex min-w-0 items-center gap-1.5 px-2 ${reserveProductSlot ? 'h-10' : 'h-7'}`}
          data-project-doc-footer={photo.id}
        >
          {reserveProductSlot ? (
            <div className="min-w-0 flex-1">
              <span
                className="block truncate text-[11px] font-medium leading-4 text-primary"
                data-project-doc-title={photo.id}
                title={projectPhotoCardTooltip(photo)}
              >
                {photo.title}
              </span>
              {productLabel ? (
                <span
                  className="block truncate text-[10px] leading-3.5 text-secondary"
                  data-project-doc-sku={photo.id}
                  title={photo.product?.title ? `${productLabel} · ${photo.product.title}` : productLabel}
                >
                  {productLabel}
                </span>
              ) : null}
            </div>
          ) : (
            <span
              className="min-w-0 flex-1 truncate text-[11px] font-medium text-primary"
              data-project-doc-title={photo.id}
              title={projectPhotoCardTooltip(photo)}
            >
              {photo.title}
            </span>
          )}
          {cardMeta ? <span className="numeric shrink-0 text-[10px] text-muted" data-project-doc-meta={photo.id}>{cardMeta}</span> : null}
        </div>
        <div className="flex min-w-0 items-center justify-between gap-1 border-t border-border px-1.5 py-1">
          {owningFamily ? (
            <button
              aria-label={COPY.notThisProductLabel(photo.title)}
              className="focus-ring inline-flex min-h-6 min-w-0 items-center gap-1 truncate rounded border border-transparent px-1.5 text-[10px] font-medium text-secondary transition-colors duration-150 ease-pro hover:border-border hover:bg-hover hover:text-primary disabled:opacity-40"
              data-product-family-pull-out={photo.id}
              disabled={working}
              onClick={() => void applyOverride(photo.id, { kind: 'loose' })}
              type="button"
            >
              <X aria-hidden="true" className="h-3 w-3 shrink-0" />
              <span className="truncate">{COPY.notThisProduct}</span>
            </button>
          ) : <span />}
          {otherFamilies.length > 0 || looseCandidates.length > 0 || owningFamily !== null ? (
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <button
                  aria-label={COPY.movePhotoLabel(photo.title)}
                  className={
                    'focus-ring inline-flex min-h-6 shrink-0 items-center justify-center gap-1 rounded border border-transparent text-[10px] text-secondary transition-colors duration-150 ease-pro hover:border-border hover:bg-hover hover:text-primary disabled:opacity-40 '
                    + (owningFamily ? 'w-6' : 'px-1.5')
                  }
                  data-product-family-move={photo.id}
                  disabled={working}
                  title={owningFamily ? COPY.moveTo : undefined}
                  type="button"
                >
                  <ArrowRightLeft aria-hidden="true" className="h-3 w-3" />
                  {owningFamily ? null : <span>{COPY.moveTo}</span>}
                </button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content
                  align="end"
                  className="z-50 max-h-64 min-w-[200px] max-w-[280px] overflow-y-auto rounded border border-border bg-panel-raised p-1 text-[12px] text-primary shadow-xl"
                  sideOffset={4}
                >
                  {owningFamily ? (
                    <DropdownMenu.Item
                      className="focus-ring flex cursor-pointer select-none items-center rounded px-2 py-1.5 text-[12px] text-primary outline-none hover:bg-hover focus:bg-hover"
                      onSelect={() => void applyOverride(photo.id, { kind: 'loose' })}
                    >
                      {COPY.moveToLoose}
                    </DropdownMenu.Item>
                  ) : null}
                  {otherFamilies.map(target => (
                    <DropdownMenu.Item
                      className="focus-ring flex cursor-pointer select-none items-center truncate rounded px-2 py-1.5 text-[12px] text-primary outline-none hover:bg-hover focus:bg-hover"
                      key={target.id}
                      onSelect={() => void applyOverride(photo.id, { kind: 'family', id: target.id, label: target.label })}
                    >
                      {COPY.moveToFamily(target.label)}
                    </DropdownMenu.Item>
                  ))}
                  {looseCandidates.map(other => (
                    <DropdownMenu.Item
                      className="focus-ring flex cursor-pointer select-none items-center truncate rounded px-2 py-1.5 text-[12px] text-secondary outline-none hover:bg-hover hover:text-primary focus:bg-hover"
                      key={other.id}
                      onSelect={() => void pairLoosePhotos(photo.id, other)}
                    >
                      {COPY.newFamilyWith(other.title)}
                    </DropdownMenu.Item>
                  ))}
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          ) : null}
        </div>
      </div>
    );
  };

  return (
    <section
      aria-label={COPY.regionLabel}
      className="mt-2 space-y-3"
      data-project-families-grid="true"
      onDragOver={event => {
        if (!isFamilyDrag(event)) return;
        event.preventDefault();
        event.stopPropagation();
      }}
      onDrop={event => {
        if (!isFamilyDrag(event)) return;
        event.preventDefault();
        event.stopPropagation();
        setDropTargetId(null);
      }}
      ref={sectionRef}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-secondary">
        <p data-project-families-summary="true">
          {COPY.summary(projection.families.length, familyPhotoCount, projection.loose.length)}
        </p>
        {scanProgress ? (
          <p className="numeric text-[11px] text-secondary" data-project-families-scanning="true" role="status">
            {COPY.scanning(scanProgress.done, scanProgress.total)}
          </p>
        ) : null}
      </div>

      {statusNotice ? (
        <p
          className={statusNotice.error ? 'text-[12px] text-secondary' : 'sr-only'}
          role={statusNotice.error ? 'alert' : 'status'}
        >
          {statusNotice.message}
        </p>
      ) : null}

      {projection.flaggedFamilies.length > 0 ? (
        <section
          aria-labelledby="project-families-framing-finding"
          className="rounded border border-warn-border bg-warn-surface px-3 py-2.5"
          data-project-families-finding="same-product-framed-differently"
        >
          <div className="flex flex-wrap items-center gap-2">
            <AlertTriangle aria-hidden="true" className="h-4 w-4 shrink-0 text-warn" />
            <h3 className="text-[12px] font-semibold text-primary" id="project-families-framing-finding">
              {COPY.findingTitle}
            </h3>
            <span className="text-[11px] text-secondary">
              · {COPY.findingSummary(projection.flaggedFamilies.length)}
            </span>
          </div>
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {projection.flaggedFamilies.map(family => (
              <li
                data-project-families-finding-item={family.id}
                key={family.id}
              >
                <button
                  aria-label={COPY.jumpToFamilyLabel(family.label)}
                  className="focus-ring inline-flex items-center gap-1.5 rounded border border-border bg-panel px-2 py-1 text-[11px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-hover"
                  onClick={() => {
                    const row = rowRefs.current.get(family.id);
                    row?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
                    (row?.querySelector<HTMLButtonElement>('[data-product-family-make-consistent]')
                      ?? row?.querySelector<HTMLButtonElement>('[data-project-photo-target]'))?.focus({ preventScroll: true });
                  }}
                  type="button"
                >
                  <span>{family.label}</span>
                  <span className="numeric text-[10px] text-secondary">{family.photos.length.toString()}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <div className="space-y-3">
        {projection.families.map(family => {
          const isDropTarget = dropTargetId === family.id;
          const finding = family.framingFinding;
          const canMakeConsistent = family.photos.filter(photo => photo.source.kind !== 'placeholder').length >= 3;
          return (
            <section
              aria-label={family.label}
              className={
                'rounded border p-3 transition-colors duration-150 ease-pro '
                + (isDropTarget ? 'border-accent bg-accent-surface' : 'border-border bg-input')
              }
              data-product-family-framed-differently={finding ? 'true' : undefined}
              data-product-family-row={family.id}
              key={family.id}
              onDragLeave={event => {
                if (event.currentTarget === event.target && dropTargetId === family.id) {
                  setDropTargetId(null);
                }
              }}
              onDragOver={event => {
                if (!isFamilyDrag(event)) return;
                event.preventDefault();
                event.stopPropagation();
                event.dataTransfer.dropEffect = 'move';
                if (dropTargetId !== family.id) setDropTargetId(family.id);
              }}
              onDrop={event => {
                if (!isFamilyDrag(event)) return;
                event.preventDefault();
                event.stopPropagation();
                setDropTargetId(null);
                const draggedId = readDraggedPhotoId(event, projectId);
                if (!draggedId || family.photos.some(member => member.id === draggedId)) return;
                void applyOverride(draggedId, { kind: 'family', id: family.id, label: family.label });
              }}
              ref={node => {
                if (node) rowRefs.current.set(family.id, node);
                else rowRefs.current.delete(family.id);
              }}
            >
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
                  <h3 className="text-[13px] font-semibold text-primary">{family.label}</h3>
                  <span className="numeric text-[11px] text-secondary">{countNoun(family.photos.length, 'photo')}</span>
                  {finding ? (
                    <span
                      className="inline-flex items-center gap-1 rounded border border-warn-border bg-warn-surface px-2 py-0.5 text-[11px] font-medium text-primary"
                      data-product-family-finding={family.id}
                    >
                      <AlertTriangle aria-hidden="true" className="h-3 w-3 shrink-0 text-warn" />
                      {COPY.findingTitle} · {finding.summary}
                    </span>
                  ) : null}
                </div>
                <div className="flex items-center gap-2">
                  {isDropTarget ? (
                    <span className="text-[11px] text-primary">{COPY.dropOnFamilyHint}</span>
                  ) : null}
                  {canMakeConsistent ? (
                    finding ? (
                      <button
                        aria-disabled={working || methodsRefusal !== null || undefined}
                        aria-label={COPY.makeFamilyConsistentLabel(family.label)}
                        className="focus-ring inline-flex h-7 items-center rounded border border-action-border bg-action px-2.5 text-[11px] font-semibold text-white hover:bg-action-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-40 [@media(pointer:coarse)]:min-h-11"
                        data-product-family-make-consistent={family.id}
                        onClick={event => {
                          if (!working && methodsRefusal === null) onMakeFamilyConsistent(family.photos, event.currentTarget);
                        }}
                        type="button"
                      >
                        {COPY.makeConsistent}
                      </button>
                    ) : (
                      <button
                        aria-disabled={working || methodsRefusal !== null || undefined}
                        aria-label={COPY.makeFamilyConsistentLabel(family.label)}
                        className="focus-ring inline-flex h-7 items-center rounded border border-border bg-panel-raised px-2.5 text-[11px] font-medium text-primary hover:bg-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-40 [@media(pointer:coarse)]:min-h-11"
                        data-product-family-make-consistent={family.id}
                        onClick={event => {
                          if (!working && methodsRefusal === null) onMakeFamilyConsistent(family.photos, event.currentTarget);
                        }}
                        type="button"
                      >
                        {COPY.makeConsistent}
                      </button>
                    )
                  ) : null}
                </div>
              </div>
              <div className="flex flex-wrap items-start gap-2">
                {family.photos.map(photo => renderVariantTile(photo, family))}
              </div>
            </section>
          );
        })}

        {projection.loose.length > 0 || projection.families.length > 0 ? (
          <section
            aria-label={COPY.looseTitle}
            className={
              'rounded border p-3 transition-colors duration-150 ease-pro '
              + (dropTargetId === 'loose' ? 'border-accent bg-accent-surface' : 'border-border bg-input')
            }
            data-product-family-loose="true"
            onDragLeave={event => {
              if (event.currentTarget === event.target && dropTargetId === 'loose') {
                setDropTargetId(null);
              }
            }}
            onDragOver={event => {
              if (!isFamilyDrag(event)) return;
              event.preventDefault();
              event.stopPropagation();
              event.dataTransfer.dropEffect = 'move';
              if (dropTargetId !== 'loose') setDropTargetId('loose');
            }}
            onDrop={event => {
              if (!isFamilyDrag(event)) return;
              event.preventDefault();
              event.stopPropagation();
              setDropTargetId(null);
              const draggedId = readDraggedPhotoId(event, projectId);
              if (!draggedId) return;
              void applyOverride(draggedId, { kind: 'loose' });
            }}
          >
            <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-2">
              <div className="flex items-baseline gap-2">
                <h3 className="text-[13px] font-semibold text-primary">{COPY.looseTitle}</h3>
                <span className="numeric text-[11px] text-secondary">{countNoun(projection.loose.length, 'photo')}</span>
              </div>
              <p className="text-[11px] text-secondary">
                {dropTargetId === 'loose' ? COPY.dropOnLooseHint : COPY.looseHint}
              </p>
            </div>
            {projection.loose.length > 0 ? (
              <div className="flex flex-wrap items-start gap-2">
                {projection.loose.map(photo => renderVariantTile(photo, null))}
              </div>
            ) : null}
          </section>
        ) : null}
      </div>
    </section>
  );
}
