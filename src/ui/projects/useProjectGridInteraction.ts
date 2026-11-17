import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { PROJECT_GRID_SIZES, gridArrowIndex, readProjectGridView, writeProjectGridView } from './projectGridViewState';

interface GridPorts {
  projectId: string;
  shown: readonly LibraryDocumentRef[];
  selected: ReadonlySet<string>;
  selectedPhotos: () => readonly LibraryDocumentRef[];
  pane: RefObject<HTMLDivElement>;
  busy: boolean;
  select: (id: string) => void;
  selectRange: (id: string, shown: readonly LibraryDocumentRef[]) => void;
  open: (photo: LibraryDocumentRef) => void;
  rename: (photos: readonly LibraryDocumentRef[]) => void;
  rate: (photo: LibraryDocumentRef, value: number) => void;
  flag: (photo: LibraryDocumentRef, value: 'pick' | 'reject') => void;
  undo: () => void;
}
export function useProjectGridInteraction(ports: GridPorts) {
  const [scope, setScope] = useState(() => ({ projectId: ports.projectId, ...readProjectGridView(ports.projectId) }));
  if (scope.projectId !== ports.projectId) setScope({ projectId: ports.projectId, ...readProjectGridView(ports.projectId) });
  const [quickLookId, setQuickLookId] = useState<string | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const focusedId = useRef<string | null>(null);
  const focusedIndex = useRef(0);
  const scrollTop = useRef(readProjectGridView(ports.projectId).scrollTop);
  useLayoutEffect(() => {
    scrollTop.current = readProjectGridView(ports.projectId).scrollTop;
    const pane = ports.pane.current;
    if (pane) pane.scrollTop = scrollTop.current;
    return () => { if (pane) writeProjectGridView(ports.projectId, { scrollTop: scrollTop.current }); };
  }, [ports.projectId, ports.pane]);
  useEffect(() => {
    if (scope.projectId === ports.projectId) writeProjectGridView(ports.projectId, { size: scope.size, square: scope.square, sort: scope.sort });
  }, [ports.projectId, scope]);
  const focusPhoto = (index: number, extendRange = false) => {
    const photo = ports.shown[index];
    if (!photo) return;
    if (extendRange) ports.selectRange(photo.id, ports.shown);
    else ports.select(photo.id);
    focusedId.current = photo.id; focusedIndex.current = index;
    const buttons = gridRef.current?.querySelectorAll<HTMLButtonElement>('[data-project-photo-target]');
    const target = buttons ? [...buttons].find(button => button.dataset.projectPhotoTarget === photo.id) : null;
    target?.focus({ preventScroll: true }); target?.scrollIntoView({ block: 'nearest' });
  };
  useLayoutEffect(() => {
    if (focusedId.current && !ports.shown.some(photo => photo.id === focusedId.current)) {
      focusedId.current = null;
      if (document.activeElement === document.body) focusPhoto(Math.min(focusedIndex.current, ports.shown.length - 1));
    }
  });
  const keyDown = (event: KeyboardEvent<HTMLButtonElement>, photo: LibraryDocumentRef) => {
    if (ports.busy || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) {
      if (!ports.busy && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && !event.shiftKey) { event.preventDefault(); event.stopPropagation(); ports.undo(); }
      return;
    }
    const key = event.key;
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ' ', 'Enter', 'F2', '1', '2', '3', '4', '5', 'p', 'P', 'x', 'X'].includes(key)) return;
    event.preventDefault(); event.stopPropagation();
    if (key.startsWith('Arrow')) {
      const grid = gridRef.current;
      const first = grid?.querySelector<HTMLElement>('[data-project-doc-tile]');
      const gap = grid ? parseFloat(getComputedStyle(grid).columnGap) || 0 : 0;
      const columns = grid && first ? Math.max(1, Math.floor((grid.clientWidth + gap) / (first.getBoundingClientRect().width + gap))) : 1;
      focusPhoto(gridArrowIndex(ports.shown.findIndex(ref => ref.id === photo.id), key, columns, ports.shown.length), event.shiftKey);
    } else if (key === ' ') { ports.select(photo.id); setQuickLookId(photo.id); }
    else if (key === 'Enter') ports.open(photo);
    else if (key === 'F2') ports.rename(ports.selected.has(photo.id) ? ports.selectedPhotos() : [photo]);
    else if (/^[1-5]$/u.test(key)) ports.rate(photo, Number(key));
    else ports.flag(photo, key.toLowerCase() === 'p' ? 'pick' : 'reject');
  };
  return {
    gridRef, scope, size: PROJECT_GRID_SIZES[scope.size],
    setSize: (size: number) => setScope(current => ({ ...current, size })),
    setSquare: (square: boolean) => setScope(current => ({ ...current, square })),
    setSort: (sort: typeof scope.sort) => setScope(current => ({ ...current, sort })),
    onScroll: () => { if (ports.pane.current) { scrollTop.current = ports.pane.current.scrollTop; writeProjectGridView(ports.projectId, { scrollTop: scrollTop.current }); } },
    quickLook: ports.shown.find(ref => ref.id === quickLookId) ?? null,
    closeQuickLook: () => { setQuickLookId(null); const index = ports.shown.findIndex(ref => ref.id === quickLookId); focusPhoto(index); },
    keyDown,
    tabIndex: (id: string) => id === (ports.shown.find(ref => ref.id === focusedId.current)?.id ?? ports.shown.find(ref => ports.selected.has(ref.id))?.id ?? ports.shown[0]?.id) ? 0 : -1,
    focus: (id: string) => { focusedId.current = id; focusedIndex.current = ports.shown.findIndex(photo => photo.id === id); },
  };
}
