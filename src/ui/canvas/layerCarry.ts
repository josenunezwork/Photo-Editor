import { useEffect, useRef } from 'react';

import type { Document as PhotoDocument } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';

/** Layers held by the pointer that may go to another open photo. */
export interface LayerCarryDrag {
  /** The panel's drag is the browser's own; the Move tool's is made of pointer moves. */
  readonly by: 'panel' | 'pointer';
  /** The photo as the drag found it: the open one may still show the layers half way out. */
  readonly photo: PhotoDocument;
  readonly rootIds: readonly string[];
  /** Where on the photo they were taken hold of; null holds them by their middle. */
  readonly held: { readonly x: number; readonly y: number } | null;
  /** The photo they come from gets them back in place and forgets the drag. */
  readonly release: () => void;
}

export interface LayerCopyRequest {
  readonly sourceTabId: string;
  readonly targetTabId: string;
  readonly rootIds: readonly string[];
  readonly shift: { readonly x: number; readonly y: number };
  /** The empty photo frame it was dropped on, which the one photo in `rootIds` fills. */
  readonly intoFrame?: string;
}

export interface LayerCarryActions {
  readonly switchDocumentTab: (tabId: string) => Promise<void>;
  readonly copyLayersToPhoto: (request: LayerCopyRequest) => Promise<void>;
}

export interface LayerCarry {
  move(x: number, y: number): void;
  drop(x: number, y: number): void;
  end(): void;
}

let opensPhoto = false;
export const setLayerCarryOpensPhoto = (opens: boolean): void => { opensPhoto = opens; };

/**
 * A photo is opening under held layers: their release and Escape belong to the carry, which only notes them until the
 * photo is there. All other input still waits for the change of photos.
 */
export const layerCarryTakes = (event: Event): boolean => opensPhoto && (event.type === 'drop' || (event instanceof KeyboardEvent && event.key === 'Escape'));

let readActions: (() => LayerCarryActions) | null = null;

/** The canvas owns both actions, and the Layers panel stands outside it. */
export function useLayerCarryActions(actions: LayerCarryActions): void {
  const latest = useRef(actions);
  latest.current = actions;
  useEffect(() => {
    const read = () => latest.current;
    readActions = read;
    return () => { if (readActions === read) readActions = null; };
  }, []);
}

/** Whether the pointer is over a photo other than the open one: its half in Two Up, or its tab. */
export function pointsAtOtherPhoto(x: number, y: number): boolean {
  const under = document.elementFromPoint?.(x, y);
  if (under?.closest('[data-two-up-pane]')) return true;
  const tab = under?.closest<HTMLElement>('[data-document-tab]');
  return Boolean(tab) && tab!.dataset.documentTab !== useDocumentTabsStore.getState().activeTabId;
}

/** Shows where the layers would land and copies them there. What it draws loads at the first use, and catches up with the pointer then. */
export function carryLayers(drag: LayerCarryDrag): LayerCarry {
  let session: LayerCarry | null = null;
  let ended = false;
  let last: { x: number; y: number; drops: boolean } | null = null;
  const read = readActions;
  if (read) void import('./layerCarrySession').then(({ openLayerCarry }) => {
    if (ended) return;
    session = openLayerCarry(drag, read);
    if (last?.drops) session?.drop(last.x, last.y);
    else if (last) session?.move(last.x, last.y);
  }).catch(() => { /* The layers stay where they were. */ });
  return {
    move: (x, y) => { if (session) session.move(x, y); else last = { x, y, drops: false }; },
    drop: (x, y) => { if (session) session.drop(x, y); else last = { x, y, drops: true }; },
    end: () => { ended = true; session?.end(); },
  };
}
