import { useCallback, useLayoutEffect, useRef, useState, type DragEvent, type MutableRefObject, type RefObject } from 'react';
import { OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR } from '@/lib/shell/focusLayer';
import { isDraggingFileOut } from '@/lib/export/dragOut';
import { getLayerAndDescendantIds, type Document } from '@/model/Document';
import type { LayerDropPosition } from '@/model/EditorValueTypes';
import type { Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { operationLayerIdsForRequestedLayer } from '@/state/layerStateHelpers';
import { carryLayers } from '@/ui/canvas/layerCarry';
import { LAYER_DRAG_COPY, layerDragActionText, layerDragDestinationText } from './layerDragCopy';
import { setLayerDragGhost } from './layerDragGhost';
import { useLayerDragOut } from './useLayerDragOut';
import type { SpringOpenGroups } from './useSpringOpenGroups';
import { captureLayerMoveOwner, layerMoveOwnerIsCurrent, performLayerDuplicate, performLayerMove, type LayerMoveOwner } from './layerMoveWorkflow';

/** Only the local owner can interpret this opaque payload; transferred IDs grant no move. */
const LAYER_DRAG_MIME_TYPE = 'application/x-gimpshop-layer-selection';
type EditorState = ReturnType<typeof useEditorStore.getState>;
type PanelVisit = Pick<EditorState, 'hubOpen' | 'zenMode' | 'showPanels' | 'experienceMode' | 'activeEssentialPanel'> & {
  readonly layersCollapsed: boolean;
};

interface LayerDragOwner extends Omit<LayerMoveOwner, 'document'> {
  readonly document: WeakRef<Document>;
  readonly renderedDocument: WeakRef<Document>;
  readonly history: WeakRef<EditorState['history']>;
  readonly panel: WeakRef<HTMLDivElement>;
  readonly list: WeakRef<HTMLDivElement>;
  readonly row: WeakRef<HTMLElement>;
  readonly sourceId: string;
  readonly filterKey: string;
  readonly visit: object;
  readonly workspace: PanelVisit;
  readonly token: string;
  readonly movingIds: ReadonlySet<string>;
}

/** What a footer button does with layers dropped on it: the same as pressing it with them selected. */
export type LayerDropAction = 'delete' | 'duplicate' | 'group';

interface DragPresentation {
  readonly ids: readonly string[];
  readonly indicator: { layerId: string; position: LayerDropPosition } | null;
  /** Alt is held: the drop leaves the layers where they are and puts copies here. */
  readonly copies: boolean;
  readonly feedback: string;
  /** The row that cannot take the drop; it says why where the line would be. */
  readonly refusedLayerId: string | null;
  readonly hoverKey: string | null;
  /** The footer button the layers would be dropped on. */
  readonly action: LayerDropAction | null;
  readonly announcementMarker: boolean;
}

const EMPTY_PRESENTATION: DragPresentation = { ids: [], indicator: null, copies: false, feedback: '', refusedLayerId: null, hoverKey: null, action: null, announcementMarker: false };

function panelVisit(state: EditorState): PanelVisit {
  return {
    hubOpen: state.hubOpen, zenMode: state.zenMode, showPanels: state.showPanels,
    experienceMode: state.experienceMode, activeEssentialPanel: state.activeEssentialPanel,
    layersCollapsed: state.collapsedPanels.layers,
  };
}

function panelAvailable(state: EditorState): boolean {
  return !state.hubOpen && !state.zenMode
    && (state.experienceMode === 'essentials' ? state.activeEssentialPanel === 'layers' : !state.collapsedPanels.layers)
    && !state.automationDocumentIsolationActive && state.automationIsolationQuarantine === null;
}

/** Ask may display manual panels independently of showPanels; the mounted host owns visibility. */
function panelInteractionAvailable(panel: HTMLDivElement): boolean {
  for (let ancestor: HTMLElement | null = panel; ancestor; ancestor = ancestor.parentElement) {
    if (ancestor.hidden || ancestor.hasAttribute('inert') || ancestor.getAttribute('aria-hidden') === 'true') return false;
  }
  return [...panel.ownerDocument.querySelectorAll(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)]
    .every((surface) => surface.contains(panel));
}

function samePanelVisit(visit: PanelVisit, state: EditorState): boolean {
  return panelAvailable(state) && visit.hubOpen === state.hubOpen && visit.zenMode === state.zenMode
    && visit.showPanels === state.showPanels && visit.experienceMode === state.experienceMode
    && visit.activeEssentialPanel === state.activeEssentialPanel && visit.layersCollapsed === state.collapsedPanels.layers;
}

function liveMoveOwner(owner: LayerDragOwner, state: EditorState): LayerMoveOwner | null {
  const document = owner.document.deref();
  if (!document || owner.history.deref() !== state.history || !samePanelVisit(owner.workspace, state)) return null;
  const moveOwner: LayerMoveOwner = {
    document, revision: owner.revision, documentReplacementEpoch: owner.documentReplacementEpoch,
    activeLayerId: owner.activeLayerId, activeEditTarget: owner.activeEditTarget,
    selectedLayerIds: owner.selectedLayerIds,
  };
  return layerMoveOwnerIsCurrent(moveOwner, state) ? moveOwner : null;
}

function ownerNodesAreCurrent(
  owner: LayerDragOwner,
  panel: HTMLDivElement | null,
  list: HTMLDivElement | null,
  visit: object,
): boolean {
  const row = owner.row.deref();
  const domDocument = globalThis.document;
  return owner.visit === visit && panel !== null && list !== null && row !== undefined
    && owner.panel.deref() === panel && owner.list.deref() === list
    && panel.isConnected && list.isConnected && row.isConnected
    && panel.ownerDocument === domDocument && list.ownerDocument === domDocument && row.ownerDocument === domDocument
    && panel.contains(list) && list.contains(row) && row.dataset.layerId === owner.sourceId
    && panel.dataset.layerFilterKey === owner.filterKey
    && domDocument.visibilityState === 'visible'
    && panelInteractionAvailable(panel);
}

function rowBelongsToList(row: HTMLElement, layerId: string, list: HTMLDivElement | null): boolean {
  return list !== null && row.isConnected && row.ownerDocument === list.ownerDocument
    && list.contains(row) && row.dataset.layerId === layerId && row.getAttribute('role') === 'row';
}

function hasLayerPayload(transfer: DataTransfer): boolean {
  const types = Array.from(transfer.types);
  return (isDraggingFileOut() || !types.includes('Files')) && types.includes(LAYER_DRAG_MIME_TYPE);
}

function dropPosition(event: DragEvent<HTMLElement>, layer: Layer, owner: LayerDragOwner): LayerDropPosition {
  const rect = event.currentTarget.getBoundingClientRect();
  const y = event.clientY - rect.top;
  // A copy of a group may land beside it but not in it, where its own row would swallow a short drag.
  if (layer.type === 'group' && !owner.movingIds.has(layer.id) && y > rect.height * 0.25 && y < rect.height * 0.75) return 'inside';
  return y < rect.height / 2 ? 'above' : 'below';
}

/**
 * Under an open group's title comes its first layer, so a drop on that edge goes above that layer. "Below the group" is
 * after its last layer, which may be far out of sight.
 */
function dropPlace(event: DragEvent<HTMLElement>, layer: Layer, owner: LayerDragOwner, rows: readonly Layer[]): { layer: Layer; position: LayerDropPosition } {
  const position = dropPosition(event, layer, owner);
  if (position !== 'below' || layer.type !== 'group' || owner.movingIds.has(layer.id)) return { layer, position };
  const next = rows[rows.findIndex((row) => row.id === layer.id) + 1];
  return next?.parentId === layer.id ? { layer: next, position: 'above' } : { layer, position };
}

/** Native start-selection changes only activeLayerId; its revision-neutral document replacement is admissible. */
function selectionDocumentMatches(before: Document, after: Document | null, layerId: string): boolean {
  if (!after || after.activeLayerId !== layerId) return false;
  const keys = Object.keys(before) as Array<keyof Document>;
  return keys.length === Object.keys(after).length
    && keys.every((key) => key === 'activeLayerId' || before[key] === after[key]);
}

function renderedDocumentMatches(owner: LayerDragOwner, document: Document | null): boolean {
  return document === owner.document.deref() || document === owner.renderedDocument.deref();
}

function dragOwnerIsCurrent(
  owner: LayerDragOwner, document: Document | null, filterKey: string, filterActive: boolean,
  panel: HTMLDivElement | null, list: HTMLDivElement | null, visit: object,
): boolean {
  return !filterActive && renderedDocumentMatches(owner, document) && filterKey === owner.filterKey
    && liveMoveOwner(owner, useEditorStore.getState()) !== null && ownerNodesAreCurrent(owner, panel, list, visit);
}

function movingLayerMembership(owner: LayerMoveOwner): ReadonlySet<string> {
  const roots = operationLayerIdsForRequestedLayer(owner.document, owner.selectedLayerIds, owner.activeLayerId, 'structural');
  return new Set(roots.flatMap((id) => [...getLayerAndDescendantIds(owner.document, id)]));
}

function captureDragOwner(
  event: DragEvent<HTMLElement>, layerId: string, document: Document | null, filterKey: string, filterActive: boolean,
  panel: HTMLDivElement | null, list: HTMLDivElement | null, visit: object,
  selectionAnchorRef: MutableRefObject<string | null>,
): LayerDragOwner | null {
  const state = useEditorStore.getState();
  if (!document || state.document !== document || !panelAvailable(state) || filterActive
    || !panel || !list || !panel.isConnected || !panel.contains(list)
    || panel.ownerDocument !== globalThis.document || !rowBelongsToList(event.currentTarget, layerId, list)
    || panel.dataset.layerFilterKey !== filterKey
    || globalThis.document.visibilityState !== 'visible'
    || !panelInteractionAvailable(panel)
    || !document.layers.some((layer) => layer.id === layerId)) return null;
  const ids = state.selectedLayerIds.includes(layerId) ? state.selectedLayerIds : [layerId];
  selectionAnchorRef.current = layerId;
  state.setLayerSelection(ids, layerId);
  const after = useEditorStore.getState();
  const moveOwner = captureLayerMoveOwner();
  if (!moveOwner || !selectionDocumentMatches(document, after.document, layerId) || after.history !== state.history
    || after.documentReplacementEpoch !== state.documentReplacementEpoch || after.activeLayerId !== layerId
    || !samePanelVisit(panelVisit(state), after)
    || ids.length !== after.selectedLayerIds.length || !ids.every((id, index) => id === after.selectedLayerIds[index])) return null;
  return {
    ...moveOwner, document: new WeakRef(moveOwner.document), renderedDocument: new WeakRef(document), history: new WeakRef(after.history),
    panel: new WeakRef(panel), list: new WeakRef(list), row: new WeakRef(event.currentTarget), sourceId: layerId,
    filterKey, visit, workspace: panelVisit(after), token: crypto.randomUUID(),
    movingIds: movingLayerMembership(moveOwner),
  };
}

function admitLayerDrag(
  event: DragEvent<HTMLElement>, layerId: string, document: Document | null, filterKey: string, filterActive: boolean,
  panel: HTMLDivElement | null, list: HTMLDivElement | null, visit: object,
  selectionAnchorRef: MutableRefObject<string | null>, ownerRef: MutableRefObject<LayerDragOwner | null>,
): LayerDragOwner | null {
  const owner = captureDragOwner(event, layerId, document, filterKey, filterActive, panel, list, visit, selectionAnchorRef);
  if (!owner) return null;
  ownerRef.current = owner;
  try {
    event.dataTransfer.effectAllowed = 'copyMove';
    event.dataTransfer.setData(LAYER_DRAG_MIME_TYPE, owner.token);
  } catch {
    ownerRef.current = null;
    return null;
  }
  if (ownerRef.current !== owner || !liveMoveOwner(owner, useEditorStore.getState())
    || !ownerNodesAreCurrent(owner, panel, list, visit)) {
    if (ownerRef.current === owner) ownerRef.current = null;
    return null;
  }
  return owner;
}

function dropOwnedLayers(
  event: DragEvent<HTMLElement>, targetId: string, position: LayerDropPosition, owner: LayerDragOwner,
  panel: HTMLDivElement | null, list: HTMLDivElement | null, visit: object,
  ownerRef: MutableRefObject<LayerDragOwner | null>,
  reorderLayer: (layerId: string, targetId: string, position: LayerDropPosition) => void,
  duplicateTo: (targetId: string, position: LayerDropPosition) => void,
): string | null {
  event.preventDefault();
  const token = event.dataTransfer.getData(LAYER_DRAG_MIME_TYPE);
  const moveOwner = liveMoveOwner(owner, useEditorStore.getState());
  if (ownerRef.current !== owner) return null;
  ownerRef.current = null;
  if (token !== owner.token) return LAYER_DRAG_COPY.cancelled;
  if (!moveOwner || !ownerNodesAreCurrent(owner, panel, list, visit)) return LAYER_DRAG_COPY.retired;
  if (event.altKey) return performLayerDuplicate(moveOwner, () => duplicateTo(targetId, position));
  return performLayerMove(moveOwner, targetId, position, reorderLayer);
}

/** A panel visit owns one drag until synchronous retirement or consumption before native execution. */
export function useLayerDragWorkflow(
  document: Document | null,
  /** The rows as drawn, top down. */
  rows: readonly Layer[],
  filterKey: string,
  filterActive: boolean,
  panelRef: RefObject<HTMLDivElement>,
  listRef: RefObject<HTMLDivElement>,
  selectionAnchorRef: MutableRefObject<string | null>,
  publishNotice: (notice: string | null) => void,
  reorderLayer: (layerId: string, targetId: string, position: LayerDropPosition) => void,
  duplicateTo: (targetId: string, position: LayerDropPosition) => void,
  { hover: hoverSpring, close: closeSpring }: Pick<SpringOpenGroups, 'hover' | 'close'>,
) {
  const ownerRef = useRef<LayerDragOwner | null>(null);
  const visitRef = useRef<object>({});
  const dragOut = useLayerDragOut(listRef);
  const [presentation, setPresentation] = useState<DragPresentation>(EMPTY_PRESENTATION);
  const clearHover = useCallback(() => {
    hoverSpring(null);
    setPresentation((current) => current.indicator === null && current.feedback === ''
      ? current : { ...current, indicator: null, feedback: '', refusedLayerId: null, hoverKey: null, action: null });
  }, [hoverSpring]);
  const rest = useCallback(() => { closeSpring(); setPresentation(EMPTY_PRESENTATION); }, [closeSpring]);
  const retire = useCallback((notice: string | null = LAYER_DRAG_COPY.cancelled) => {
    const owner = ownerRef.current;
    ownerRef.current = null;
    rest();
    if (owner && notice) publishNotice(notice);
  }, [publishNotice, rest]);

  useLayoutEffect(() => {
    visitRef.current = {};
    rest();
    const domDocument = globalThis.document;
    const view = domDocument.defaultView;
    const cancel = () => retire();
    // A file on its way to another app takes the focus with it: nothing was canceled.
    const blur = () => retire(dragOut.carriesFile() ? null : undefined);
    // Capture: the row's own `onDragEnd` would call it canceled first.
    const endOutside = (event: globalThis.DragEvent) => {
      const words = dragOut.end(event);
      if (words === undefined) return;
      retire(null);
      if (words !== null) publishNotice(words);
    };
    // The press that began the drag hands the keys to the photo a moment later (`usePressLeavesKeysToPhoto`); with a
    // quick hand that lands inside the drag, and is not somebody going elsewhere.
    const onFocusIn = (event: FocusEvent) => {
      if (!(event.target instanceof Element && event.target.id === 'canvas-workspace')) retire();
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') retire();
    };
    const onVisibilityChange = () => {
      if (domDocument.visibilityState !== 'visible') retire();
    };
    const unsubscribe = useEditorStore.subscribe((state, previousState) => {
      const owner = ownerRef.current;
      if (owner && (!liveMoveOwner(owner, state) || !liveMoveOwner(owner, previousState)
        || !ownerNodesAreCurrent(owner, panelRef.current, listRef.current, visitRef.current))) retire(LAYER_DRAG_COPY.retired);
    });
    domDocument.addEventListener('dragstart', cancel, true);
    domDocument.addEventListener('dragend', endOutside, true);
    domDocument.addEventListener('dragend', cancel);
    domDocument.addEventListener('drop', cancel);
    domDocument.addEventListener('pointerdown', cancel, true);
    domDocument.addEventListener('focusin', onFocusIn, true);
    domDocument.addEventListener('keydown', onKeyDown, true);
    domDocument.addEventListener('visibilitychange', onVisibilityChange);
    view?.addEventListener('blur', blur);
    view?.addEventListener('pagehide', cancel);
    return () => {
      ownerRef.current = null;
      visitRef.current = {};
      unsubscribe();
      domDocument.removeEventListener('dragstart', cancel, true);
      domDocument.removeEventListener('dragend', endOutside, true);
      domDocument.removeEventListener('dragend', cancel);
      domDocument.removeEventListener('drop', cancel);
      domDocument.removeEventListener('pointerdown', cancel, true);
      domDocument.removeEventListener('focusin', onFocusIn, true);
      domDocument.removeEventListener('keydown', onKeyDown, true);
      domDocument.removeEventListener('visibilitychange', onVisibilityChange);
      view?.removeEventListener('blur', blur);
      view?.removeEventListener('pagehide', cancel);
    };
  }, [dragOut, listRef, panelRef, publishNotice, rest, retire]);

  useLayoutEffect(() => {
    const owner = ownerRef.current;
    if (owner && !dragOwnerIsCurrent(owner, document, filterKey, filterActive, panelRef.current, listRef.current, visitRef.current)) {
      retire(LAYER_DRAG_COPY.retired);
    }
  });

  const currentOwner = () => {
    const owner = ownerRef.current;
    if (!owner) return null;
    if (!dragOwnerIsCurrent(owner, document, filterKey, filterActive, panelRef.current, listRef.current, visitRef.current)) {
      retire(LAYER_DRAG_COPY.retired);
      return null;
    }
    return owner;
  };

  const start = (event: DragEvent<HTMLElement>, layerId: string) => {
    retire(null);
    const owner = admitLayerDrag(event, layerId, document, filterKey, filterActive, panelRef.current, listRef.current,
      visitRef.current, selectionAnchorRef, ownerRef);
    if (!owner) {
      event.preventDefault();
      return;
    }
    publishNotice(null);
    dragOut.start(event, layerId, owner.selectedLayerIds.length);
    setLayerDragGhost(event, document?.layers.find((layer) => layer.id === layerId)?.name ?? '', owner.selectedLayerIds.length);
    setPresentation({ ...EMPTY_PRESENTATION, ids: owner.selectedLayerIds });
    if (document) carryLayers({
      by: 'panel', photo: document, held: null, release: () => retire(null),
      rootIds: operationLayerIdsForRequestedLayer(document, owner.selectedLayerIds, layerId, 'structural'),
    });
  };

  const hoverDestination = (event: DragEvent<HTMLElement>, owner: LayerDragOwner, layer: Layer, position: LayerDropPosition) => {
    // A drag starts over its own row; that is not a refused destination, so it says nothing.
    // A copy can land beside its source, so with Alt every row is a place.
    const copies = event.altKey;
    if (!copies && owner.selectedLayerIds.includes(layer.id)) { event.dataTransfer.dropEffect = 'none'; clearHover(); return; }
    const invalid = !copies && owner.movingIds.has(layer.id);
    event.dataTransfer.dropEffect = invalid ? 'none' : copies ? 'copy' : 'move';
    if (!invalid) event.preventDefault();
    hoverSpring(!invalid && position === 'inside' && layer.collapsed ? layer.id : null);
    const hoverKey = layer.id + ':' + (invalid ? 'blocked' : position) + (copies ? ':copy' : '');
    const feedback = invalid ? LAYER_DRAG_COPY.movingDestination
      : layerDragDestinationText(owner.selectedLayerIds.length, layer.name, position, copies);
    setPresentation((current) => current.feedback === feedback && current.hoverKey === hoverKey
      ? current : { ids: owner.selectedLayerIds, indicator: invalid ? null : { layerId: layer.id, position },
        copies, feedback, refusedLayerId: invalid ? layer.id : null, hoverKey, action: null, announcementMarker: !current.announcementMarker });
  };

  const over = (event: DragEvent<HTMLElement>, layer: Layer) => {
    if (!hasLayerPayload(event.dataTransfer)) { clearHover(); return; }
    const owner = currentOwner();
    if (!owner || !rowBelongsToList(event.currentTarget, layer.id, listRef.current)) return;
    const place = dropPlace(event, layer, owner, rows);
    hoverDestination(event, owner, place.layer, place.position);
  };

  const drop = (event: DragEvent<HTMLElement>, layer: Layer, position?: LayerDropPosition) => {
    const owner = currentOwner();
    if (!owner || !hasLayerPayload(event.dataTransfer)
      || (position === undefined && !rowBelongsToList(event.currentTarget, layer.id, listRef.current))) return;
    const place = position === undefined ? dropPlace(event, layer, owner, rows) : { layer, position };
    const notice = dropOwnedLayers(event, place.layer.id, place.position, owner, panelRef.current, listRef.current,
      visitRef.current, ownerRef, reorderLayer, duplicateTo);
    if (notice === null) return;
    rest();
    publishNotice(notice);
  };

  // The empty space under the rows means the bottom of the stack.
  const bottomLayer = () => document?.layers.find((layer) => layer.parentId === null) ?? null;
  const overEnd = (event: DragEvent<HTMLElement>) => {
    const owner = hasLayerPayload(event.dataTransfer) ? currentOwner() : null;
    const bottom = bottomLayer();
    if (!owner || !bottom) { clearHover(); return; }
    hoverDestination(event, owner, bottom, 'below');
  };
  const dropEnd = (event: DragEvent<HTMLElement>) => {
    const bottom = bottomLayer();
    if (bottom && (event.altKey || !ownerRef.current?.selectedLayerIds.includes(bottom.id))) drop(event, bottom, 'below');
  };

  const overAction = (event: DragEvent<HTMLElement>, action: LayerDropAction) => {
    const owner = hasLayerPayload(event.dataTransfer) ? currentOwner() : null;
    if (!owner) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    hoverSpring(null);
    const name = document?.layers.find((layer) => layer.id === owner.sourceId)?.name ?? '';
    const feedback = layerDragActionText(action, owner.selectedLayerIds.length, name);
    setPresentation((current) => current.action === action && current.feedback === feedback
      ? current : { ids: owner.selectedLayerIds, indicator: null, copies: false, feedback, refusedLayerId: null, hoverKey: null, action,
        announcementMarker: !current.announcementMarker });
  };
  /** The dragged layers are already the selection, so the button's own command acts on them. */
  const dropAction = (event: DragEvent<HTMLElement>, run: (sourceId: string) => void) => {
    const owner = hasLayerPayload(event.dataTransfer) ? currentOwner() : null;
    if (!owner) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer.getData(LAYER_DRAG_MIME_TYPE) !== owner.token) { retire(); return; }
    retire(null);
    run(owner.sourceId);
  };

  // Identically named destinations still announce a change; stationary pointer movement retains the same state.
  const dragFeedback = presentation.feedback + (presentation.feedback && presentation.announcementMarker ? '\u200B' : '');
  return { draggingLayerIds: presentation.ids, dropIndicator: presentation.indicator, dropCopies: presentation.copies,
    dropRefusedLayerId: presentation.refusedLayerId, dragFeedback,
    dropAction: presentation.action,
    startLayerDrag: start, overLayerDrag: over, dropLayerDrag: drop, overLayerListEnd: overEnd, dropLayerListEnd: dropEnd,
    overLayerDropAction: overAction, dropOnLayerAction: dropAction,
    retireLayerDrag: retire, clearLayerDragHover: clearHover };
}
