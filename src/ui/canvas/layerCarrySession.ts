import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import { photoForFrame, photoFrameAt, photoFrameBox, photoFrameHolding, photoInFrame } from '@/lib/layer/photoFrame';
import type { Document as PhotoDocument } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { expandedLayerTreeIds } from '@/state/layerStateHelpers';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';
import { setLayerCarryOpensPhoto, type LayerCarry, type LayerCarryActions, type LayerCarryDrag } from './layerCarry';
import { LAYER_CARRY_COPY as COPY } from './layerCarryCopy';

/** A tab opens under a held layer after this rest, as a folder does in the Finder. */
const TAB_REST_MS = 500;
const CHIP_OFFSET_PX = 14;

interface Box { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
interface CarryTarget {
  readonly tabId: string;
  /** The part of the window the photo shows in, or its tab. */
  readonly frame: DOMRect;
  /** Where the photo's corner lies in the window and how large a photo pixel is; null on a tab. */
  readonly view: { readonly left: number; readonly top: number; readonly zoom: number } | null;
}

function unionOf(boxes: readonly Box[]): Box | null {
  if (boxes.length === 0) return null;
  const x = Math.min(...boxes.map((box) => box.x)), y = Math.min(...boxes.map((box) => box.y));
  return { x, y, w: Math.max(...boxes.map((box) => box.x + box.w)) - x, h: Math.max(...boxes.map((box) => box.y + box.h)) - y };
}

/** The box a person sees of the layers held; null for layers without pixels, which act on the whole photo. */
function heldBounds(photo: PhotoDocument, rootIds: readonly string[]): Box | null {
  const ids = expandedLayerTreeIds(photo, rootIds);
  const pictures = photo.layers.filter((layer) => ids.has(layer.id) && layer.type === 'raster'
    && !(layer.clipToBelow && ids.has(photoFrameHolding(photo.layers, layer)?.id ?? '')));
  const shown = pictures.filter((layer) => layer.visible);
  return unionOf((shown.length > 0 ? shown : pictures).map(layerContentBounds));
}

function targetAt(x: number, y: number): CarryTarget | null {
  const under = document.elementFromPoint(x, y);
  const { activeTabId } = useDocumentTabsStore.getState();
  const stage = under?.closest('[data-two-up-pane]')?.querySelector<HTMLElement>('[data-two-up-stage]');
  if (stage) {
    const picture = stage.querySelector('img')?.getBoundingClientRect();
    const tabId = stage.dataset.twoUpTab;
    const width = photoOf(tabId)?.width;
    return tabId ? { tabId, frame: stage.getBoundingClientRect(), view: picture && width ? { left: picture.left, top: picture.top, zoom: picture.width / width } : null } : null;
  }
  const tab = under?.closest<HTMLElement>('[data-document-tab]');
  if (tab) return { tabId: tab.dataset.documentTab!, frame: tab.getBoundingClientRect(), view: null };
  const canvas = under?.closest('#canvas-workspace');
  if (!canvas || activeTabId === null) return null;
  const frame = canvas.getBoundingClientRect();
  const { viewport } = useEditorStore.getState();
  return { tabId: activeTabId, frame, view: { left: frame.left + viewport.panX, top: frame.top + viewport.panY, zoom: viewport.zoom } };
}

function photoOf(tabId: string | undefined): PhotoDocument | null {
  const { activeTabId, tabs } = useDocumentTabsStore.getState();
  if (tabId === activeTabId) return useEditorStore.getState().document;
  return tabs.find((tab) => tab.id === tabId)?.session?.document ?? null;
}

function placeElement(node: HTMLElement, box: { left: number; top: number; width: number; height: number }): void {
  Object.assign(node.style, { transform: `translate(${box.left}px, ${box.top}px)`, width: `${box.width}px`, height: `${box.height}px` });
}

/** What is drawn over the editor while layers are held. The pointer passes through it. */
function drawCarry() {
  const make = (className: string, parent: HTMLElement) => {
    const node = document.createElement('div');
    node.className = className;
    parent.append(node);
    return node;
  };
  const root = make('pointer-events-none fixed inset-0 z-notice', document.body);
  root.dataset.layerCarry = 'true';
  const frame = make('absolute left-0 top-0 overflow-hidden', root);
  const place = make('absolute left-0 top-0 bg-[var(--accent-veil)] shadow-[0_0_0_1.5px_var(--text-on-canvas),0_0_0_2.5px_var(--bg-canvas)]', frame);
  const chip = make('absolute left-0 top-0 w-max max-w-[260px] truncate rounded-inner border border-hairline bg-elevated px-2 py-1 text-[12px] font-medium shadow-floating', root);
  chip.setAttribute('role', 'status');
  return {
    show(text: string, takes: boolean, x: number, y: number, target: CarryTarget, layer: Box | null) {
      root.hidden = false;
      if (chip.textContent !== text) chip.textContent = text;
      chip.classList.toggle('text-primary', takes);
      chip.classList.toggle('text-muted', !takes);
      const width = chip.offsetWidth, height = chip.offsetHeight;
      chip.style.transform = `translate(${Math.min(x + CHIP_OFFSET_PX, window.innerWidth - width - 8)}px, ${Math.min(y + CHIP_OFFSET_PX, window.innerHeight - height - 8)}px)`;
      frame.hidden = !takes;
      if (!takes) return;
      placeElement(frame, target.frame);
      // The photo area is dark in both themes, the tabs are not: each takes the ink that shows on it.
      frame.className = `absolute left-0 top-0 overflow-hidden ${target.view ? 'shadow-[inset_0_0_0_2px_var(--text-on-canvas)]' : 'rounded-t-inner shadow-[inset_0_0_0_2px_var(--accent)]'}`;
      place.hidden = target.view === null || layer === null;
      if (target.view && layer) placeElement(place, {
        left: target.view.left - target.frame.left + layer.x * target.view.zoom, top: target.view.top - target.frame.top + layer.y * target.view.zoom,
        width: layer.w * target.view.zoom, height: layer.h * target.view.zoom,
      });
    },
    hide() { root.hidden = true; },
    remove() { root.remove(); },
  };
}

/**
 * Carries layers of the open photo to another one. It copies only when they are dropped; until then no photo and no
 * History changes. A tab opens under them after a rest, and then the canvas itself takes the drop.
 */
export function openLayerCarry(drag: LayerCarryDrag, readActions: () => LayerCarryActions): LayerCarry | null {
  const source = drag.photo;
  const sourceTabId = useDocumentTabsStore.getState().activeTabId;
  if (sourceTabId === null || useEditorStore.getState().document?.id !== source.id) return null;
  const bounds = heldBounds(source, drag.rootIds);
  const what = COPY.what(source.layers.filter((layer) => drag.rootIds.includes(layer.id)).map((layer) => layer.name));
  const picture = drawCarry();
  let last = { x: 0, y: 0 };
  let rest: { tabId: string; timer: number } | null = null;
  let opening: CarryTarget | null = null;
  let released = false;
  let settling = false;
  let ended = false;
  let dropWaits = false;

  const stopRest = () => { if (rest) window.clearTimeout(rest.timer); rest = null; };
  const release = () => { if (!released) { released = true; drag.release(); } };

  const framePhoto = photoForFrame(source.layers, drag.rootIds);
  /** The empty frame of that photo under the pointer, when one photo is held. */
  const frameUnder = (target: CarryTarget, photo: PhotoDocument) => {
    if (!framePhoto || !target.view) return null;
    const frame = photoFrameAt(photo, { x: (last.x - target.view.left) / target.view.zoom, y: (last.y - target.view.top) / target.view.zoom });
    return frame && !photoInFrame(photo.layers, frame) ? frame : null;
  };

  /** Where the layers' box would lie on that photo. */
  const landing = (target: CarryTarget, photo: PhotoDocument): Box | null => {
    if (!bounds) return null;
    const frame = frameUnder(target, photo);
    if (frame) return photoFrameBox(frame);
    const middle = { ...bounds, x: Math.round((photo.width - bounds.w) / 2), y: Math.round((photo.height - bounds.h) / 2) };
    // A layer as large as the photo has no better place than all of it.
    if (!target.view || (bounds.w >= photo.width && bounds.h >= photo.height)) return middle;
    const x = (last.x - target.view.left) / target.view.zoom, y = (last.y - target.view.top) / target.view.zoom;
    const left = x - (drag.held ? drag.held.x - bounds.x : bounds.w / 2), top = y - (drag.held ? drag.held.y - bounds.y : bounds.h / 2);
    // Its middle stays on the photo, so a drop beside it never leaves a layer nobody can see.
    const kept = (at: number, size: number, room: number) => Math.round(Math.max(-size / 2, Math.min(room - size / 2, at)));
    return { ...bounds, x: kept(left, bounds.w, photo.width), y: kept(top, bounds.h, photo.height) };
  };

  const refusal = (target: CarryTarget): string | null => {
    const { automationIsolation, automationLease } = useDocumentTabsStore.getState();
    if (target.tabId === sourceTabId) return COPY.same;
    return automationLease !== null || automationIsolation !== null || !photoOf(target.tabId) ? COPY.held : null;
  };

  const openTab = async (target: CarryTarget) => {
    stopRest();
    opening = target;
    setLayerCarryOpensPhoto(true);
    release();
    if (drag.by === 'pointer') ownPointer();
    try { await readActions().switchDocumentTab(target.tabId); } catch { /* The switch says why itself. */ }
    opening = null;
    setLayerCarryOpensPhoto(false);
    if (ended) return;
    if (dropWaits) void copyTo(target);
    else if (useDocumentTabsStore.getState().activeTabId !== target.tabId) end();
    else show();
  };

  /** Shows what a drop here would do, and says whether another photo would take the layers. */
  const show = (): boolean => {
    if (settling || ended) return settling;
    // The editor takes no pointer while a photo opens; the drop then waits for it.
    if (opening) return true;
    const target = targetAt(last.x, last.y);
    // The tab of the photo they came from says nothing: it only lies on the way.
    if (!target || (!target.view && target.tabId === sourceTabId)) { stopRest(); picture.hide(); return false; }
    const refused = refusal(target);
    const photo = photoOf(target.tabId);
    const { activeTabId, tabs } = useDocumentTabsStore.getState();
    const text = refused ?? (target.view ? COPY.here(what) : COPY.into(what, tabs.find((tab) => tab.id === target.tabId)?.title ?? ''));
    picture.show(text, refused === null, last.x, last.y, target, refused === null && photo ? landing(target, photo) : null);
    const opens = refused === null && !target.view && target.tabId !== activeTabId ? target.tabId : null;
    if (rest?.tabId !== opens) {
      stopRest();
      if (opens !== null) rest = { tabId: opens, timer: window.setTimeout(() => { void openTab(target); }, TAB_REST_MS) };
    }
    return refused === null;
  };

  const copyTo = async (target: CarryTarget) => {
    const photo = photoOf(target.tabId);
    const at = photo && landing(target, photo), frame = photo && frameUnder(target, photo);
    settling = true;
    stopRest();
    release();
    try {
      await readActions().copyLayersToPhoto({ sourceTabId, targetTabId: target.tabId,
        ...(frame ? { rootIds: [framePhoto!.id], intoFrame: frame.id } : { rootIds: drag.rootIds }),
        shift: at && bounds ? { x: at.x - bounds.x, y: at.y - bounds.y } : { x: 0, y: 0 } });
    } finally { settling = false; end(); }
  };

  const drop = (x: number, y: number) => {
    last = { x, y };
    if (settling || ended) return;
    if (opening) { dropWaits = true; return; }
    const target = targetAt(x, y);
    if (target && refusal(target) === null) void copyTo(target);
    else end();
  };

  const takes = (event: Event) => { event.preventDefault(); event.stopImmediatePropagation(); };
  const onDragOver = (event: DragEvent) => {
    last = { x: event.clientX, y: event.clientY };
    if (!show()) return;
    takes(event);
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  };
  const onDrop = (event: DragEvent) => {
    last = { x: event.clientX, y: event.clientY };
    if (!show()) return;
    takes(event);
    drop(event.clientX, event.clientY);
  };
  const onPointerMove = (event: PointerEvent) => { last = { x: event.clientX, y: event.clientY }; takes(event); show(); };
  const onPointerUp = (event: PointerEvent) => { takes(event); drop(event.clientX, event.clientY); };
  const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') { if (released) takes(event); giveUp(); } };
  const ownPointer = () => {
    window.addEventListener('pointermove', onPointerMove, true);
    window.addEventListener('pointerup', onPointerUp, true);
  };
  /** A copy already on its way is finished; nothing else outlives the drag. */
  const giveUp = () => { dropWaits = false; end(); };
  const afterDrag = () => { if (!dropWaits) end(); };

  function end() {
    if (ended || settling) return;
    ended = true;
    stopRest();
    picture.remove();
    window.removeEventListener('dragover', onDragOver, true);
    window.removeEventListener('drop', onDrop, true);
    window.removeEventListener('dragend', afterDrag, true);
    window.removeEventListener('mousemove', afterDrag, true);
    window.removeEventListener('pointermove', onPointerMove, true);
    window.removeEventListener('pointerup', onPointerUp, true);
    window.removeEventListener('pointercancel', giveUp, true);
    window.removeEventListener('blur', onBlur);
    removeKey();
  }
  const onBlur = (event: Event) => { if (event.target === window) giveUp(); };

  picture.hide();
  const removeKey = addCanvasKeyListener(window, 'keydown', onKeyDown, { capture: true });
  if (drag.by === 'panel') {
    window.addEventListener('dragover', onDragOver, true);
    window.addEventListener('drop', onDrop, true);
    window.addEventListener('dragend', afterDrag, true);
    // The row a drag began on goes when its photo does, and its `dragend` with it. A browser sends no mouse moves during a drag.
    window.addEventListener('mousemove', afterDrag, true);
  } else {
    window.addEventListener('pointercancel', giveUp, true);
    window.addEventListener('blur', onBlur);
  }
  return { move: (x, y) => { last = { x, y }; show(); }, drop, end: afterDrag };
}
