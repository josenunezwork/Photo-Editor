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
import { AlertTriangle, ChevronRight, MoreHorizontal } from 'lucide-react';
import { isRecord } from '@/lib/guards';
import type { ProjectPhotoLookState } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { isProductFamilyOverride } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProductFamilyOverride } from '@/lib/library/types';
import { countNoun, shortenName } from '@/lib/shell/copyFormat';
import { useLibraryStore, type DocumentProductFamilyUpdate } from '@/state/libraryStore';
import { documentFlag, documentRating } from '@/ui/projects/browserModel';
import { flagBadge, ratingLabel } from '@/ui/projects/detailModel';
import { ProjectGridThumbnail } from '@/ui/projects/ProjectGridThumbnail';
import { ProjectPhotoContextMenu } from '@/ui/projects/ProjectPhotoContextMenu';
import { PROJECT_DOCUMENT_SELECTION_COPY } from '@/ui/projects/projectDetailCopy';
import { PROJECT_GRID_COPY } from '@/ui/projects/projectGridCopy';
import { PROJECT_OPEN_SESSION_COPY } from '@/ui/projects/projectOpenSessionCopy';
import { projectPhotoCardMetaLine, projectPhotoCardTooltip, projectPhotoProductLabel } from '@/ui/projects/projectPhotoCardMeta';
import { customFamilyForPair, groupProductFamilies, type ProductFamilyGroup } from './productFamilies';
import { PRODUCT_FAMILY_COPY as COPY } from './productFamilyCopy';
import type { ScannedProductShape } from './productFamilyShapes';
import { cachedProductShape, scanProjectFamilyShapes } from './projectFamilyScan';

const FAMILY_DRAG_MIME = 'application/x-gimpshop-family-photo';
const MENU_ITEM_CLASS =
  'focus-ring flex min-h-8 cursor-pointer select-none items-center rounded px-2 py-1.5 text-[12px] text-primary outline-none data-[highlighted]:bg-hover data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [@media(pointer:coarse)]:min-h-11';

const LOOK_STATE_PILL_CLASS: Record<Exclude<ProjectPhotoLookState, 'none'>, string> = {
  'needs-check': 'border-warn-border bg-warn-surface text-primary',
  ready: 'border-accent bg-accent-surface text-primary',
  kept: 'border-border bg-panel-raised text-secondary',
};

export interface ProjectProductFamiliesGridProps {
  readonly projectId: string;
  readonly photos: readonly LibraryDocumentRef[];
  readonly lookStates?: ReadonlyMap<string, ProjectPhotoLookState>;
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
  readonly onFamilyUndoChange?: (undo: (() => void) | null) => void;
  readonly onOrderChange?: (photos: readonly LibraryDocumentRef[] | null) => void;
  readonly onMakeFamilyConsistent: (photos: readonly LibraryDocumentRef[], opener?: HTMLButtonElement | null) => void;
}

function cloneProductFamilyOverride(value: unknown): LibraryProductFamilyOverride | null {
  if (!isProductFamilyOverride(value)) return null;
  return value.kind === 'loose'
    ? { kind: 'loose' }
    : { kind: 'family', id: value.id, label: value.label };
}

function isEditableShortcutTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(target.closest('input, textarea, select, [contenteditable="true"]'));
}

function isBlockingOverlayOpen(): boolean {
  return document.querySelector(
    '[role="dialog"]:not([data-project-doc-details]):not([data-state="closed"]):not([hidden]), '
    + '[role="alertdialog"]:not([data-state="closed"]):not([hidden]), '
    + '[role="menu"]:not([data-state="closed"]):not([hidden])',
  ) !== null;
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
  lookStates,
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
  onFamilyUndoChange,
  onOrderChange,
  onMakeFamilyConsistent,
}: ProjectProductFamiliesGridProps) {
  const setDocumentProductFamily = useLibraryStore(state => state.setDocumentProductFamily);
  const setDocumentsProductFamily = useLibraryStore(state => state.setDocumentsProductFamily);
  const hasProductsInPhotos = useMemo(() => photos.some(photo => Boolean(projectPhotoProductLabel(photo))), [photos]);
  const reserveProductSlot = showProductSlot ?? hasProductsInPhotos;

  const initialShapes = useMemo(() => {
    const map = new Map<string, ScannedProductShape>();
    for (const photo of photos) {
      const cached = cachedProductShape(photo.thumbnail);
      if (cached !== undefined) map.set(photo.id, cached);
    }
    return map;
  }, [photos]);

  const [shapes, setShapes] = useState<ReadonlyMap<string, ScannedProductShape>>(initialShapes);
  const [scanProgress, setScanProgress] = useState<{ done: number; total: number } | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<{ error: boolean; message: string } | null>(null);
  const [undoReceipt, setUndoReceipt] = useState<{
    readonly projectId: string;
    readonly updates: readonly DocumentProductFamilyUpdate[];
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const pendingFocusPhotoIdRef = useRef<string | null>(null);
  const renameTargetRef = useRef<LibraryDocumentRef | null>(null);
  const sectionRef = useRef<HTMLElement | null>(null);
  const rowRefs = useRef<Map<string, HTMLElement>>(new Map());
  const activeReceipt = undoReceipt?.projectId === projectId ? undoReceipt : null;

  useEffect(() => {
    setStatusNotice(null);
    setUndoReceipt(null);
  }, [projectId]);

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
    const merged = new Map<string, ScannedProductShape>(initialShapes);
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
  const photoIdCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const photo of photos) counts.set(photo.id, (counts.get(photo.id) ?? 0) + 1);
    return counts;
  }, [photos]);

  useLayoutEffect(() => {
    onOrderChange?.(orderedPhotos);
    return () => onOrderChange?.(null);
  }, [onOrderChange, orderedPhotos]);

  useLayoutEffect(() => {
    const focusId = pendingFocusPhotoIdRef.current;
    if (!focusId) return;
    pendingFocusPhotoIdRef.current = null;
    const active = document.activeElement;
    if (active && active !== document.body && active !== document.documentElement && active.isConnected) return;
    const target = [...(sectionRef.current?.querySelectorAll<HTMLButtonElement>('[data-project-photo-target]') ?? [])]
      .find(node => node.dataset.projectPhotoTarget === focusId);
    target?.focus({ preventScroll: true });
  }, [photos, projection]);

  const writeProductFamilyUpdates = (updates: readonly DocumentProductFamilyUpdate[]) =>
    updates.length === 1
      ? setDocumentProductFamily(projectId, updates[0]!.refId, updates[0]!.productFamily)
      : setDocumentsProductFamily(projectId, updates);

  const applyOverrides = async (updates: readonly DocumentProductFamilyUpdate[], restoreFocus = false) => {
    if (working || savingRef.current || updates.length === 0) return;
    const storedDocs = useLibraryStore.getState().projects.find(candidate => candidate.id === projectId)?.documents;
    const docLookup = new Map((storedDocs ?? photos).map(doc => [doc.id, doc]));
    const previousUpdates: DocumentProductFamilyUpdate[] = updates.map(entry => ({
      refId: entry.refId,
      productFamily: cloneProductFamilyOverride(
        (docLookup.get(entry.refId) ?? photos.find(candidate => candidate.id === entry.refId))?.productFamily,
      ),
    }));
    const hadFocusInside = restoreFocus || Boolean(document.activeElement && sectionRef.current?.contains(document.activeElement));
    savingRef.current = true;
    setSaving(true);
    try {
      const result = await writeProductFamilyUpdates(updates);
      if (result.status === 'changed') {
        if (hadFocusInside) pendingFocusPhotoIdRef.current = updates[updates.length - 1]!.refId;
        setUndoReceipt({ projectId, updates: previousUpdates });
        setStatusNotice({ error: false, message: COPY.savedCorrection });
      } else {
        setStatusNotice({ error: true, message: COPY.failedCorrection });
      }
    } catch {
      setStatusNotice({ error: true, message: COPY.failedCorrection });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const undoLastOverride = async () => {
    if (working || savingRef.current || !activeReceipt) return;
    const hadFocusInside = Boolean(document.activeElement && sectionRef.current?.contains(document.activeElement));
    savingRef.current = true;
    setSaving(true);
    try {
      const result = await writeProductFamilyUpdates(activeReceipt.updates);
      if (result.status === 'changed') {
        if (hadFocusInside && activeReceipt.updates[0]) {
          pendingFocusPhotoIdRef.current = activeReceipt.updates[0].refId;
        }
        setUndoReceipt(null);
        setStatusNotice({ error: false, message: COPY.undoneCorrection });
      } else {
        setStatusNotice({ error: true, message: COPY.failedCorrection });
      }
    } catch {
      setStatusNotice({ error: true, message: COPY.failedCorrection });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const undoLastOverrideRef = useRef(undoLastOverride);
  undoLastOverrideRef.current = undoLastOverride;

  useLayoutEffect(() => {
    if (!onFamilyUndoChange) return undefined;
    onFamilyUndoChange(activeReceipt ? () => void undoLastOverrideRef.current() : null);
    return () => onFamilyUndoChange(null);
  }, [activeReceipt, onFamilyUndoChange]);

  const triggerUndo = () => {
    if (working || savingRef.current) return;
    if (onFamilyUndoChange) {
      onUndo?.();
    } else if (activeReceipt) {
      void undoLastOverride();
    } else {
      onUndo?.();
    }
  };
  const triggerUndoRef = useRef(triggerUndo);
  triggerUndoRef.current = triggerUndo;

  useEffect(() => {
    const onWindowKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey) return;
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'z') return;
      if (isEditableShortcutTarget(event.target) || isBlockingOverlayOpen()) return;
      if (event.target instanceof Node && sectionRef.current?.contains(event.target)) return;
      event.preventDefault();
      triggerUndoRef.current();
    };
    window.addEventListener('keydown', onWindowKeyDown);
    return () => window.removeEventListener('keydown', onWindowKeyDown);
  }, []);

  const applyOverride = (refId: string, override: LibraryProductFamilyOverride | null, restoreFocus = false) =>
    applyOverrides([{ refId, productFamily: override }], restoreFocus);

  const pairLoosePhotos = async (draggedId: string, anchor: LibraryDocumentRef, restoreFocus = false) => {
    if (working || draggedId === anchor.id) return;
    const family = customFamilyForPair(anchor);
    const target: LibraryProductFamilyOverride = { kind: 'family', id: family.id, label: family.label };
    await applyOverrides([
      { refId: anchor.id, productFamily: target },
      { refId: draggedId, productFamily: target },
    ], restoreFocus);
  };

  const onTileKeyDown = (event: KeyboardEvent<HTMLButtonElement>, photo: LibraryDocumentRef) => {
    if (working || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) {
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
    const lookState: ProjectPhotoLookState = lookStates?.get(photo.id) ?? 'none';
    const cardMeta = projectPhotoCardMetaLine(photo, { hideVersion: lookState === 'kept' });
    const visibleTitle = shortenName(photo.title, 26);
    const productLabel = projectPhotoProductLabel(photo);
    const isPlaceholder = photo.source.kind === 'placeholder';
    const rating = documentRating(photo);
    const flag = documentFlag(photo);
    const flagLabel = flagBadge(photo);
    const hasOverride = isProductFamilyOverride(photo.productFamily);
    const otherFamilies = projection.families.filter(candidate => candidate.id !== owningFamily?.id);
    const looseCandidates = owningFamily === null
      ? projection.loose.filter(candidate => candidate.id !== photo.id).slice(0, 12)
      : [];
    const hasMoveTargets = otherFamilies.length > 0 || looseCandidates.length > 0 || owningFamily !== null;
    const hasGroupingItems = owningFamily !== null || hasMoveTargets || hasOverride;

    return (
      <ProjectPhotoContextMenu
        disabled={working}
        key={photo.id}
        onRename={() => onRenamePhoto(photo)}
      >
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
          {lookState !== 'none' ? (
            <span
              className={'pointer-events-none absolute bottom-1.5 right-1.5 rounded border px-1.5 py-0.5 text-[9px] font-medium ' + LOOK_STATE_PILL_CLASS[lookState]}
              data-project-look-state={lookState}
            >
              {PROJECT_GRID_COPY.lookStates[lookState]}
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
              <button
                className="focus-ring block w-full truncate rounded text-left text-[11px] font-medium leading-4 text-primary"
                data-project-doc-title={photo.id}
                onDoubleClick={() => { if (!working) onRenamePhoto(photo); }}
                onKeyDown={event => { if (event.key === 'F2' && !working) { event.preventDefault(); onRenamePhoto(photo); } }}
                title={projectPhotoCardTooltip(photo)}
                type="button"
              >
                {visibleTitle}
              </button>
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
            <button
              className="focus-ring min-w-0 flex-1 truncate rounded text-left text-[11px] font-medium text-primary"
              data-project-doc-title={photo.id}
              onDoubleClick={() => { if (!working) onRenamePhoto(photo); }}
              onKeyDown={event => { if (event.key === 'F2' && !working) { event.preventDefault(); onRenamePhoto(photo); } }}
              title={projectPhotoCardTooltip(photo)}
              type="button"
            >
              {visibleTitle}
            </button>
          )}
          {cardMeta ? <span className="numeric shrink-0 text-[10px] text-muted" data-project-doc-meta={photo.id}>{cardMeta}</span> : null}
          <DropdownMenu.Root modal={false}>
            <DropdownMenu.Trigger asChild>
              <button
                aria-label={PROJECT_GRID_COPY.details(photo.title)}
                className="focus-ring inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:opacity-40"
                data-product-family-menu={photo.id}
                disabled={working || saving}
                type="button"
              >
                <MoreHorizontal aria-hidden="true" className="h-3.5 w-3.5" />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                className="z-50 min-w-[200px] max-w-[280px] rounded border border-border bg-panel-raised p-1 text-[12px] text-primary shadow-xl"
                onCloseAutoFocus={event => {
                  if (renameTargetRef.current?.id !== photo.id) return;
                  renameTargetRef.current = null;
                  event.preventDefault();
                  onRenamePhoto(photo);
                }}
                sideOffset={4}
              >
                <DropdownMenu.Item
                  className={MENU_ITEM_CLASS}
                  disabled={isPlaceholder}
                  onSelect={() => { if (!isPlaceholder) onOpenPhoto(photo); }}
                >
                  {PROJECT_OPEN_SESSION_COPY.savedSource}
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  className={MENU_ITEM_CLASS}
                  onSelect={() => onQuickLookPhoto(photo)}
                >
                  {PROJECT_GRID_COPY.quickLook}
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  className={MENU_ITEM_CLASS}
                  onSelect={() => { renameTargetRef.current = photo; }}
                >
                  {PROJECT_GRID_COPY.renameOne}
                </DropdownMenu.Item>
                {hasGroupingItems ? (
                  <>
                    <DropdownMenu.Separator className="my-1 h-px bg-border" />
                    {owningFamily ? (
                      <DropdownMenu.Item
                        className={MENU_ITEM_CLASS}
                        data-product-family-pull-out={photo.id}
                        onSelect={() => void applyOverride(photo.id, { kind: 'loose' }, true)}
                      >
                        {COPY.notThisProduct}
                      </DropdownMenu.Item>
                    ) : null}
                    {hasMoveTargets ? (
                      <DropdownMenu.Sub>
                        <DropdownMenu.SubTrigger
                          className={MENU_ITEM_CLASS}
                          data-product-family-move={photo.id}
                        >
                          <span>{COPY.moveTo}</span>
                          <ChevronRight aria-hidden="true" className="ml-auto h-3.5 w-3.5 text-secondary" />
                        </DropdownMenu.SubTrigger>
                        <DropdownMenu.Portal>
                          <DropdownMenu.SubContent
                            className="z-50 max-h-64 min-w-[200px] max-w-[280px] overflow-y-auto rounded border border-border bg-panel-raised p-1 text-[12px] text-primary shadow-xl"
                            sideOffset={4}
                          >
                            {owningFamily ? (
                              <DropdownMenu.Item
                                className={MENU_ITEM_CLASS}
                                onSelect={() => void applyOverride(photo.id, { kind: 'loose' }, true)}
                              >
                                {COPY.moveToLoose}
                              </DropdownMenu.Item>
                            ) : null}
                            {otherFamilies.map(target => (
                              <DropdownMenu.Item
                                className={`${MENU_ITEM_CLASS} truncate`}
                                key={target.id}
                                onSelect={() => void applyOverride(photo.id, { kind: 'family', id: target.id, label: target.label }, true)}
                              >
                                {COPY.moveToFamily(target.label)}
                              </DropdownMenu.Item>
                            ))}
                            {looseCandidates.map(other => (
                              <DropdownMenu.Item
                                className={`${MENU_ITEM_CLASS} truncate`}
                                key={other.id}
                                onSelect={() => void pairLoosePhotos(photo.id, other, true)}
                              >
                                {COPY.newFamilyWith(other.title)}
                              </DropdownMenu.Item>
                            ))}
                          </DropdownMenu.SubContent>
                        </DropdownMenu.Portal>
                      </DropdownMenu.Sub>
                    ) : null}
                    {hasOverride ? (
                      <DropdownMenu.Item
                        className={MENU_ITEM_CLASS}
                        data-product-family-auto-item={photo.id}
                        onSelect={() => void applyOverride(photo.id, null, true)}
                      >
                        {COPY.groupAutomatically}
                      </DropdownMenu.Item>
                    ) : null}
                  </>
                ) : null}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </div>
      </ProjectPhotoContextMenu>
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
      onKeyDown={event => {
        if (working || saving || event.nativeEvent.isComposing || event.altKey || event.shiftKey) return;
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && !isEditableShortcutTarget(event.target)) {
          event.preventDefault();
          event.stopPropagation();
          triggerUndo();
        }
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
        <div
          className="flex flex-wrap items-center gap-2 rounded border border-border bg-panel px-2.5 py-1.5 text-[12px] text-secondary"
          data-product-family-notice="true"
        >
          <p role={statusNotice.error ? 'alert' : 'status'}>{statusNotice.message}</p>
          {!statusNotice.error && activeReceipt ? (
            <button
              className="focus-ring inline-flex h-7 items-center rounded border border-border bg-panel-raised px-2.5 text-[11px] font-medium text-primary hover:bg-hover disabled:opacity-50 [@media(pointer:coarse)]:min-h-11"
              data-product-family-undo="true"
              disabled={working || saving}
              onClick={() => void undoLastOverride()}
              type="button"
            >
              {COPY.undo}
            </button>
          ) : null}
        </div>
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
          const consistentPhotos = family.photos.filter(
            photo => photo.source.kind !== 'placeholder' && photoIdCounts.get(photo.id) === 1,
          );
          const canMakeConsistent = consistentPhotos.length >= 3;
          const overriddenMembers = family.custom
            ? family.photos.filter(photo => isProductFamilyOverride(photo.productFamily))
            : [];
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
                  {family.custom && overriddenMembers.length > 0 ? (
                    <button
                      aria-label={COPY.groupFamilyAutomaticallyLabel(family.label)}
                      className="focus-ring inline-flex h-7 items-center rounded border border-border bg-panel-raised px-2.5 text-[11px] font-medium text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-40 [@media(pointer:coarse)]:min-h-11"
                      data-product-family-group-auto={family.id}
                      disabled={working || saving}
                      onClick={() => void applyOverrides(overriddenMembers.map(member => ({ refId: member.id, productFamily: null })))}
                      type="button"
                    >
                      {COPY.groupAutomatically}
                    </button>
                  ) : null}
                  {canMakeConsistent ? (
                    finding ? (
                      <button
                        aria-disabled={working || methodsRefusal !== null || undefined}
                        aria-label={COPY.makeFamilyConsistentLabel(family.label)}
                        className="focus-ring inline-flex h-7 items-center rounded border border-action-border bg-action px-2.5 text-[11px] font-semibold text-white hover:bg-action-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-40 [@media(pointer:coarse)]:min-h-11"
                        data-product-family-make-consistent={family.id}
                        onClick={event => {
                          if (!working && methodsRefusal === null) onMakeFamilyConsistent(consistentPhotos, event.currentTarget);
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
                          if (!working && methodsRefusal === null) onMakeFamilyConsistent(consistentPhotos, event.currentTarget);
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
