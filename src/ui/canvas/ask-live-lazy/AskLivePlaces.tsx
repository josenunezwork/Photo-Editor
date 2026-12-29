import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';

import type { AskLiveBox, AskLivePlace } from '@/lib/automation/askLive/askLiveEvents';
import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

/** How long the place of a finished result stays lit. */
const AFTERGLOW_MS = 1_600;

/** The one shown layer of this name or path. None or several: nothing is lit, for a light in a wrong place is a lie. */
export function boxOfLayer(document: Document, path: string): AskLiveBox | null {
  const byId = new Map(document.layers.map(layer => [layer.id, layer]));
  const pathOf = (layer: Document['layers'][number]): string => { const parent = layer.parentId ? byId.get(layer.parentId) : undefined; return parent ? `${pathOf(parent)}/${layer.name}` : layer.name; };
  const isShown = (layer: Document['layers'][number]): boolean => { const parent = layer.parentId ? byId.get(layer.parentId) : undefined; return layer.visible && (!parent || isShown(parent)); };
  const found = document.layers.filter(layer => layer.name === path || pathOf(layer) === path);
  if (found.length !== 1 || !isShown(found[0]!) || found[0]!.type === 'group') return null;
  const { x, y, w, h } = layerContentBounds(found[0]!), left = Math.max(0, x), top = Math.max(0, y);
  const width = Math.min(document.width, x + w) - left, height = Math.min(document.height, y + h) - top;
  return width > 0 && height > 0 ? { left, top, width, height } : null;
}

/** What the work has in hand right now, outlined on the photo it works on (`documentId`), and on no other that is opened meanwhile. */
export function AskLivePlaces({ documentId, isOver, places }: { readonly documentId: string | null; readonly places: readonly AskLivePlace[]; readonly isOver: boolean }) {
  const viewport = useEditorStore(state => state.viewport), photo = useEditorStore(state => (state.document?.id === documentId ? state.document : null)), host = document.getElementById('canvas-workspace');
  const [isGone, setGone] = useState(false);
  useEffect(() => {
    setGone(false);
    if (!isOver) return undefined;
    const timer = setTimeout(() => setGone(true), AFTERGLOW_MS);
    return () => clearTimeout(timer);
  }, [isOver, places]);
  const lit = useMemo(() => (photo ? places.flatMap((place) => {
    if ('box' in place) return [place];
    const box = 'layer' in place ? boxOfLayer(photo, place.layer) : null;
    return box && 'layer' in place ? [{ box, name: place.layer }] : [];
  }) : []), [photo, places]);
  if (!host || isGone || lit.length === 0) return null;
  return createPortal(<div aria-hidden="true" className="pointer-events-none absolute inset-0 z-[8] overflow-clip" data-ask-live-places="true">
    {lit.map(({ box, name }) => <div className="mo-light absolute rounded-[4px]" key={`${name} ${String(box.left)} ${String(box.top)}`}
      style={{ left: viewport.panX + box.left * viewport.zoom - 3, top: viewport.panY + box.top * viewport.zoom - 3, width: box.width * viewport.zoom + 6, height: box.height * viewport.zoom + 6, boxShadow: '0 0 0 2px var(--door), 0 0 0 3px rgb(0 0 0 / 45%)' }} />)}
  </div>, host);
}
