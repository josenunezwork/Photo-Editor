import {
  memo,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
  type Ref,
  type RefObject,
} from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { AlertTriangle, MoreHorizontal } from 'lucide-react';
import { isRecord } from '@/lib/guards';
import type { ProjectMethodFixKind, ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import { isProductFamilyOverride } from '@/lib/library/libraryDb';
import { productRows, readProductSheet } from '@/lib/library/productSheet';
import type { LibraryDocumentRef, LibraryProductFamilyOverride } from '@/lib/library/types';
import { countNoun } from '@/lib/shell/copyFormat';
import { useLibraryStore, type DocumentProductFamilyUpdate } from '@/state/libraryStore';
import { documentFlag, documentRating } from '@/ui/projects/browserModel';
import { flagBadge, ratingLabel } from '@/ui/projects/detailModel';
import { ProjectFlagBadge, rejectDimClass } from '@/ui/projects/ProjectFlagBadge';
import { ProjectGridTileFooter } from '@/ui/projects/ProjectGridTile';
import { ProjectGridThumbnail } from '@/ui/projects/ProjectGridThumbnail';
import { MenuKeys, MenuReasonTip } from '@/ui/primitives/menuParts';
import { MENU_PLACEMENT, MENU_ROW_CLASS, MENU_ROW_DIM_CLASS, MENU_SEPARATOR_CLASS, MENU_SURFACE_CLASS, REFUSED_ROW_PROPS } from '@/ui/primitives/menuStyles';
import { ProjectPhotoHostMenu, type PhotoMoveMenu, type ProjectPhotoMenuHost } from '@/ui/projects/ProjectPhotoContextMenu';
import { PROJECT_PLACEHOLDER_REFUSAL } from '@/ui/projects/refusedProjectControlCopy';
import { PROJECT_DOCUMENT_SELECTION_COPY } from '@/ui/projects/projectDetailCopy';
import { PROJECT_GRID_COPY } from '@/ui/projects/projectGridCopy';
import { ProjectGridRow, projectGridCellId } from '@/ui/projects/ProjectGridRow';
import { projectTileSpokenName } from '@/ui/projects/projectTileSpokenName';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import { useProjectChanges } from '@/state/projectUndoStack';
import { undoProjectGridChange } from '@/ui/projects/projectGridUndo';
import { ProjectUndoButton } from '@/ui/projects/ProjectUndoButton';
import { isGridReviewKey } from '@/ui/projects/useProjectGridInteraction';
import type { ProductFamilyUndoPort } from '@/ui/projects/useProjectGridUndo';
import { nearestShownPhoto, type ProductFamilyFocusPort } from '@/ui/projects/projectTileSpot';
import { PROJECT_OPEN_SESSION_COPY } from '@/ui/projects/projectOpenSessionCopy';
import { PROJECT_BUSY_REFUSAL, refusedProjectControlName } from '@/ui/projects/refusedProjectControlCopy';
import { Checkbox, Tooltip } from '@/ui/primitives';
import { BUTTON_GHOST } from '@/ui/primitives/buttonStyles';
import { projectPhotoProductLabel } from '@/ui/projects/projectPhotoCardMeta';
import { groupProductFamilies, newProductForPhotos, productForPair, SHAPE_FAMILY_PREFIX, type ProductFamiliesProjection, type ProductFamilyGroup } from './productFamilies';
import { MoveSubmenu, ProductGroupMenu, ProductGroupName, ProductGroupToggle, productGroupStates } from './ProductGroupHeader';
import { PRODUCT_FAMILY_COPY as COPY } from './productFamilyCopy';
import type { ScannedProductShape } from './productFamilyShapes';
import { cachedProductShape, scanProjectFamilyShapes } from './projectFamilyScan';

import { buildProductFamilyLayout, productFamilyArrowTarget, productFamilyPhotosInBox, selectProductFamilyRows, productFamilyRevealOffset, type ProductFamilyRow, type ProductFamilyViewport } from './productFamilyWindow';
import { ProgressStatus } from '@/ui/projects/ProgressStatus';
import { unreadablePhotosRefusal } from '@/ui/projects/unreadable-photos/unreadablePhotosCopy';

type ProductFamilyReveal = (photoId: string, block?: ScrollLogicalPosition) => void;

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Inputs and Tile Helpers     — The grid’s inputs, drag helpers, and the memoised tile.
//   2. Shapes, Drag and Fold State — Shape scans, drag state, and folded groups.
//   3. Window, Layout and Reveal   — Which rows are mounted, scrolling to a photo, and focus.
//   4. Product Changes             — Saving, undoing, moving, pairing and naming products; dropping photos.
//   5. Tiles                       — Tile keys, one photo’s tile and its menu.
//   6. Rows and Groups             — The rows of a group and the rendered grid.
// Search for "── N." to jump.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Inputs and Tile Helpers ───────────────────────────────────────────────────────────────────

const FAMILY_DRAG_MIME = 'application/x-gimpshop-family-photo';
export interface ProjectProductFamiliesGridProps {
  readonly projectId: string;
  readonly photos: readonly LibraryDocumentRef[];
  /** Every photo of the project in its stored order, when `photos` is only what a filter shows. Products are formed from these. */
  readonly projectPhotos?: readonly LibraryDocumentRef[];
  readonly lookStates?: ReadonlyMap<string, ProjectPhotoResolvedLookState>;
  readonly fixKinds?: ReadonlyMap<string, ProjectMethodFixKind>;
  /** Places in the grid of photos that share a shown name (`sameNameNumbers`). */
  readonly nameNumbers?: ReadonlyMap<string, number>;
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
  /** An arrow key moved to `photo`; `from` is the photo a Shift range grows from, or null for a plain move. */
  readonly onMoveSelection?: (photo: LibraryDocumentRef, from: string | null, orderedPhotos: readonly LibraryDocumentRef[]) => void;
  readonly onOpenPhoto: (photo: LibraryDocumentRef, opener: HTMLButtonElement, withSelection?: boolean) => void;
  readonly onQuickLookPhoto: (photo: LibraryDocumentRef) => void;
  readonly onInfoPhoto?: (photo: LibraryDocumentRef) => void;
  readonly onRenamePhoto: (photo: LibraryDocumentRef) => void;
  /** The page's own answers for a photo's right-click menu, so it is the same menu in both views. */
  readonly photoMenu?: RefObject<ProjectPhotoMenuHost>;
  readonly onRatePhoto?: (photo: LibraryDocumentRef, rating: number | null) => void;
  /** See `useProjectGridInteraction`: true while the page is busy only with presses being saved. */
  readonly savingMarks?: () => boolean;
  readonly onFlagPhoto?: (photo: LibraryDocumentRef, flag: 'pick' | 'reject' | null) => void;
  /** Lets the page's one Cmd+Z take back a grouping through this view while it is shown. */
  readonly undoPort?: Ref<ProductFamilyUndoPort>;
  /** Lets the page return focus to a photo in its group after Cull, Quick Look or a rename. */
  readonly focusPort?: Ref<ProductFamilyFocusPort>;
  /** The page's Undo: it waits for the project's turn, then calls back through `undoPort`. */
  readonly onUndo: (change: ProjectChange) => void;
  readonly onUndoFocusLost: () => void;
  readonly onOrderChange?: (photos: readonly LibraryDocumentRef[] | null) => void;
  /** Called once the grouped view has measured non-zero section heights so saved scroll restoration can complete. */
  readonly onLayoutReady?: () => void;
  readonly onMakeFamilyConsistent: (photos: readonly LibraryDocumentRef[], opener?: HTMLButtonElement | null) => void;
  /** A group header's Select All (`selected` true) or Deselect All; it changes only the selection, never a photo. */
  readonly onSelectGroup?: (photos: readonly LibraryDocumentRef[], selected: boolean) => void;
}


/** Folded groups by project, kept for the visit so opening a photo and coming back does not unfold them. */
let foldedGroups: ReadonlyMap<string, ReadonlySet<string>> = new Map();
const NO_GROUPS: ReadonlySet<string> = new Set();
const LOOSE_SECTION = 'loose';
const familySection = (familyId: string) => `family:${familyId}`;
/** The drop target of a drag over the group its photos are already in: nothing would move, and the group says so. */
const stay = (groupId: string) => `stay:${groupId}`;
/** More products than this in the framing note push the photos off a laptop screen, so the rest wait behind a button. */
const FINDINGS_SHOWN = 6;
/** How near the edge of the visible photos a drag scrolls the page, and the most it moves in one frame. */
const DRAG_EDGE_PX = 56;
const DRAG_MAX_STEP_PX = 18;
const NOTHING_LIFTED: ReadonlySet<string> = new Set();

/** The browser draws only the pressed tile under the pointer; a badge says how many photos really move. */
function showDragCount(event: DragEvent, count: number): void {
  if (count < 2 || typeof event.dataTransfer.setDragImage !== 'function') return;
  const badge = document.createElement('div');
  badge.className = 'fixed left-[-999px] top-0 rounded bg-action px-2.5 py-1.5 text-[12px] font-semibold text-on-action';
  badge.textContent = COPY.dragCount(count);
  document.body.append(badge);
  event.dataTransfer.setDragImage(badge, -8, -8);
  setTimeout(() => badge.remove());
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

/** Everything one tile is drawn from. */
interface FamilyTile {
  readonly photo: LibraryDocumentRef;
  readonly owningFamilyId: string | null;
  readonly cellId: string;
  readonly column: number;
  readonly top: number;
  readonly left: number;
  readonly selected: boolean;
  readonly lookState: ProjectPhotoResolvedLookState;
  readonly fixKind: ProjectMethodFixKind | undefined;
  readonly nameNumber: number | undefined;
  readonly tabStop: boolean;
  /** Part of the drag now under way. */
  readonly lifted: boolean;
  /** The products and loose photos this tile can move to; null while its menu is closed, so a scan redraws no tile. */
  readonly moveTargets: ProductFamiliesProjection | null;
  /** The selection its open menu acts on; null while closed, so a press redraws only the tiles it touched. */
  readonly menuSelection: ReadonlySet<string> | null;
  /** Changes when a value every tile draws from does (size, busy, selection mode). */
  readonly shared: object;
}

/**
 * Draws again only when a value above changes, so a press costs the tiles it touched and not every mounted one. A new
 * value read while drawing must become one of them, and a handler must read `tileHost`: a tile keeps its old closure.
 */
const ProductFamilyTile = memo(function ProductFamilyTile({ draw, ...tile }: FamilyTile & {
  readonly draw: { readonly current: (tile: FamilyTile) => ReactElement };
}) {
  return draw.current(tile);
});

// ── 2. Shapes, Drag and Fold State ───────────────────────────────────────────────────────────────

export function ProjectProductFamiliesGrid({
  projectId,
  photos,
  projectPhotos = photos,
  lookStates,
  fixKinds,
  nameNumbers,
  selectedIds,
  selectionMode,
  showProductSlot,
  tileSize,
  square,
  working,
  methodsRefusal,
  onActivatePhoto,
  onToggleCheckPhoto,
  onMoveSelection,
  onOpenPhoto,
  onQuickLookPhoto,
  onInfoPhoto,
  onRenamePhoto,
  photoMenu,
  onRatePhoto,
  onFlagPhoto,
  savingMarks,
  undoPort,
  focusPort,
  onUndo,
  onUndoFocusLost,
  onOrderChange,
  onLayoutReady,
  onMakeFamilyConsistent,
  onSelectGroup,
}: ProjectProductFamiliesGridProps) {
  const hit = useLibraryStore(state => state.hubSearchHitRefId);
  const consumedHit = useRef<string | null>(null);
  const setDocumentProductFamily = useLibraryStore(state => state.setDocumentProductFamily);
  const setDocumentsProductFamily = useLibraryStore(state => state.setDocumentsProductFamily);
  const hasProductsInPhotos = useMemo(() => photos.some(photo => Boolean(projectPhotoProductLabel(photo))), [photos]);
  const reserveProductSlot = showProductSlot ?? hasProductsInPhotos;

  const project = useLibraryStore(state => state.projects.find(entry => entry.id === projectId));
  const products = useMemo(() => readProductSheet({ productSheet: project?.productSheet }).products, [project?.productSheet]);
  const unreadableRefusal = unreadablePhotosRefusal(project);

  const initialShapes = useMemo(() => {
    const map = new Map<string, ScannedProductShape>();
    for (const photo of projectPhotos) {
      const cached = cachedProductShape(photo.thumbnail);
      if (cached !== undefined) map.set(photo.id, cached);
    }
    return map;
  }, [projectPhotos]);

  const [shapes, setShapes] = useState<ReadonlyMap<string, ScannedProductShape>>(initialShapes);
  const [scanProgress, setScanProgress] = useState<{ done: number; total: number } | null>(null);
  const [dropPinPhotoId, setDropPinPhotoId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<{
    error: boolean;
    message: string;
    /** The change this line says was undone. Once Redo puts it back the line is false and goes; the page says the rest. */
    undid?: ProjectChange;
  } | null>(null);
  const [lastChange, setLastChange] = useState<ProjectChange | null>(null);
  const [saving, setSaving] = useState(false);
  const [focusedPhotoId, setFocusedPhotoId] = useState<string | null>(null);
  const [menuPhotoId, setMenuPhotoId] = useState<string | null>(null);
  const [contextPhotoId, setContextPhotoId] = useState<string | null>(null);
  const [dragPhotoId, setDragPhotoId] = useState<string | null>(null);
  /** The photos in the hand, drawn faded where they came from. */
  const [lifted, setLifted] = useState(NOTHING_LIFTED);
  const [revealPhotoId, setRevealPhotoId] = useState<string | null>(null);
  const dragActiveRef = useRef(false);
  const pendingShapesRef = useRef<ReadonlyMap<string, ScannedProductShape> | null>(null);
  const dragListenersRef = useRef<(() => void) | null>(null);
  /** The photos the running drag moves: the selection when the pressed photo is in it, or a whole product. */
  const dragIdsRef = useRef<readonly string[]>([]);
  const [newProductDrop, setNewProductDrop] = useState<{ count: number; bottom: number } | null>(null);
  const flushDrag = useCallback(() => {
    dragActiveRef.current = false;
    dragIdsRef.current = [];
    setLifted(NOTHING_LIFTED);
    setNewProductDrop(null);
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
    // The browser scrolls a drag only at the pane's own edges. The top one lies under the sticky header, where no
    // product can be dropped, so the page scrolls from the edges of the photos a person sees.
    let frame = 0;
    let pointerY = 0;
    const scrollAtEdge = () => {
      frame = 0;
      const pane = paneRef.current;
      if (!pane || !dragActiveRef.current) return;
      const box = pane.getBoundingClientRect();
      const sticky = pane.querySelector('[data-project-sticky-top]')?.getBoundingClientRect().bottom ?? box.top;
      const above = Math.max(box.top, sticky) + DRAG_EDGE_PX - pointerY;
      const below = pointerY - (box.top + pane.clientHeight - DRAG_EDGE_PX);
      const past = Math.max(above, below);
      if (past <= 0) return;
      const before = pane.scrollTop;
      pane.scrollTop = before + Math.sign(below - above) * Math.min(DRAG_MAX_STEP_PX, Math.ceil(past / 4));
      if (pane.scrollTop !== before) frame = requestAnimationFrame(scrollAtEdge);
    };
    const over = (event: globalThis.DragEvent) => {
      pointerY = event.clientY;
      if (!frame) frame = requestAnimationFrame(scrollAtEdge);
    };
    const removeListeners = () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('dragover', over, true);
      window.removeEventListener('dragend', finish, true);
      window.removeEventListener('drop', finish, true);
      window.removeEventListener('pointermove', moved, true);
      window.removeEventListener('mousemove', moved, true);
    };
    dragListenersRef.current = removeListeners;
    window.addEventListener('dragover', over, true);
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
  const paneRef = useRef<HTMLElement | null>(null);
  const noPhotoMenu = useRef<ProjectPhotoMenuHost>(null);
  const contextOwner = useRef<{ node: HTMLElement; x: number; y: number } | null>(null);
  const focusedNode = useRef<HTMLElement | null>(null);
  /** Photo ids by group as of the last commit, so a photo that leaves still has its neighbours. */
  const shownGroups = useRef<readonly (readonly string[])[]>([]);
  const savingRef = useRef(false);
  /** The photo the last Undo put back; its button goes a commit later and hands focus there. */
  const undonePhotoIdRef = useRef<string | null>(null);
  const pendingFocusPhotoIdRef = useRef<string | null>(null);
  const newProductIds = useRef<readonly string[] | null>(null);
  const menuAction = useRef<{ photoId: string; kind: 'open' | 'rename' | 'quickLook' } | null>(null);
  const sectionRef = useRef<HTMLElement | null>(null);
  const rowRefs = useRef<Map<string, HTMLElement>>(new Map());
  const newestChange = useProjectChanges(projectId)[0];
  const shownNotice = statusNotice?.undid && statusNotice.undid === newestChange ? null : statusNotice;
  const undoable = lastChange !== null && newestChange === lastChange ? lastChange : null;

  useEffect(() => {
    setStatusNotice(null);
    setLastChange(null);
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
    const needsScan = projectPhotos.some(photo => photo.thumbnail && cachedProductShape(photo.thumbnail) === undefined);
    if (!needsScan) {
      setScanProgress(null);
      return undefined;
    }
    const controller = new AbortController();
    void scanProjectFamilyShapes(projectPhotos, controller.signal, (partial, done, total) => {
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
  }, [projectPhotos, initialShapes]);

  const activeShapes = useMemo(() => {
    if (shapes === initialShapes) return initialShapes;
    const merged = new Map<string, ScannedProductShape>(initialShapes);
    for (const photo of projectPhotos) {
      if (!merged.has(photo.id) && shapes.has(photo.id)) {
        merged.set(photo.id, shapes.get(photo.id) ?? null);
      }
    }
    return merged;
  }, [initialShapes, projectPhotos, shapes]);

  const projection = useMemo(() => groupProductFamilies(projectPhotos, activeShapes, photos, products), [projectPhotos, activeShapes, photos, products]);
  // Counted as the Products page counts them, so both name the same number.
  const emptyProducts = useMemo(() => photos.length < projectPhotos.length ? 0
    : productRows(projectPhotos, products, projection.families).filter(row => row.photos.length === 0).length, [photos, products, projectPhotos, projection.families]);
  const documentsById = useMemo(() => new Map(projectPhotos.map(photo => [photo.id, photo])), [projectPhotos]);
  const familyPhotoCount = useMemo(
    () => projection.families.reduce((sum, family) => sum + family.photos.length, 0),
    [projection.families],
  );
  const orderedPhotos = useMemo(
    () => [...projection.families.flatMap(family => family.photos), ...projection.loose],
    [projection.families, projection.loose],
  );
  const [folds, setFolds] = useState(foldedGroups);
  const folded = folds.get(projectId) ?? NO_GROUPS;
  const setFolded = useCallback((sectionIds: readonly string[], fold: boolean) => {
    const next = new Set(foldedGroups.get(projectId));
    for (const id of sectionIds) if (fold) next.add(id); else next.delete(id);
    foldedGroups = new Map(foldedGroups).set(projectId, next);
    setFolds(foldedGroups);
  }, [projectId]);
  // Arrow keys and Shift ranges cross only photos on screen: a range must not pick up photos a folded group hides.
  const shownPhotos = useMemo(() => folded.size === 0 ? orderedPhotos : [
    ...projection.families.flatMap(family => folded.has(familySection(family.id)) ? [] : family.photos),
    ...(folded.has(LOOSE_SECTION) ? [] : projection.loose),
  ], [folded, orderedPhotos, projection]);
  const tabStopId = useMemo(
    () => shownPhotos.find(photo => photo.id === focusedPhotoId)?.id ?? shownPhotos[0]?.id,
    [focusedPhotoId, shownPhotos],
  );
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
    ...projection.families.map(family => ({ id: familySection(family.id), photos: family.photos })),
    { id: LOOSE_SECTION, photos: projection.loose },
  ].map(section => folded.has(section.id) ? { ...section, photos: [] } : section), [projection, folded]);
  const geometryKey = `${projectId}:${tileSize.width}:${tileSize.height}:${square}:${reserveProductSlot}`;
  type BodyGeometry = { top: number; width: number; tileHeight: number; gap: number };
  type Geometry = { key: string; bodies: ReadonlyMap<string, BodyGeometry>; viewport: ProductFamilyViewport | null };
  const [geometry, setGeometry] = useState<Geometry>({ key: geometryKey, bodies: new Map(), viewport: null });
  // ── 3. Window, Layout and Reveal ───────────────────────────────────────────────────────────────

  const geometryRef = useRef(geometry);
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
  const windowRowsBySection = new Map<string, ProductFamilyRow[]>();
  for (const row of windowRows) {
    const rows = windowRowsBySection.get(row.sectionId);
    if (rows) rows.push(row);
    else windowRowsBySection.set(row.sectionId, [row]);
  }
  const liveWindow = useRef({ layout, pins, windowRows, geometryKey });
  liveWindow.current = { layout, pins, windowRows, geometryKey };
  const onLayoutReadyRef = useRef(onLayoutReady);
  onLayoutReadyRef.current = onLayoutReady;

  /** Where the grid stood, and what it held, when its products were last measured. */
  const measuredAt = useRef<{ top: number; width: number; height: number; contents: object } | null>(null);
  // Products and tiles can change size only with one of these; the grid moving in the page is read from its own box.
  const contents = useMemo(() => ({ layout, windowRowKey, lookStates, geometryKey }), [layout, windowRowKey, lookStates, geometryKey]);
  const contentsRef = useRef<object>(contents);
  contentsRef.current = contents;

  const readWindow = useCallback((mode: 'measure' | 'scroll' | 'commit' = 'measure') => {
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
    const initialViewport = { top: pane.scrollTop + insetTop, height: pane.clientHeight - insetTop - insetBottom };
    if (!(initialViewport.height > 0)) return;
    const previous = geometryRef.current;
    const box = root.getBoundingClientRect();
    const at = { top: box.top - paneTop + pane.scrollTop, width: box.width, height: box.height, contents: contentsRef.current };
    const last = measuredAt.current;
    // Measuring reads two boxes and a style per product, so a commit that moved and resized nothing keeps the last read.
    const measure = mode === 'measure' || (mode === 'commit' && !(last && previous.viewport && last.contents === at.contents
      && last.top === at.top && last.width === at.width && last.height === at.height));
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
    if (measure) measuredAt.current = at;
    else for (const [id, value] of previous.bodies) bodies.set(id, value);
    const changed = previous.key !== liveWindow.current.geometryKey || previous.bodies.size !== bodies.size || [...bodies].some(([id, value]) => {
      const old = previous.bodies.get(id);
      return !old || old.top !== value.top || old.width !== value.width || old.tileHeight !== value.tileHeight || old.gap !== value.gap;
    });
    const hasMeasuredHeight = bodies.size > 0 && [...liveWindow.current.layout.heights.values()].some(height => height > 0);
    if (!changed && hasMeasuredHeight) onLayoutReadyRef.current?.();
    const viewport = { top: pane.scrollTop + insetTop, height: pane.clientHeight - insetTop - insetBottom };
    const next = { key: liveWindow.current.geometryKey, bodies, viewport };
    geometryRef.current = next;
    const rows = selectProductFamilyRows(liveWindow.current.layout, viewport, liveWindow.current.pins);
    const moved = rows.length !== liveWindow.current.windowRows.length || rows.some((row, i) => row.key !== liveWindow.current.windowRows[i]?.key);
    if (changed || moved || !previous.viewport) setGeometry(changed ? next : { ...next, bodies: previous.bodies });
  }, [square, tileSize.width, tileSize.height, reserveProductSlot]);

  useLayoutEffect(() => { readWindow('commit'); });
  useEffect(() => {
    const pane = paneRef.current;
    if (!pane) return undefined;
    let frame = 0;
    let needsMeasure = false;
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; readWindow(needsMeasure ? 'measure' : 'scroll'); needsMeasure = false; });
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

  /** A photo moved into a folded product has no tile to focus; the product's own toggle stands for it. */
  const focusFoldedOwner = (photoId: string) => {
    const family = projection.families.find(candidate => candidate.photos.some(photo => photo.id === photoId));
    if (!photoIdCounts.has(photoId) || (document.activeElement !== null && document.activeElement !== document.body)) return;
    const group = family ? rowRefs.current.get(family.id) : sectionRef.current?.querySelector('[data-product-family-loose]');
    group?.querySelector<HTMLElement>('[data-product-group-toggle]')?.focus({ preventScroll: true });
  };
  // A page whose groups are all folded has no height to measure, and would wait for it before restoring its scroll.
  useEffect(() => { if (shownPhotos.length === 0 && photos.length > 0) onLayoutReadyRef.current?.(); }, [shownPhotos.length, photos.length]);
  const revealImplementation = useRef<ProductFamilyReveal>(() => undefined);
  revealImplementation.current = (id, block = 'nearest') => {
    if (!layout.photoRows.has(id)) {
      focusFoldedOwner(id);
      return;
    }
    pendingReveal.current = { id, block, projectId, origin: document.activeElement };
    setRevealPhotoId(id);
    readWindow();

  };
  const revealPhoto = useCallback<ProductFamilyReveal>((id, block) => revealImplementation.current(id, block), []);
  useImperativeHandle(focusPort, () => ({
    focusPhoto: (id, block) => {
      if (!layout.photoRows.has(id)) return false;
      revealPhoto(id, block);
      return true;
    },
    groups: () => sections.map(section => section.photos.map(photo => photo.id)),
    photosInBox: box => {
      const pane = paneRef.current;
      const body = sectionRef.current?.querySelector('[data-product-family-body]');
      if (!pane || !body) return [];
      // Every group's rows start at the same left edge; their tops are already in the pane's content coordinates.
      const left = body.getBoundingClientRect().left - pane.getBoundingClientRect().left - pane.clientLeft + pane.scrollLeft;
      return productFamilyPhotosInBox(layout, sections, { left, width: tileSize.width, gap: id => metrics.get(id)?.gap ?? 8 }, box);
    },
  }), [layout, metrics, revealPhoto, sections, tileSize.width]);
  useLayoutEffect(() => { consumedHit.current = null; }, [projectId]);
  useLayoutEffect(() => {
    if (hit === null || hit === consumedHit.current || layout.photoRows.has(hit) || !photoIdCounts.has(hit)) return;
    const family = projection.families.find(candidate => candidate.photos.some(photo => photo.id === hit));
    const section = family ? familySection(family.id) : LOOSE_SECTION;
    if (folded.has(section)) setFolded([section], false);
  }, [folded, hit, layout.photoRows, photoIdCounts, projection, setFolded]);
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
      if (replacement) replacement.focus({ preventScroll: true });
      else if (!layout.photoRows.has(focusedPhotoId)) {
        // The photo has left (a filter no longer shows it, or it was removed): the next one of its group takes its place.
        const next = nearestShownPhoto(shownGroups.current, focusedPhotoId, id => layout.photoRows.has(id));
        if (next) revealPhoto(next);
      }
    }
    shownGroups.current = sections.map(section => section.photos.map(photo => photo.id));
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

  // ── 4. Product Changes ─────────────────────────────────────────────────────────────────────────

  const writeProductFamilyUpdates = (updates: readonly DocumentProductFamilyUpdate[]) =>
    updates.length === 1
      ? setDocumentProductFamily(projectId, updates[0]!.refId, updates[0]!.productFamily)
      : setDocumentsProductFamily(projectId, updates);

  /** The first of these photos on the page: a product's hidden photos change with it, and cannot take focus. */
  const shownOf = (ids: readonly string[]): string | null => ids.find(id => photoIdCounts.has(id)) ?? ids[0] ?? null;

  const applyOverrides = async (
    updates: readonly DocumentProductFamilyUpdate[],
    restoreFocus: boolean | 'elsewhere',
    saved: string,
  ): Promise<boolean> => {
    if (unreadableRefusal !== null) setStatusNotice({ error: true, message: unreadableRefusal });
    if (unreadableRefusal !== null || working || savingRef.current || updates.length === 0) return false;
    const hadFocusInside = restoreFocus === 'elsewhere' ? false : restoreFocus || Boolean(document.activeElement && sectionRef.current?.contains(document.activeElement));
    savingRef.current = true;
    undonePhotoIdRef.current = null;
    setSaving(true);
    try {
      const result = await writeProductFamilyUpdates(updates);
      if (result.status === 'changed') {
        if (hadFocusInside) pendingFocusPhotoIdRef.current = shownOf(updates.map(update => update.refId).reverse());
        setLastChange(result.receipt ?? null);
        setStatusNotice({ error: false, message: saved });
        return true;
      }
      setStatusNotice({ error: true, message: COPY.failedCorrection });
    } catch {
      setStatusNotice({ error: true, message: COPY.failedCorrection });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
    return false;
  };

  const undoOverride = async (change: ProjectChange) => {
    const hadFocusInside = Boolean(document.activeElement && sectionRef.current?.contains(document.activeElement));
    savingRef.current = true;
    const focusId = shownOf(change.changes.map(({ id }) => id));
    undonePhotoIdRef.current = focusId;
    setSaving(true);
    try {
      const message = await undoProjectGridChange(change);
      if (hadFocusInside && focusId) pendingFocusPhotoIdRef.current = focusId;
      setStatusNotice({ error: false, message, undid: change });
    } catch {
      setStatusNotice({ error: true, message: COPY.failedCorrection });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };
  useImperativeHandle(undoPort, () => ({ undo: undoOverride }));

  // One reason feeds both a refused control's name and its tooltip (see refusedProjectControlCopy).
  const busyRefusal = unreadableRefusal ?? (working || saving ? PROJECT_BUSY_REFUSAL : null);
  const makeRefusal = methodsRefusal ?? (working ? PROJECT_BUSY_REFUSAL : null);
  // Refused while working for the same reason the tile tick boxes are disabled then.
  const selectRefusal = working ? PROJECT_BUSY_REFUSAL : null;
  const renderSelectGroup = (groupKey: string, groupLabel: string, groupPhotos: readonly LibraryDocumentRef[]) => {
    if (!onSelectGroup || groupPhotos.length === 0) return null;
    const allSelected = groupPhotos.every(photo => selectedIds.has(photo.id));
    const name = allSelected ? COPY.deselectGroupLabel(groupLabel) : COPY.selectGroupLabel(groupLabel);
    return (
      <Tooltip content={selectRefusal ?? name} side="top">
        <button
          aria-disabled={selectRefusal !== null || undefined}
          aria-label={refusedProjectControlName(name, selectRefusal)}
          className={BUTTON_GHOST}
          data-product-family-select-all={groupKey}
          onClick={() => {
            if (selectRefusal === null) onSelectGroup(groupPhotos, !allSelected);
          }}
          type="button"
        >
          {allSelected ? COPY.deselectAll : COPY.selectAll}
        </button>
      </Tooltip>
    );
  };

  const pairLoosePhotos = async (draggedIds: readonly string[], anchor: LibraryDocumentRef, restoreFocus = false) => {
    if (working || draggedIds.length === 0 || draggedIds.includes(anchor.id)) return;
    const target: LibraryProductFamilyOverride = { kind: 'family', ...productForPair(anchor, draggedIds, projectDocuments()) };
    // A photo left alone in its product still stores that product: joining it again writes only the dragged photos.
    const joining = anchor.productFamily?.kind === 'family' && anchor.productFamily.id === target.id ? draggedIds : [anchor.id, ...draggedIds];
    await applyOverrides(joining.map(refId => ({ refId, productFamily: target })), restoreFocus, COPY.movedTo(draggedIds.length, target.label));
  };

  const [allFindings, setAllFindings] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  /** The photos an action on this photo moves: the whole selection when it is part of one, else only itself. */
  const movingWith = (photoId: string): readonly string[] => {
    if (!selectedIds.has(photoId) || selectedIds.size < 2) return [photoId];
    const ids = new Set(orderedPhotos.filter(photo => selectedIds.has(photo.id)).map(photo => photo.id));
    return ids.size > 1 ? [...ids] : [photoId];
  };
  /** A product left with one photo is no longer one unless it is on the product list, and that photo goes to Not grouped: the line says why it moved. */
  const movedLine = (line: string, moving: readonly string[], targetId?: string): string => [line, ...projection.families
    .filter(family => family.id !== targetId && !family.listed && family.memberIds.filter(id => !moving.includes(id)).length === 1)
    .map(family => COPY.lastPhotoLeft(family.label))].join(' ');
  /**
   * Moves photos to a product, or out of every product with null, skipping those already there. Only the moved photos
   * are written: the ones left behind keep their product because grouping still counts the moved ones as its evidence.
   */
  const movePhotos = (ids: readonly string[], target: ProductFamilyGroup | null, restoreFocus = false, mergedFrom?: string) => {
    const there = new Set(target ? target.memberIds : projection.loose.map(photo => photo.id));
    const moving = ids.filter(id => !there.has(id));
    const productFamily: LibraryProductFamilyOverride = target ? { kind: 'family', id: target.storedId, label: target.label } : { kind: 'loose' };
    // A product found by shape alone is named after one of its photos, and would strand the moved ones if that photo
    // left the project. A move into it stores it on all of them, before the moved photos, which take focus.
    const staying = target?.storedId.startsWith(SHAPE_FAMILY_PREFIX) && moving.length > 0
      ? projectDocuments().filter(photo => there.has(photo.id) && !isProductFamilyOverride(photo.productFamily)).map(photo => photo.id) : [];
    return applyOverrides([...staying, ...moving].map(refId => ({ refId, productFamily })), restoreFocus,
      movedLine(!target ? COPY.ungrouped(moving.length)
        : mergedFrom !== undefined ? COPY.merged(mergedFrom, moving.length, target.label) : COPY.movedTo(moving.length, target.label), moving, target?.id));
  };
  const projectDocuments = () => useLibraryStore.getState().projects.find(entry => entry.id === projectId)?.documents ?? projectPhotos;
  const makeProduct = async (ids: readonly string[]) => {
    const wanted = new Set(ids);
    const moving = orderedPhotos.filter(photo => wanted.has(photo.id));
    if (moving.length < 2) return;
    const taken = new Set(projection.families.map(family => family.id));
    for (const { productFamily } of projectDocuments()) if (productFamily?.kind === 'family') taken.add(productFamily.id);
    const product = newProductForPhotos(moving, taken, new Set(projection.families.map(family => family.label)));
    // The new product's name field takes focus, so the photo that moved must not.
    if (await applyOverrides(moving.map(photo => ({ refId: photo.id, productFamily: { kind: 'family', ...product } })), 'elsewhere',
      movedLine(COPY.movedTo(moving.length, product.label), moving.map(photo => photo.id)))) setRenamingId(product.id);
  };
  const renameProduct = (family: ProductFamilyGroup, label: string) => {
    if (working || savingRef.current) {
      setStatusNotice({ error: true, message: COPY.failedCorrection });
      return;
    }
    void applyOverrides(family.memberIds.map(refId => ({ refId, productFamily: { kind: 'family', id: family.id, label } })), 'elsewhere', COPY.renamed(label));
  };
  /** Of these photos, the ones a person placed. */
  const placedByHand = (ids: readonly string[]) => ids.filter(id => isProductFamilyOverride(documentsById.get(id)?.productFamily));
  const groupAutomatically = (ids: readonly string[]) => {
    const placed = placedByHand(ids);
    return applyOverrides(placed.map(refId => ({ refId, productFamily: null })), true, COPY.automaticAgain(placed.length));
  };
  const beginDrag = (event: DragEvent, ids: readonly string[], refId: string) => {
    event.stopPropagation();
    startDrag();
    dragIdsRef.current = ids;
    setLifted(new Set(ids));
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData(FAMILY_DRAG_MIME, JSON.stringify({ projectId, refId }));
    showDragCount(event, ids.length);
  };
  const beginPhotoDrag = (event: DragEvent, photoId: string) => {
    const ids = movingWith(photoId);
    beginDrag(event, ids, photoId);
    setDragPhotoId(photoId);
    if (ids.length < 2) return;
    const floating = paneRef.current?.querySelector<HTMLElement>('[data-project-selection-floating]')?.offsetHeight ?? 0;
    setNewProductDrop({ count: ids.length, bottom: floating > 0 ? floating + 24 : 16 });
  };
  /** What a drop carries. A drag begun in another window of this project names only its pressed photo. */
  const droppedIds = (event: DragEvent): readonly string[] => {
    const id = readDraggedPhotoId(event, projectId);
    return id === null ? [] : dragIdsRef.current.includes(id) ? dragIdsRef.current : [id];
  };
  const dragWouldMove = (memberIds: readonly string[]) => {
    if (dragIdsRef.current.length === 0) return true;
    const there = new Set(memberIds);
    return dragIdsRef.current.some(id => !there.has(id));
  };
  const allFolded = projection.families.length > 0 && projection.families.every(family => folded.has(familySection(family.id)));
  const [noticeTop, setNoticeTop] = useState(0);
  useLayoutEffect(() => {
    // Under the page's sticky header, wherever the grid is scrolled: a move far down the page still shows its Undo.
    const header = statusNotice ? sectionRef.current?.closest('[data-project-detail]')?.querySelector<HTMLElement>('[data-project-sticky-top]') : null;
    if (header) setNoticeTop(header.offsetHeight + (Number.parseFloat(getComputedStyle(header).top) || 0));
  }, [statusNotice]);

  // ── 5. Tiles ───────────────────────────────────────────────────────────────────────────────────

  const onTileKeyDown = (event: KeyboardEvent<HTMLButtonElement>, photo: LibraryDocumentRef) => {
    const key = event.key;
    if ((working && !(isGridReviewKey(key) && savingMarks?.())) || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }
    if (key === 'ArrowLeft' || key === 'ArrowUp' || key === 'ArrowRight' || key === 'ArrowDown' || key === 'Home' || key === 'End') {
      event.preventDefault();
      event.stopPropagation();
      const nextId = productFamilyArrowTarget(layout, shownPhotos, photo.id, key);
      const next = nextId === null ? undefined : shownPhotos.find(candidate => candidate.id === nextId);
      if (!next) return;
      revealPhoto(next.id);
      onMoveSelection?.(next, event.shiftKey ? photo.id : null, shownPhotos);
      return;
    }
    if (key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      if (selectionMode) onToggleCheckPhoto(photo, false, shownPhotos);
      else onQuickLookPhoto(photo);
    } else if (key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      if (photo.source.kind !== 'placeholder') onOpenPhoto(photo, event.currentTarget, true);
    } else if (key === 'F2') {
      event.preventDefault();
      event.stopPropagation();
      onRenamePhoto(photo);
    } else if ((key === 'i' || key === 'I') && onInfoPhoto) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) onInfoPhoto(photo);
    } else if (key === 'g' || key === 'G') {
      event.preventDefault();
      event.stopPropagation();
      const ids = movingWith(photo.id);
      if (ids.length > 1) void makeProduct(ids);
      else setStatusNotice({ error: true, message: COPY.newProductNeedsTwo });
    } else if (/^[0-5]$/u.test(key) && onRatePhoto) {
      event.preventDefault();
      event.stopPropagation();
      onRatePhoto(photo, key === '0' ? null : Number(key));
    } else if ((key === 'p' || key === 'P' || key === 'x' || key === 'X' || key === 'u' || key === 'U') && onFlagPhoto) {
      event.preventDefault();
      event.stopPropagation();
      const lower = key.toLowerCase();
      onFlagPhoto(photo, lower === 'p' ? 'pick' : lower === 'x' ? 'reject' : null);
    }
  };

  /** Where a photo, or the selection it is part of, can go: the same rows in its More menu and its right-click menu. */
  const moveMenu = (photo: LibraryDocumentRef, owningFamilyId: string | null): PhotoMoveMenu | null => {
    const moving = movingWith(photo.id);
    const many = moving.length > 1;
    const rows: PhotoMoveMenu['rows'][number][] = [];
    if (many) rows.push({ key: 'new', label: COPY.newProduct, keys: 'G', afterClose: true, run: () => void tileHost.current.makeProduct(moving) });
    if (projection.families.some(family => family.memberIds.some(id => moving.includes(id)))) rows.push({ key: 'loose', label: COPY.moveToLoose, run: () => void tileHost.current.movePhotos(moving, null, true) });
    for (const target of projection.families) {
      if (moving.every(id => target.memberIds.includes(id))) continue;
      rows.push({ key: `family:${target.id}`, label: COPY.moveToFamily(target.label), run: () => void tileHost.current.movePhotos(moving, target, true) });
    }
    if (owningFamilyId === null && !many) {
      for (const other of projection.loose.filter(candidate => candidate.id !== photo.id).slice(0, 12)) {
        rows.push({ key: `photo:${other.id}`, label: COPY.newFamilyWith(other.title), run: () => void tileHost.current.pairLoosePhotos([photo.id], other, true) });
      }
    }
    return rows.length > 0 ? { label: many ? COPY.moveManyTo(moving.length) : COPY.moveTo, rows } : null;
  };

  const tileHost = useRef({
    shownPhotos, contextPhotoId, onActivatePhoto, onOpenPhoto, onToggleCheckPhoto, onRenamePhoto, onQuickLookPhoto, onInfoPhoto,
    onTileKeyDown, beginPhotoDrag, droppedIds, pairLoosePhotos, movePhotos, makeProduct, groupAutomatically, moveMenu,
  });
  tileHost.current = {
    shownPhotos, contextPhotoId, onActivatePhoto, onOpenPhoto, onToggleCheckPhoto, onRenamePhoto, onQuickLookPhoto, onInfoPhoto,
    onTileKeyDown, beginPhotoDrag, droppedIds, pairLoosePhotos, movePhotos, makeProduct, groupAutomatically, moveMenu,
  };
  const shared = useMemo(
    () => ({ projectId, working, saving, selectionMode, square, reserveProductSlot, width: tileSize.width, height: tileSize.height }),
    [projectId, working, saving, selectionMode, square, reserveProductSlot, tileSize.width, tileSize.height],
  );
  const renderVariantTile = ({ photo, owningFamilyId, cellId, column, top, left, selected, lookState, fixKind, nameNumber, tabStop, lifted: inHand, moveTargets, menuSelection }: FamilyTile) => {
    const productLabel = projectPhotoProductLabel(photo);
    const isPlaceholder = photo.source.kind === 'placeholder';
    const rating = documentRating(photo);
    const flag = documentFlag(photo);
    const flagLabel = flagBadge(photo);
    const hasOverride = isProductFamilyOverride(photo.productFamily);
    const moving = menuSelection ? movingWith(photo.id) : [photo.id];
    const many = moving.length > 1;
    const moves = moveTargets ? moveMenu(photo, owningFamilyId) : null;
    const hasGroupingItems = owningFamilyId !== null || moves !== null || hasOverride;
    const accessoryTabIndex = tabStop ? undefined : -1;

    return (
      <ProjectPhotoHostMenu host={photoMenu ?? noPhotoMenu} photo={photo} working={working} moves={() => tileHost.current.moveMenu(photo, owningFamilyId)}
        opener={() => contextOwner.current?.node.querySelector<HTMLButtonElement>('[data-project-photo-target]') ?? null}>
      <div
        className={
          'group absolute flex shrink-0 flex-col rounded bg-panel transition-colors duration-150 ease-pro hover:bg-panel-raised data-[state=open]:bg-panel-raised data-[state=open]:outline data-[state=open]:outline-1 data-[state=open]:outline-secondary '
          + (selected ? 'bg-accent-surface ring-2 ring-accent hover:bg-accent-surface' : '') + (inHand ? ' opacity-50' : '')
        }
        data-product-family-lifted={inHand ? 'true' : undefined}
        aria-colindex={column + 1}
        id={cellId}
        role="gridcell"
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
          if (tileHost.current.contextPhotoId === photo.id && contextOwner.current?.node.dataset.state !== 'open') setContextPhotoId(null);
        }}
        onPointerCancel={() => {
          if (tileHost.current.contextPhotoId === photo.id && contextOwner.current?.node.dataset.state !== 'open') setContextPhotoId(null);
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
        onDragOver={owningFamilyId === null ? event => {
          if (!isFamilyDrag(event)) return;
          event.preventDefault();
          event.stopPropagation();
          const joins = !dragIdsRef.current.includes(photo.id);
          event.dataTransfer.dropEffect = joins ? 'move' : 'none';
          setDropTargetId(joins ? `pair:${photo.id}` : stay(LOOSE_SECTION));
          if (joins) setDropPinPhotoId(photo.id);
        } : undefined}
        onDragStart={event => {
          if (working) {
            event.preventDefault();
            return;
          }
          tileHost.current.beginPhotoDrag(event, photo.id);
        }}
        onDrop={owningFamilyId === null ? event => {
          if (!isFamilyDrag(event)) return;
          event.preventDefault();
          event.stopPropagation();
          setDropTargetId(null);
          void tileHost.current.pairLoosePhotos(tileHost.current.droppedIds(event), photo);
        } : undefined}
        style={{ width: tileSize.width, top, left }}
      >
        <div
          className={'relative w-full overflow-hidden rounded-t ' + (square ? '' : 'p-1')}
          style={{ height: square ? undefined : tileSize.height, aspectRatio: square ? '1 / 1' : undefined }}
        >
          <button
            aria-disabled={working || undefined}
            aria-label={projectTileSpokenName(photo, { nameNumber, lookState, fixKind })}
            aria-pressed={selected}
            className={'focus-ring focus-ring-overlay absolute h-full w-full ' + (square ? 'inset-0' : 'inset-0 p-1')}
            data-project-photo-target={photo.id}
            onClick={event => tileHost.current.onActivatePhoto(photo, event, tileHost.current.shownPhotos)}
            onDoubleClick={event => { if (!working && !isPlaceholder) tileHost.current.onOpenPhoto(photo, event.currentTarget); }}
            onKeyDown={event => tileHost.current.onTileKeyDown(event, photo)}
            tabIndex={tabStop ? 0 : -1}
            type="button"
          >
            <div className={rejectDimClass(flag, selected)}><ProjectGridThumbnail photo={photo} preview={null} projectId={projectId} square={square} /></div>
          </button>
          {selectionMode ? (
            <Checkbox
              aria-label={PROJECT_DOCUMENT_SELECTION_COPY.checkbox(photo.title)}
              checked={selected}
              className="on-photo-check absolute left-1.5 top-1.5 z-10"
              disabled={working}
              label=""
              onChange={event => tileHost.current.onToggleCheckPhoto(photo, (event.nativeEvent as globalThis.MouseEvent).shiftKey, tileHost.current.shownPhotos)}
              rowClassName="min-h-4"
              tabIndex={accessoryTabIndex}
            />
          ) : null}
          {flagLabel ? (
            <ProjectFlagBadge flag={flag} label={flagLabel} />
          ) : null}
          {rating !== null ? (
            <span
              className="pointer-events-none numeric absolute bottom-1.5 left-1.5 rounded-full bg-panel-raised px-2 py-0.5 text-[11px] font-medium text-secondary shadow-sm"
              data-project-doc-rating-badge={rating.toString()}
            >
              <span aria-hidden="true">{rating}★</span>
              <span className="sr-only">{ratingLabel(photo)}</span>
            </span>
          ) : null}
        </div>
        <ProjectGridTileFooter photo={photo} hideVersion={lookState === 'kept'} showProductSlot={reserveProductSlot} lookState={lookState} fixKind={fixKind} tabIndex={accessoryTabIndex}
          onRename={working ? undefined : () => tileHost.current.onRenamePhoto(photo)}>
          {/* While a correction saves, the trigger keeps focus and refuses to open; a closed menu cannot save twice. */}
          <DropdownMenu.Root modal={false} open={moveTargets !== null} onOpenChange={open => setMenuPhotoId(open && !saving ? photo.id : null)}>
            <Tooltip content={PROJECT_GRID_COPY.details(photo.title)} side="top">
              <DropdownMenu.Trigger asChild>
                <button
                  aria-disabled={(saving && !working) || undefined}
                  aria-label={PROJECT_GRID_COPY.details(photo.title)}
                  className="btn btn-hit btn-ghost focus-ring mo-press inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary [@media(pointer:coarse)]:h-8 [@media(pointer:coarse)]:w-8"
                  data-product-family-menu={photo.id}
                  disabled={working}
                  tabIndex={accessoryTabIndex}
                  type="button"
                >
                  <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
                </button>
              </DropdownMenu.Trigger>
            </Tooltip>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                {...MENU_PLACEMENT}
                className={'min-w-[200px] ' + MENU_SURFACE_CLASS}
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
                  const productIds = newProductIds.current;
                  newProductIds.current = null;
                  if (productIds) {
                    // Saved only once the menu is gone: its focus return would close the new product's name field.
                    event.preventDefault();
                    void tileHost.current.makeProduct(productIds);
                    return;
                  }
                  const action = menuAction.current;
                  if (action?.photoId !== photo.id) return;
                  menuAction.current = null;
                  if (action.kind === 'rename') {
                    event.preventDefault();
                    tileHost.current.onRenamePhoto(photo);
                  } else if (action.kind === 'quickLook') {
                    // Opened once the menu is gone: the closing menu would take focus back behind the dialog.
                    event.preventDefault();
                    tileHost.current.onQuickLookPhoto(photo);
                  } else {
                    const opener = [...(sectionRef.current?.querySelectorAll<HTMLButtonElement>('[data-project-photo-target]') ?? [])]
                      .find(node => node.dataset.projectPhotoTarget === photo.id);
                    if (!opener) return;
                    // Restore focus before the switch starts watching for departure from its opener.
                    event.preventDefault();
                    opener.focus({ preventScroll: true });
                    tileHost.current.onOpenPhoto(photo, opener);
                  }
                }}
                sideOffset={4}
              >
                <DropdownMenu.Label className="break-words px-2 py-1 text-[11px] text-secondary">
                  {productLabel ? PROJECT_GRID_COPY.photoIdentity(photo.title, productLabel) : photo.title}
                </DropdownMenu.Label>
                <MenuReasonTip reason={isPlaceholder ? PROJECT_PLACEHOLDER_REFUSAL : null} side="left"><DropdownMenu.Item
                  className={MENU_ROW_CLASS}
                  aria-label={isPlaceholder ? `${PROJECT_OPEN_SESSION_COPY.savedSource}, unavailable: ${PROJECT_PLACEHOLDER_REFUSAL}` : undefined}
                  onSelect={event => {
                    if (isPlaceholder) event.preventDefault();
                    else menuAction.current = { photoId: photo.id, kind: 'open' };
                  }}
                  {...(isPlaceholder ? REFUSED_ROW_PROPS : {})}
                >
                  <span className={MENU_ROW_DIM_CLASS}>{PROJECT_OPEN_SESSION_COPY.savedSource}</span>
                </DropdownMenu.Item></MenuReasonTip>
                <DropdownMenu.Item
                  className={MENU_ROW_CLASS}
                  onSelect={() => { menuAction.current = { photoId: photo.id, kind: 'quickLook' }; }}
                >
                  {PROJECT_GRID_COPY.quickLook}
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  className={MENU_ROW_CLASS}
                  onSelect={() => { menuAction.current = { photoId: photo.id, kind: 'rename' }; }}
                >
                  {PROJECT_GRID_COPY.renameOne}
                </DropdownMenu.Item>
                {onInfoPhoto ? (
                  <DropdownMenu.Item className={MENU_ROW_CLASS} onSelect={() => tileHost.current.onInfoPhoto?.(photo)}>
                    {PROJECT_GRID_COPY.menu.info}
                  </DropdownMenu.Item>
                ) : null}
                {hasGroupingItems ? (
                  <>
                    <DropdownMenu.Separator className={MENU_SEPARATOR_CLASS} />
                    {owningFamilyId && !many ? (
                      <DropdownMenu.Item
                        className={MENU_ROW_CLASS}
                        data-product-family-pull-out={photo.id}
                        onSelect={() => void tileHost.current.movePhotos([photo.id], null, true)}
                      >
                        {COPY.notThisProduct}
                      </DropdownMenu.Item>
                    ) : null}
                    {moves ? (
                      <MoveSubmenu label={moves.label} photoId={photo.id}>
                        {moves.rows.map(row => (
                          <DropdownMenu.Item
                            className={MENU_ROW_CLASS}
                            key={row.key}
                            {...(row.key === 'new' ? { 'data-product-family-new': photo.id } : {})}
                            onSelect={() => { if (row.afterClose) newProductIds.current = moving; else row.run(); }}
                          >
                            <span className="min-w-0 truncate">{row.label}</span>
                            {row.keys ? <MenuKeys keys={row.keys} /> : null}
                          </DropdownMenu.Item>
                        ))}
                      </MoveSubmenu>
                    ) : null}
                    {hasOverride ? (
                      <DropdownMenu.Item
                        className={MENU_ROW_CLASS}
                        data-product-family-auto-item={photo.id}
                        onSelect={() => void tileHost.current.groupAutomatically(moving)}
                      >
                        {many ? COPY.groupManyAutomatically(moving.length) : COPY.groupAutomatically}
                      </DropdownMenu.Item>
                    ) : null}
                  </>
                ) : null}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </ProjectGridTileFooter>
      </div>
      </ProjectPhotoHostMenu>
    );
  };
  const drawTile = useRef(renderVariantTile);
  drawTile.current = renderVariantTile;

  // ── 6. Rows and Groups ─────────────────────────────────────────────────────────────────────────

  const gridId = useId();
  /**
   * Each open section's place, row count and widest row. A folded section has no rows, and so no grid. The place is
   * counted over folded sections too: a cell id that changed when another product folded would redraw every tile.
   */
  const gridShapes = useMemo(() => {
    const shapes = new Map<string, { place: number; rows: number; columns: number }>();
    const places = new Map(sections.map((section, index) => [section.id, index]));
    for (const row of layout.rows) {
      const shape = shapes.get(row.sectionId);
      if (shape) shape.rows += 1;
      else shapes.set(row.sectionId, { place: places.get(row.sectionId) ?? 0, rows: 1, columns: row.end - row.start });
    }
    return shapes;
  }, [layout, sections]);
  const renderRows = (id: string, members: readonly LibraryDocumentRef[], familyId: string | null, label: string) => {
    const shape = gridShapes.get(id);
    const sectionGridId = `${gridId}-${(shape?.place ?? 0).toString()}`;
    return (
    <div {...(shape ? { role: 'grid', 'aria-label': label, 'aria-rowcount': shape.rows, 'aria-colcount': shape.columns } : {})}
      data-product-family-body={id} className="relative gap-2" style={{ height: layout.heights.get(id) ?? 0, overflowAnchor: 'none' }}>
      {shape ? windowRowsBySection.get(id)?.map(row => (
        <ProjectGridRow end={row.end} gridId={sectionGridId} key={row.key} row={Math.floor(row.start / shape.columns)} start={row.start} />
      )) : null}
      {windowRowsBySection.get(id)?.flatMap(row =>
        members.slice(row.start, row.end).map((photo, column) => (
          <ProductFamilyTile
            cellId={projectGridCellId(sectionGridId, row.start + column)}
            column={column}
            draw={drawTile}
            fixKind={fixKinds?.get(photo.id)}
            nameNumber={nameNumbers?.get(photo.id)}
            key={photo.id}
            left={column * (tileSize.width + (metrics.get(id)?.gap ?? 8))}
            lifted={lifted.has(photo.id)}
            lookState={lookStates?.get(photo.id) ?? 'none'}
            menuSelection={menuPhotoId === photo.id ? selectedIds : null}
            moveTargets={menuPhotoId === photo.id ? projection : null}
            owningFamilyId={familyId}
            photo={photo}
            selected={selectedIds.has(photo.id)}
            shared={shared}
            tabStop={photo.id === tabStopId}
            top={row.offset}
          />
        )),
      )}
      {members.map((photo, index) => {
        if (familyId !== null || dropTargetId !== `pair:${photo.id}`) return null;
        const row = layout.photoRows.get(photo.id)?.find(candidate => candidate.sectionId === id);
        return row ? (
          <div
            className="pointer-events-none absolute z-10 flex items-center justify-center rounded ring-2 ring-accent"
            data-product-family-pair-target={photo.id}
            key={`pair:${photo.id}`}
            style={{ width: tileSize.width, height: row.height, top: row.offset, left: (index - row.start) * (tileSize.width + (metrics.get(id)?.gap ?? 8)) }}
          >
            <span className="rounded bg-elevated px-2 py-1 text-[11px] font-medium text-primary">{COPY.dropOnPhoto}</span>
          </div>
        ) : null;
      })}
    </div>
    );
  };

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
        // Between the groups a drop does nothing, so the pointer says so.
        event.dataTransfer.dropEffect = 'none';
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
          {COPY.summary(projection.families.length, familyPhotoCount, projection.loose.length, photos.length < projectPhotos.length, emptyProducts)}
        </p>
        {scanProgress ? (
          <ProgressStatus className="numeric text-[11px] text-secondary" data-project-families-scanning="true" phase="scanning"
            done={scanProgress.done} total={scanProgress.total} text={COPY.scanning(scanProgress.done, scanProgress.total)} />
        ) : null}
        {projection.families.length > 1 ? (
          <button className={BUTTON_GHOST} data-product-groups-fold-all="" type="button"
            onClick={() => setFolded(projection.families.map(family => familySection(family.id)), !allFolded)}>
            {allFolded ? COPY.expandProducts : COPY.collapseProducts}
          </button>
        ) : null}
      </div>

      {shownNotice ? (
        <div
          className="sticky z-10 flex flex-wrap items-center gap-2 rounded bg-panel px-2.5 py-1.5 text-[12px] text-secondary"
          data-product-family-notice="true"
          style={{ top: noticeTop }}
        >
          <p role={shownNotice.error ? 'alert' : 'status'}>{shownNotice.message}</p>
          {!shownNotice.error && undoable ? (
            <Tooltip content={busyRefusal} side="top">
              <ProjectUndoButton
                aria-label={refusedProjectControlName(COPY.undo, busyRefusal)}
                busy={busyRefusal !== null}
                className="btn btn-quiet focus-ring mo-press inline-flex min-h-7 items-center rounded bg-button-fill px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
                data-product-family-undo="true"
                onFocusLost={() => { if (undonePhotoIdRef.current) revealPhoto(undonePhotoIdRef.current); else onUndoFocusLost(); }}
                onUndo={() => onUndo(undoable)}
              >
                {COPY.undo}
              </ProjectUndoButton>
            </Tooltip>
          ) : null}
        </div>
      ) : null}

      {projection.flaggedFamilies.length > 0 ? (
        <section
          aria-labelledby="project-families-framing-finding"
          className="rounded bg-warn-surface px-3 py-2.5"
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
            {(allFindings ? projection.flaggedFamilies : projection.flaggedFamilies.slice(0, FINDINGS_SHOWN)).map(family => (
              <li
                data-project-families-finding-item={family.id}
                key={family.id}
              >
                <button
                  aria-label={COPY.jumpToFamilyLabel(family.label)}
                  className="btn btn-quiet focus-ring mo-press inline-flex min-h-7 items-center gap-1.5 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
                  onClick={() => {
                    const row = rowRefs.current.get(family.id);
                    setFolded([familySection(family.id)], false);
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
            {projection.flaggedFamilies.length > FINDINGS_SHOWN ? (
              <li>
                <button aria-expanded={allFindings} className={BUTTON_GHOST} data-project-families-finding-all="" onClick={() => setAllFindings(!allFindings)} type="button">
                  {allFindings ? COPY.fewerFindings : COPY.allFindings(projection.flaggedFamilies.length)}
                </button>
              </li>
            ) : null}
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
          const isFolded = folded.has(familySection(family.id));
          const states = productGroupStates(family.photos, lookStates);
          const byHand = placedByHand(family.memberIds).length > 0;
          const canMakeConsistent = consistentPhotos.length >= 3;
          return (
            <section
              aria-label={family.label}
              className={
                'rounded p-3 transition-colors duration-150 ease-pro '
                + (isDropTarget ? 'bg-accent-surface ring-1 ring-accent' : 'bg-input')
              }
              data-product-family-framed-differently={finding ? 'true' : undefined}
              data-product-family-row={family.id}
              key={family.id}
              onDragLeave={event => {
                if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) && (dropTargetId === family.id || dropTargetId === stay(family.id))) {
                  setDropTargetId(null);
                }
              }}
              onDragOver={event => {
                if (!isFamilyDrag(event)) return;
                event.preventDefault();
                event.stopPropagation();
                if (!dragWouldMove(family.memberIds)) {
                  event.dataTransfer.dropEffect = 'none';
                  setDropTargetId(stay(family.id));
                  return;
                }
                event.dataTransfer.dropEffect = 'move';
                if (dropTargetId !== family.id) setDropTargetId(family.id);
                setDropPinPhotoId((event.target as HTMLElement).closest<HTMLElement>('[data-product-family-tile]')?.dataset.productFamilyTile ?? family.photos[0]?.id ?? null);
              }}
              onDrop={event => {
                if (!isFamilyDrag(event)) return;
                event.preventDefault();
                event.stopPropagation();
                setDropTargetId(null);
                void movePhotos(droppedIds(event), family);
              }}
              ref={node => {
                if (node) rowRefs.current.set(family.id, node);
                else rowRefs.current.delete(family.id);
              }}
            >
              <div
                className={`flex flex-wrap items-center justify-between gap-2 ${working || saving ? '' : 'cursor-grab'} ${isFolded ? '' : 'mb-2.5'}`}
                data-product-group-header={family.id}
                draggable={!working && !saving && unreadableRefusal === null && renamingId !== family.id}
                onDragEnd={flushDrag}
                onDragStart={event => beginDrag(event, family.memberIds, family.photos[0]!.id)}
              >
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <ProductGroupToggle collapsed={isFolded} label={family.label} onToggle={() => setFolded([familySection(family.id)], !isFolded)} />
                  {isFolded ? (
                    <span aria-hidden="true" className="relative h-7 w-7 shrink-0 overflow-hidden rounded bg-inset">
                      <ProjectGridThumbnail photo={family.photos[0]!} preview={null} projectId={projectId} square />
                    </span>
                  ) : null}
                  <ProductGroupName
                    editing={renamingId === family.id}
                    label={family.label}
                    onDone={() => setRenamingId(current => current === family.id ? null : current)}
                    onEdit={() => setRenamingId(family.id)}
                    onRename={name => renameProduct(family, name)}
                    refusal={busyRefusal}
                  />
                  <span className="numeric text-[11px] text-secondary">{COPY.productPhotos(family.photos.length, family.memberIds.length)}</span>
                  {states ? <span className="numeric text-[11px] text-secondary" data-product-group-states={family.id}>{states}</span> : null}
                  {finding ? (
                    <span
                      className="inline-flex items-center gap-1 rounded bg-warn-surface px-2 py-0.5 text-[11px] font-medium text-primary"
                      data-product-family-finding={family.id}
                    >
                      <AlertTriangle aria-hidden="true" className="h-3 w-3 shrink-0 text-warn" />
                      {finding.summary}
                    </span>
                  ) : null}
                </div>
                <div className="flex items-center gap-2">
                  {isDropTarget || dropTargetId === stay(family.id) ? (
                    <span className={'text-[11px] ' + (isDropTarget ? 'text-primary' : 'text-secondary')} data-product-family-drop-hint="">
                      {isDropTarget ? COPY.dropOnFamilyHint : COPY.alreadyInFamily}
                    </span>
                  ) : null}
                  {renderSelectGroup(family.id, family.label, family.photos)}
                  {canMakeConsistent ? (
                    <Tooltip content={makeRefusal ?? COPY.makeFamilyConsistentLabel(family.label)} side="top">
                      <button
                        aria-disabled={makeRefusal !== null || undefined}
                        aria-label={refusedProjectControlName(COPY.makeFamilyConsistentLabel(family.label), makeRefusal)}
                        className="btn btn-quiet focus-ring mo-press inline-flex min-h-7 items-center rounded bg-button-fill px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
                        data-product-family-make-consistent={family.id}
                        onClick={event => {
                          if (makeRefusal === null) onMakeFamilyConsistent(consistentPhotos, event.currentTarget);
                        }}
                        type="button"
                      >
                        {COPY.makeConsistent}
                      </button>
                    </Tooltip>
                  ) : null}
                  <ProductGroupMenu
                    family={family}
                    offerAutomatic={byHand}
                    onAutomatic={() => void groupAutomatically(family.memberIds)}
                    onMerge={target => void movePhotos(family.memberIds, target, true, family.label)}
                    onRename={() => setRenamingId(family.id)}
                    onUngroup={() => void movePhotos(family.memberIds, null, true)}
                    others={projection.families.filter(candidate => candidate.id !== family.id)}
                    refusal={busyRefusal}
                  />
                </div>
              </div>
              {renderRows(familySection(family.id), isFolded ? [] : family.photos, family.id, family.label)}
            </section>
          );
        })}

        {projection.loose.length > 0 || projection.families.length > 0 ? (
          <section
            aria-label={COPY.looseTitle}
            className={
              'rounded p-3 transition-colors duration-150 ease-pro '
              + (dropTargetId === 'loose' ? 'bg-accent-surface ring-1 ring-accent' : 'bg-input')
            }
            data-product-family-loose="true"
            onDragLeave={event => {
              if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) && (dropTargetId === 'loose' || dropTargetId === stay(LOOSE_SECTION))) {
                setDropTargetId(null);
              }
            }}
            onDragOver={event => {
              if (!isFamilyDrag(event)) return;
              event.preventDefault();
              event.stopPropagation();
              if (!dragWouldMove(projection.loose.map(photo => photo.id))) {
                event.dataTransfer.dropEffect = 'none';
                setDropTargetId(stay(LOOSE_SECTION));
                return;
              }
              event.dataTransfer.dropEffect = 'move';
              if (dropTargetId !== 'loose') setDropTargetId('loose');
              setDropPinPhotoId((event.target as HTMLElement).closest<HTMLElement>('[data-product-family-tile]')?.dataset.productFamilyTile ?? projection.loose[0]?.id ?? null);
            }}
            onDrop={event => {
              if (!isFamilyDrag(event)) return;
              event.preventDefault();
              event.stopPropagation();
              setDropTargetId(null);
              void movePhotos(droppedIds(event), null);
            }}
          >
            <div className={`flex flex-wrap items-center justify-between gap-2 ${folded.has(LOOSE_SECTION) ? '' : 'mb-2.5'}`}>
              <div className="flex items-center gap-2">
                {projection.loose.length > 0 ? (
                  <ProductGroupToggle collapsed={folded.has(LOOSE_SECTION)} label={COPY.looseTitle}
                    onToggle={() => setFolded([LOOSE_SECTION], !folded.has(LOOSE_SECTION))} />
                ) : null}
                <h3 className="text-[13px] font-semibold text-primary">{COPY.looseTitle}</h3>
                <span className="numeric text-[11px] text-secondary">{countNoun(projection.loose.length, 'photo')}</span>
              </div>
              <div className="flex min-w-0 items-center gap-2">
                <p className="text-[11px] text-secondary">
                  {dropTargetId === 'loose'
                    ? COPY.dropOnLooseHint
                    : dropTargetId === stay(LOOSE_SECTION) ? COPY.alreadyLoose
                    : projection.families.length === 0
                      ? projection.loose.length > 1 ? COPY.looseEmptyHint : null
                      : COPY.looseHint}
                </p>
                {renderSelectGroup('loose', COPY.looseTitle, projection.loose)}
              </div>
            </div>
            {projection.loose.length > 0 ? (
              renderRows(LOOSE_SECTION, folded.has(LOOSE_SECTION) ? [] : projection.loose, null, COPY.looseTitle)
            ) : null}
          </section>
        ) : null}

        {newProductDrop ? (
          <div
            className={'sticky z-20 flex min-h-12 items-center justify-center rounded border border-dashed px-3 text-[12px] font-medium text-primary '
              + (dropTargetId === 'new' ? 'border-accent bg-accent-surface' : 'border-border bg-elevated')}
            data-product-family-new-drop=""
            onDragLeave={() => { if (dropTargetId === 'new') setDropTargetId(null); }}
            onDragOver={event => {
              if (!isFamilyDrag(event)) return;
              event.preventDefault();
              event.stopPropagation();
              event.dataTransfer.dropEffect = 'move';
              if (dropTargetId !== 'new') setDropTargetId('new');
            }}
            onDrop={event => {
              if (!isFamilyDrag(event)) return;
              event.preventDefault();
              event.stopPropagation();
              void makeProduct(droppedIds(event));
            }}
            style={{ bottom: newProductDrop.bottom }}
          >
            {COPY.dropOnNew(newProductDrop.count)}
          </div>
        ) : null}
      </div>
    </section>
  );
}
