import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type CSSProperties,
} from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { AlertTriangle, ChevronRight, MoreHorizontal } from 'lucide-react';
import { isRecord } from '@/lib/guards';
import type { ProjectPhotoLookState } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { isProductFamilyOverride } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProductFamilyOverride } from '@/lib/library/types';
import { countNoun } from '@/lib/shell/copyFormat';
import { useLibraryStore, type DocumentProductFamilyUpdate } from '@/state/libraryStore';
import { documentFlag, documentRating } from '@/ui/projects/browserModel';
import { flagBadge, ratingLabel } from '@/ui/projects/detailModel';
import { ProjectGridTileFooter } from '@/ui/projects/ProjectGridTile';
import { ProjectGridThumbnail } from '@/ui/projects/ProjectGridThumbnail';
import { ProjectPhotoContextMenu } from '@/ui/projects/ProjectPhotoContextMenu';
import { PROJECT_DOCUMENT_SELECTION_COPY } from '@/ui/projects/projectDetailCopy';
import { PROJECT_GRID_COPY } from '@/ui/projects/projectGridCopy';
import { PROJECT_OPEN_SESSION_COPY } from '@/ui/projects/projectOpenSessionCopy';
import { PROJECT_BUSY_REFUSAL, refusedProjectControlName } from '@/ui/projects/refusedProjectControlCopy';
import { Checkbox, Tooltip } from '@/ui/primitives';
import { projectPhotoProductLabel } from '@/ui/projects/projectPhotoCardMeta';
import { customFamilyForPair, groupProductFamilies, type ProductFamilyGroup } from './productFamilies';
import { PRODUCT_FAMILY_COPY as COPY } from './productFamilyCopy';
import type { ScannedProductShape } from './productFamilyShapes';
import { cachedProductShape, scanProjectFamilyShapes } from './projectFamilyScan';

import { buildProductFamilyLayout, selectProductFamilyRows, productFamilyRevealOffset, type ProductFamilyViewport } from './productFamilyWindow';

type ProductFamilyReveal = (photoId: string, block?: ScrollLogicalPosition) => void;

const FAMILY_DRAG_MIME = 'application/x-gimpshop-family-photo';
const MENU_ITEM_CLASS =
  'focus-ring flex min-h-8 cursor-pointer select-none items-center rounded px-2 py-1.5 text-[12px] text-primary outline-none data-[highlighted]:bg-hover data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [@media(pointer:coarse)]:min-h-11';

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
  readonly onOpenPhoto: (photo: LibraryDocumentRef, opener: HTMLButtonElement) => void;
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
  const hit = useLibraryStore(state => state.hubSearchHitRefId);
  const consumedHit = useRef<string | null>(null);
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
  const [dropPinPhotoId, setDropPinPhotoId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<{ error: boolean; message: string } | null>(null);
  const [undoReceipt, setUndoReceipt] = useState<{
    readonly projectId: string;
    readonly updates: readonly DocumentProductFamilyUpdate[];
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [focusedPhotoId, setFocusedPhotoId] = useState<string | null>(null);
  const [menuPhotoId, setMenuPhotoId] = useState<string | null>(null);
  const [contextPhotoId, setContextPhotoId] = useState<string | null>(null);
  const [dragPhotoId, setDragPhotoId] = useState<string | null>(null);
  const [revealPhotoId, setRevealPhotoId] = useState<string | null>(null);
  const dragActiveRef = useRef(false);
  const pendingShapesRef = useRef<ReadonlyMap<string, ScannedProductShape> | null>(null);
  const dragListenersRef = useRef<(() => void) | null>(null);
  const flushDrag = useCallback(() => {
    dragActiveRef.current = false;
    dragListenersRef.current?.();
    dragListenersRef.current = null;
    if (pendingShapesRef.current) setShapes(pendingShapesRef.current);
    pendingShapesRef.current = null;
    setDragPhotoId(null);
    setDropTargetId(null);
  }, []);
  const startDrag = useCallback(() => {
    dragListenersRef.current?.();
    dragActiveRef.current = true;
    // Window capture also sees drops outside the grid; defer until the destination handles the drop.
    const finish = () => queueMicrotask(() => {
      if (dragListenersRef.current === removeListeners) flushDrag();
    });
    const moved = (event: globalThis.MouseEvent) => { if (event.buttons === 0) flushDrag(); };
    const removeListeners = () => {
      window.removeEventListener('dragend', finish, true);
      window.removeEventListener('drop', finish, true);
      window.removeEventListener('pointermove', moved, true);
      window.removeEventListener('mousemove', moved, true);
    };
    dragListenersRef.current = removeListeners;
    window.addEventListener('dragend', finish, true);
    window.addEventListener('drop', finish, true);
    window.addEventListener('pointermove', moved, true);
    window.addEventListener('mousemove', moved, true);
  }, [flushDrag]);
  useEffect(() => () => {
    pendingShapesRef.current = null;
    dragActiveRef.current = false;
    dragListenersRef.current?.();
    dragListenersRef.current = null;
  }, [projectId]);
  const contextOwner = useRef<{ node: HTMLElement; x: number; y: number } | null>(null);
  const focusedNode = useRef<HTMLElement | null>(null);
  const savingRef = useRef(false);
  const pendingFocusPhotoIdRef = useRef<string | null>(null);
  const menuAction = useRef<{ photoId: string; kind: 'open' | 'rename' } | null>(null);
  const sectionRef = useRef<HTMLElement | null>(null);
  const rowRefs = useRef<Map<string, HTMLElement>>(new Map());
  const activeReceipt = undoReceipt?.projectId === projectId ? undoReceipt : null;

  useEffect(() => {
    setStatusNotice(null);
    setUndoReceipt(null);
    setFocusedPhotoId(null);
    setMenuPhotoId(null);
    setContextPhotoId(null);
    setDragPhotoId(null);
    setDropTargetId(null);
    setRevealPhotoId(null);
  }, [projectId]);

  useEffect(() => {
    pendingShapesRef.current = null;
    setShapes(initialShapes);
    const needsScan = photos.some(photo => photo.thumbnail && cachedProductShape(photo.thumbnail) === undefined);
    if (!needsScan) {
      setScanProgress(null);
      return undefined;
    }
    const controller = new AbortController();
    void scanProjectFamilyShapes(photos, controller.signal, (partial, done, total) => {
      if (controller.signal.aborted) return;
      if (dragActiveRef.current) pendingShapesRef.current = partial;
      else setShapes(partial);
      setScanProgress(done < total ? { done, total } : null);
    }).then(
      finalMap => {
        if (!controller.signal.aborted) {
          if (dragActiveRef.current) pendingShapesRef.current = finalMap;
          else setShapes(finalMap);
          setScanProgress(null);
        }
      },
      () => {
        if (!controller.signal.aborted) setScanProgress(null);
      },
    );
    return () => {
      controller.abort();
      pendingShapesRef.current = null;
    };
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
  const tabStopId = orderedPhotos.find(photo => photo.id === focusedPhotoId)?.id ?? orderedPhotos[0]?.id;
  const photoIdCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const photo of photos) counts.set(photo.id, (counts.get(photo.id) ?? 0) + 1);
    return counts;
  }, [photos]);

  useEffect(() => { if (dropTargetId === null) setDropPinPhotoId(null); }, [dropTargetId]);

  useEffect(() => {
    if (menuPhotoId && !photoIdCounts.has(menuPhotoId)) setMenuPhotoId(null);
    if (contextPhotoId && !photoIdCounts.has(contextPhotoId)) setContextPhotoId(null);
    if (dragPhotoId && !photoIdCounts.has(dragPhotoId)) setDragPhotoId(null);
  }, [photoIdCounts, menuPhotoId, contextPhotoId, dragPhotoId]);

  const sections = useMemo(() => [
    ...projection.families.map(family => ({ id: `family:${family.id}`, photos: family.photos })),
    { id: 'loose', photos: projection.loose },
  ], [projection]);
  const geometryKey = `${projectId}:${tileSize.width}:${tileSize.height}:${square}:${reserveProductSlot}`;
  type BodyGeometry = { top: number; width: number; tileHeight: number; gap: number };
  type Geometry = { key: string; bodies: ReadonlyMap<string, BodyGeometry>; viewport: ProductFamilyViewport | null };
  const [geometry, setGeometry] = useState<Geometry>({ key: geometryKey, bodies: new Map(), viewport: null });
  const geometryRef = useRef(geometry);
  const paneRef = useRef<HTMLElement | null>(null);
  const pendingReveal = useRef<{ id: string; origin: Element | null; projectId: string; block: ScrollLogicalPosition } | null>(null);
  const metrics = useMemo(
    () => geometry.key === geometryKey ? geometry.bodies : new Map<string, BodyGeometry>(),
    [geometry, geometryKey],
  );
  const layout = useMemo(() => buildProductFamilyLayout(sections.map(section => ({
    ...section,
    ...(metrics.get(section.id) ?? { top: 0, width: 0, tileHeight: (square ? tileSize.width : tileSize.height) + (reserveProductSlot ? 42 : 30), gap: 8 }),
  })), tileSize.width), [sections, metrics, tileSize.width, tileSize.height, square, reserveProductSlot]);
  const pins = [tabStopId, focusedPhotoId, menuPhotoId, contextPhotoId, dragPhotoId, dropPinPhotoId, revealPhotoId];
  const windowRows = selectProductFamilyRows(layout, geometry.key === geometryKey ? geometry.viewport : null, pins);
  const windowRowKey = windowRows.map(row => row.key).join('|');
  const liveWindow = useRef({ layout, pins, windowRows, geometryKey });
  liveWindow.current = { layout, pins, windowRows, geometryKey };

  const readWindow = useCallback((measure = true) => {
    const root = sectionRef.current;
    const pane = root?.closest<HTMLElement>('[data-project-detail]');
    paneRef.current = pane ?? null;
    if (!root || !pane) return;
    const paneTop = pane.getBoundingClientRect().top + pane.clientTop;
    const paneBottom = paneTop + pane.clientHeight;
    const sticky = pane.querySelector('[data-project-sticky-top]')?.getBoundingClientRect();
    const floating = pane.querySelector('[data-project-selection-floating]')?.getBoundingClientRect();
    const insetTop = sticky ? Math.max(0, Math.round(sticky.bottom - paneTop)) : 0;
    const insetBottom = floating?.height && floating.bottom > paneTop ? Math.max(0, Math.round(paneBottom - floating.top)) : 0;
    const viewport = { top: pane.scrollTop + insetTop, height: pane.clientHeight - insetTop - insetBottom };
    if (!(viewport.height > 0)) return;
    const previous = geometryRef.current;
    const bodies = new Map<string, BodyGeometry>();
    if (measure) for (const body of root.querySelectorAll<HTMLElement>('[data-product-family-body]')) {
      const rect = body.getBoundingClientRect();
      if (!(rect.width > 0) || !Number.isFinite(rect.width)) return;
      const id = body.dataset.productFamilyBody!;
      const tile = body.querySelector<HTMLElement>('[data-product-family-tile]');
      const measuredHeight = tile?.getBoundingClientRect().height;
      const prior = previous.key === liveWindow.current.geometryKey ? previous.bodies.get(id) : undefined;
      const tileHeight = measuredHeight && measuredHeight > 0 ? measuredHeight : prior?.tileHeight
        ?? (square ? tileSize.width : tileSize.height) + (reserveProductSlot ? 42 : 30);
      bodies.set(id, { top: rect.top - paneTop + pane.scrollTop, width: rect.width, tileHeight,
        gap: Number.parseFloat(getComputedStyle(body).columnGap) || 8 });
    }
    if (!measure) for (const [id, value] of previous.bodies) bodies.set(id, value);
    const next = { key: liveWindow.current.geometryKey, bodies, viewport };
    geometryRef.current = next;
    const changed = previous.key !== next.key || previous.bodies.size !== bodies.size || [...bodies].some(([id, value]) => {
      const old = previous.bodies.get(id);
      return !old || old.top !== value.top || old.width !== value.width || old.tileHeight !== value.tileHeight || old.gap !== value.gap;
    });
    const rows = selectProductFamilyRows(liveWindow.current.layout, viewport, liveWindow.current.pins);
    const moved = rows.length !== liveWindow.current.windowRows.length || rows.some((row, i) => row.key !== liveWindow.current.windowRows[i]?.key);
    if (changed || moved || !previous.viewport) setGeometry(changed ? next : { ...next, bodies: previous.bodies });
  }, [square, tileSize.width, tileSize.height, reserveProductSlot]);

  useLayoutEffect(() => { readWindow(); });
  useEffect(() => {
    const pane = paneRef.current;
    if (!pane) return undefined;
    let frame = 0;
    let needsMeasure = false;
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; readWindow(needsMeasure); needsMeasure = false; });
    };
    const measure = () => { needsMeasure = true; schedule(); };
    pane.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', measure);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(pane);
    if (sectionRef.current) observer?.observe(sectionRef.current);
    for (const inset of pane.querySelectorAll('[data-project-sticky-top], [data-project-selection-floating]')) observer?.observe(inset);
    for (const node of sectionRef.current?.querySelectorAll('[data-product-family-body], [data-product-family-tile], [data-product-family-row] > :first-child') ?? []) observer?.observe(node);
    return () => {
      pane.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', measure);
      observer?.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [readWindow, sections, windowRowKey]);

  const revealImplementation = useRef<ProductFamilyReveal>(() => undefined);
  revealImplementation.current = (id, block = 'nearest') => {
    if (!layout.photoRows.has(id)) return;
    pendingReveal.current = { id, block, projectId, origin: document.activeElement };
    setRevealPhotoId(id);
    readWindow();

  };
  const revealPhoto = useCallback<ProductFamilyReveal>((id, block) => revealImplementation.current(id, block), []);
  useLayoutEffect(() => { consumedHit.current = null; }, [projectId]);
  useLayoutEffect(() => {
    if (hit === null) consumedHit.current = null;
    else if (hit !== consumedHit.current && layout.photoRows.has(hit)) {
      consumedHit.current = hit;
      revealPhoto(hit, 'center');
    }
  }, [hit, layout.photoRows, projectId, revealPhoto]);
  // Deliberately dependency-free: a pending reveal retries after every commit until its target is rendered and measured;
  // it reads refs and live DOM that no dependency list can name, and every setRevealPhotoId call is guarded by pendingReveal.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const pending = pendingReveal.current;
    if (!pending) return;
    if (pending.projectId !== projectId || !layout.photoRows.has(pending.id)) {
      pendingReveal.current = null;
      setRevealPhotoId(null);
      return;
    }
    const target = [...(sectionRef.current?.querySelectorAll<HTMLButtonElement>('[data-project-photo-target]') ?? [])]
      .find(node => node.dataset.projectPhotoTarget === pending.id);
    if (!target) return;
    const pane = paneRef.current;
    const row = layout.photoRows.get(pending.id)?.[0];
    const viewport = geometryRef.current.viewport;
    if (pane && row && viewport) {
      const rendered = metrics.get(row.sectionId);
      const measured = geometryRef.current.bodies.get(row.sectionId);
      if (!rendered || !measured || rendered.width !== measured.width || rendered.top !== measured.top || rendered.tileHeight !== measured.tileHeight) return;
      const inset = viewport.top - pane.scrollTop;
      pane.scrollTop = Math.max(0, productFamilyRevealOffset(row, viewport, pending.block) - inset);
      readWindow();
    }
    const active = document.activeElement;
    if (active === pending.origin || active === document.body || active === document.documentElement || !active?.isConnected) {
      target.focus({ preventScroll: true });
      if (!geometryRef.current.viewport) target.scrollIntoView?.({ block: pending.block });
    }
    pendingReveal.current = null;
    setRevealPhotoId(null);
  });

  useLayoutEffect(() => {
    const owner = contextOwner.current;
    if (contextPhotoId && owner && !owner.node.isConnected) {
      const replacement = [...(sectionRef.current?.querySelectorAll<HTMLElement>('[data-product-family-tile]') ?? [])]
        .find(node => node.dataset.productFamilyTile === contextPhotoId);
      // A scan can move the owner between sections. Reopen only that replaced owner's menu, never a closed menu.
      if (replacement) replacement.dispatchEvent(new globalThis.MouseEvent('contextmenu', { bubbles: true, clientX: owner.x, clientY: owner.y }));
    }
    const previous = focusedNode.current;
    if (previous && previous.getAttribute('role') !== 'menuitem' && !previous.isConnected && document.activeElement === document.body && focusedPhotoId) {
      const attribute = ['data-project-photo-target', 'data-project-doc-title', 'data-product-family-menu']
        .find(name => previous.hasAttribute(name)) ?? 'data-project-photo-target';
      const replacement = [...(sectionRef.current?.querySelectorAll<HTMLElement>(`[${attribute}]`) ?? [])]
        .find(node => node.getAttribute(attribute) === focusedPhotoId);
      replacement?.focus({ preventScroll: true });
    }
  });

  useEffect(() => {
    if (!contextPhotoId) return undefined;
    let opened = false;
    const observer = new MutationObserver(() => {
      const open = contextOwner.current?.node.dataset.state === 'open';
      if (open) opened = true;
      else if (opened) setContextPhotoId(null);
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-state'] });
    opened = contextOwner.current?.node.dataset.state === 'open';
    return () => observer.disconnect();
  }, [contextPhotoId]);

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
    revealPhoto(focusId);
  }, [photos, projection, revealPhoto]);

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

  // One reason feeds both a refused control's name and its tooltip (see refusedProjectControlCopy).
  const busyRefusal = working || saving ? PROJECT_BUSY_REFUSAL : null;
  const makeRefusal = methodsRefusal ?? (working ? PROJECT_BUSY_REFUSAL : null);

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
    if (key === 'ArrowLeft' || key === 'ArrowUp' || key === 'ArrowRight' || key === 'ArrowDown' || key === 'Home' || key === 'End') {
      const index = orderedPhotos.findIndex(candidate => candidate.id === photo.id);
      if (index < 0) return;
      const delta = key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1;
      const next = orderedPhotos[key === 'Home' ? 0 : key === 'End' ? orderedPhotos.length - 1 : index + delta];
      if (!next) return;
      event.preventDefault();
      event.stopPropagation();
      revealPhoto(next.id);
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
      if (photo.source.kind !== 'placeholder') onOpenPhoto(photo, event.currentTarget);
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

  const renderVariantTile = (photo: LibraryDocumentRef, owningFamily: ProductFamilyGroup | null, position: CSSProperties) => {
    const selected = selectedIds.has(photo.id);
    const lookState: ProjectPhotoLookState = lookStates?.get(photo.id) ?? 'none';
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
    const tabStop = photo.id === tabStopId;
    const accessoryTabIndex = tabStop ? undefined : -1;

    return (
      <ProjectPhotoContextMenu
        disabled={working}
        key={photo.id}
        onRename={() => onRenamePhoto(photo)}
      >
      <div
        className={
          'group absolute flex shrink-0 flex-col rounded border bg-panel transition-colors duration-150 ease-pro hover:bg-panel-raised '
          + (selected ? 'border-accent ring-2 ring-accent' : 'border-border')
        }
        data-product-family-tile={photo.id}
        data-project-doc-flag={flag ?? 'none'}
        data-project-doc-rating={(rating ?? 0).toString()}
        data-project-doc-tile={photo.id}
        draggable={!working}
        onDragEnd={flushDrag}
        onPointerDownCapture={event => {
          if (working || (event.pointerType !== 'touch' && event.pointerType !== 'pen')) return;
          contextOwner.current = { node: event.currentTarget, x: event.clientX, y: event.clientY };
          setContextPhotoId(photo.id);
        }}
        onPointerUpCapture={() => {
          if (contextPhotoId === photo.id && contextOwner.current?.node.dataset.state !== 'open') setContextPhotoId(null);
        }}
        onPointerCancel={() => {
          if (contextPhotoId === photo.id && contextOwner.current?.node.dataset.state !== 'open') setContextPhotoId(null);
        }}
        onContextMenuCapture={event => {
          if (working) return;
          contextOwner.current = { node: event.currentTarget, x: event.clientX, y: event.clientY };
          setContextPhotoId(photo.id);
        }}
        onKeyDownCapture={event => {
          if (event.shiftKey && event.key === 'F10') setContextPhotoId(photo.id);
        }}
        onBlurCapture={event => {
          if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) focusedNode.current = null;
        }}
        onFocusCapture={event => {
          focusedNode.current = event.target as HTMLElement;
          setFocusedPhotoId(photo.id);
        }}
        onDragOver={owningFamily === null ? event => {
          if (!isFamilyDrag(event)) return;
          event.preventDefault();
          event.stopPropagation();
          setDropTargetId(`pair:${photo.id}`);
          setDropPinPhotoId(photo.id);
        } : undefined}
        onDragStart={event => {
          if (working) {
            event.preventDefault();
            return;
          }
          event.stopPropagation();
          startDrag();
          setDragPhotoId(photo.id);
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
        style={{ width: tileSize.width, ...position }}
      >
        <div
          className={'relative w-full overflow-hidden rounded-t border-b border-border bg-inset ' + (square ? '' : 'p-1')}
          style={{ height: square ? undefined : tileSize.height, aspectRatio: square ? '1 / 1' : undefined }}
        >
          <button
            aria-disabled={working || undefined}
            aria-label={PROJECT_GRID_COPY.select(photo.title)}
            aria-pressed={selected}
            className={'focus-ring focus-ring-overlay absolute h-full w-full ' + (square ? 'inset-0' : 'inset-0 p-1')}
            data-project-photo-target={photo.id}
            onClick={event => onActivatePhoto(photo, event, orderedPhotos)}
            onDoubleClick={event => { if (!working && !isPlaceholder) onOpenPhoto(photo, event.currentTarget); }}
            onKeyDown={event => onTileKeyDown(event, photo)}
            tabIndex={tabStop ? 0 : -1}
            type="button"
          >
            <ProjectGridThumbnail photo={photo} preview={null} projectId={projectId} square={square} />
          </button>
          {selectionMode ? (
            <Checkbox
              aria-label={PROJECT_DOCUMENT_SELECTION_COPY.checkbox(photo.title)}
              checked={selected}
              className="absolute left-1.5 top-1.5 z-10"
              disabled={working}
              label=""
              onChange={event => onToggleCheckPhoto(photo, (event.nativeEvent as globalThis.MouseEvent).shiftKey, orderedPhotos)}
              rowClassName="min-h-4"
              tabIndex={accessoryTabIndex}
            />
          ) : null}
          {flagLabel ? (
            <span
              className={
                'pointer-events-none absolute right-1.5 top-1.5 rounded border px-1.5 py-0.5 text-[11px] font-semibold text-primary '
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
              className="pointer-events-none numeric absolute bottom-1.5 left-1.5 rounded border border-warn-border bg-warn-surface px-1.5 py-0.5 text-[11px] font-semibold text-primary"
              data-project-doc-rating-badge={rating.toString()}
            >
              <span aria-hidden="true">{'★'.repeat(rating)}</span>
              <span className="sr-only">{ratingLabel(photo)}</span>
            </span>
          ) : null}
        </div>
        <ProjectGridTileFooter photo={photo} hideVersion={lookState === 'kept'} showProductSlot={reserveProductSlot} lookState={lookState} tabIndex={accessoryTabIndex}
          onRename={working ? undefined : () => onRenamePhoto(photo)}>
          {/* While a correction saves, the trigger keeps focus and refuses to open; a closed menu cannot save twice. */}
          <DropdownMenu.Root modal={false} open={menuPhotoId === photo.id} onOpenChange={open => setMenuPhotoId(open && !saving ? photo.id : null)}>
            <DropdownMenu.Trigger asChild>
              <button
                aria-disabled={(saving && !working) || undefined}
                aria-label={PROJECT_GRID_COPY.details(photo.title)}
                className="focus-ring inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:opacity-40 aria-disabled:cursor-not-allowed aria-disabled:opacity-40"
                data-product-family-menu={photo.id}
                disabled={working}
                tabIndex={accessoryTabIndex}
                type="button"
              >
                <MoreHorizontal aria-hidden="true" className="h-3.5 w-3.5" />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                className="z-50 min-w-[200px] max-w-[280px] rounded border border-border bg-panel-raised p-1 text-[12px] text-primary shadow-xl"
                ref={node => {
                  const previous = focusedNode.current;
                  if (!node || !previous || previous.isConnected || previous.getAttribute('role') !== 'menuitem') return;
                  const text = previous.textContent;
                  queueMicrotask(() => {
                    if (!node.isConnected || !node.contains(document.activeElement)) return;
                    [...node.querySelectorAll<HTMLElement>('[role="menuitem"]')]
                      .find(item => item.textContent === text)?.focus({ preventScroll: true });
                  });
                }}
                onCloseAutoFocus={event => {
                  const action = menuAction.current;
                  if (action?.photoId !== photo.id) return;
                  menuAction.current = null;
                  if (action.kind === 'rename') {
                    event.preventDefault();
                    onRenamePhoto(photo);
                  } else {
                    const opener = [...(sectionRef.current?.querySelectorAll<HTMLButtonElement>('[data-project-photo-target]') ?? [])]
                      .find(node => node.dataset.projectPhotoTarget === photo.id);
                    if (!opener) return;
                    // Restore focus before the switch starts watching for departure from its opener.
                    event.preventDefault();
                    opener.focus({ preventScroll: true });
                    onOpenPhoto(photo, opener);
                  }
                }}
                sideOffset={4}
              >
                <DropdownMenu.Label className="break-words px-2 py-1 text-[11px] text-secondary">
                  {productLabel ? PROJECT_GRID_COPY.photoIdentity(photo.title, productLabel) : photo.title}
                </DropdownMenu.Label>
                <DropdownMenu.Item
                  className={MENU_ITEM_CLASS}
                  disabled={isPlaceholder}
                  onSelect={() => { menuAction.current = { photoId: photo.id, kind: 'open' }; }}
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
                  onSelect={() => { menuAction.current = { photoId: photo.id, kind: 'rename' }; }}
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
        </ProjectGridTileFooter>
      </div>
      </ProjectPhotoContextMenu>
    );
  };

  const renderRows = (id: string, members: readonly LibraryDocumentRef[], family: ProductFamilyGroup | null) => (
    <div data-product-family-body={id} className="relative gap-2" style={{ height: layout.heights.get(id) ?? 0, overflowAnchor: 'none' }}>
      {windowRows.filter(row => row.sectionId === id).flatMap(row =>
        members.slice(row.start, row.end).map((photo, column) => renderVariantTile(photo, family, {
          top: row.offset, left: column * (tileSize.width + (metrics.get(id)?.gap ?? 8)),
        })),
      )}
    </div>
  );

  return (
    <section
      aria-label={COPY.regionLabel}
      className="mt-2 space-y-3"
      style={{ overflowAnchor: 'none' }}
      data-project-families-grid="true"
      onDropCapture={event => { if (isFamilyDrag(event)) queueMicrotask(flushDrag); }}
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
            <Tooltip content={busyRefusal ?? COPY.undo} side="top">
              <button
                aria-disabled={busyRefusal !== null || undefined}
                aria-label={refusedProjectControlName(COPY.undo, busyRefusal)}
                className="focus-ring inline-flex h-7 items-center rounded border border-border bg-panel-raised px-2.5 text-[11px] font-medium text-primary hover:bg-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-50 [@media(pointer:coarse)]:min-h-11"
                data-product-family-undo="true"
                onClick={() => { if (busyRefusal === null) void undoLastOverride(); }}
                type="button"
              >
                {COPY.undo}
              </button>
            </Tooltip>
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
                    if (family.photos[0]) revealPhoto(family.photos[0].id);
                    row?.scrollIntoView?.({ block: 'nearest' });
                    (row?.querySelector<HTMLButtonElement>('[data-product-family-make-consistent]')
                      ?? row?.querySelector<HTMLButtonElement>('[data-project-photo-target]'))?.focus({ preventScroll: true });
                  }}
                  type="button"
                >
                  <span>{family.label}</span>
                  <span className="numeric text-[11px] text-secondary">{family.photos.length.toString()}</span>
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
                setDropPinPhotoId((event.target as HTMLElement).closest<HTMLElement>('[data-product-family-tile]')?.dataset.productFamilyTile ?? family.photos[0]?.id ?? null);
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
                    <Tooltip content={busyRefusal ?? COPY.groupFamilyAutomaticallyLabel(family.label)} side="top">
                      <button
                        aria-disabled={busyRefusal !== null || undefined}
                        aria-label={refusedProjectControlName(COPY.groupFamilyAutomaticallyLabel(family.label), busyRefusal)}
                        className="focus-ring inline-flex h-7 items-center rounded border border-border bg-panel-raised px-2.5 text-[11px] font-medium text-primary hover:bg-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-40 [@media(pointer:coarse)]:min-h-11"
                        data-product-family-group-auto={family.id}
                        onClick={() => {
                          if (busyRefusal === null) void applyOverrides(overriddenMembers.map(member => ({ refId: member.id, productFamily: null })));
                        }}
                        type="button"
                      >
                        {COPY.groupAutomatically}
                      </button>
                    </Tooltip>
                  ) : null}
                  {canMakeConsistent ? (
                    finding ? (
                      <Tooltip content={makeRefusal ?? COPY.makeFamilyConsistentLabel(family.label)} side="top">
                        <button
                          aria-disabled={makeRefusal !== null || undefined}
                          aria-label={refusedProjectControlName(COPY.makeFamilyConsistentLabel(family.label), makeRefusal)}
                          className="focus-ring inline-flex h-7 items-center rounded border border-action-border bg-action px-2.5 text-[11px] font-semibold text-white hover:bg-action-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-40 [@media(pointer:coarse)]:min-h-11"
                          data-product-family-make-consistent={family.id}
                          onClick={event => {
                            if (makeRefusal === null) onMakeFamilyConsistent(consistentPhotos, event.currentTarget);
                          }}
                          type="button"
                        >
                          {COPY.makeConsistent}
                        </button>
                      </Tooltip>
                    ) : (
                      <Tooltip content={makeRefusal ?? COPY.makeFamilyConsistentLabel(family.label)} side="top">
                        <button
                          aria-disabled={makeRefusal !== null || undefined}
                          aria-label={refusedProjectControlName(COPY.makeFamilyConsistentLabel(family.label), makeRefusal)}
                          className="focus-ring inline-flex h-7 items-center rounded border border-border bg-panel-raised px-2.5 text-[11px] font-medium text-primary hover:bg-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-40 [@media(pointer:coarse)]:min-h-11"
                          data-product-family-make-consistent={family.id}
                          onClick={event => {
                            if (makeRefusal === null) onMakeFamilyConsistent(consistentPhotos, event.currentTarget);
                          }}
                          type="button"
                        >
                          {COPY.makeConsistent}
                        </button>
                      </Tooltip>
                    )
                  ) : null}
                </div>
              </div>
              {renderRows(`family:${family.id}`, family.photos, family)}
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
              setDropPinPhotoId((event.target as HTMLElement).closest<HTMLElement>('[data-product-family-tile]')?.dataset.productFamilyTile ?? projection.loose[0]?.id ?? null);
            }}
            onDrop={event => {
              if (!isFamilyDrag(event)) return;
              event.preventDefault();
              event.stopPropagation();
              setDropTargetId(null);
              const draggedId = readDraggedPhotoId(event, projectId);
              if (!draggedId || projection.loose.some(photo => photo.id === draggedId)) return;
              void applyOverride(draggedId, { kind: 'loose' });
            }}
          >
            <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-2">
              <div className="flex items-baseline gap-2">
                <h3 className="text-[13px] font-semibold text-primary">{COPY.looseTitle}</h3>
                <span className="numeric text-[11px] text-secondary">{countNoun(projection.loose.length, 'photo')}</span>
              </div>
              <p className="text-[11px] text-secondary">
                {dropTargetId === 'loose'
                  ? COPY.dropOnLooseHint
                  : projection.families.length === 0
                    ? COPY.looseEmptyHint
                    : COPY.looseHint}
              </p>
            </div>
            {projection.loose.length > 0 ? (
              renderRows('loose', projection.loose, null)
            ) : null}
          </section>
        ) : null}
      </div>
    </section>
  );
}
