import { createElement, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import type { Compositor } from '@/engine/Compositor';
import { layerHasVisibleAncestry, sourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { REPAIR_AMOUNT } from '@/lib/repairChoices';
import { documentHistoryShortcut } from '@/lib/shell/shortcutBoundaries';
import type { ShowNotification } from '@/lib/platform/notifications';
import type { Document as EditorDocument } from '@/model/Document';
import { findLayerById, layerSourceSize, type Layer } from '@/model/Layer';
import type { Point } from '@/model/types';
import { useEditorStore } from '@/state/editorStore';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';
import { showDocumentEditSuccess } from '@/ui/canvas/documentEditNotifications';
import { healLayerRefusal } from '@/ui/canvas/hooks/gesturePolicies';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { Slider } from '@/ui/primitives/Slider';
import { commitCleanedRegionPatches, type CleanedRegionPatch } from './commitCleanedRegionPatches';
import { hasVisibleAlpha } from './coverage';
import { healReadableLayer } from './healTurnedLayer';
import { spotHealLayerIsEligible } from './strokeSamples';
import type { WholeLayerPixelOpRun } from './wholeLayerPixelOpRun';

const READ_ROWS = 512;
const BTN = 'btn focus-ring mo-press inline-flex h-7 items-center rounded border border-transparent px-2.5 text-[12px] font-medium ';

export interface FindOverlayTarget { readonly document: EditorDocument; readonly layer: Layer; readonly bridge: LayerResourceBridge }

export function chooseFindOverlayTarget(editIsActive: () => boolean, copy: { readonly unreadable: string; readonly hidden: string; readonly busy: string }): FindOverlayTarget | string {
  const { document, resourceBridge: bridge } = useEditorStore.getState();
  if (!document || !bridge) return copy.unreadable;
  const layer = findLayerById(document.layers, document.activeLayerId ?? '') ?? null;
  if (!layer || !spotHealLayerIsEligible(layer) || layer.text || layer.vector || layer.smartObject) return healLayerRefusal(document, layer);
  if (!layerHasVisibleAncestry(document, layer)) return copy.hidden;
  return editIsActive() ? copy.busy : { document, layer, bridge };
}

export function useFindOverlayTarget(editIsActive: () => boolean, copy: { readonly unreadable: string; readonly hidden: string; readonly busy: string }, close: () => void): FindOverlayTarget | string | null {
  const [target] = useState(() => chooseFindOverlayTarget(editIsActive, copy));
  const [openedWith] = useState(() => useEditorStore.getState().activeTool);
  const document = useEditorStore((s) => s.document), activeTool = useEditorStore((s) => s.activeTool);
  const current = (typeof target === 'string' || document === target.document) && activeTool === openedWith;
  useEffect(() => { if (!current) close(); }, [close, current]);
  return current ? target : null;
}

export async function readLayerPixelsSrgb(compositor: Compositor, layer: Layer, signal: AbortSignal): Promise<Uint8Array<ArrayBuffer> | null> {
  const { w, h } = layerSourceSize(layer), pixels = new Uint8Array(w * h * 4), readable = healReadableLayer(layer);
  for (let y = 0; y < h; y += READ_ROWS) {
    const rows = await compositor.readLayerRegionPixelsSrgbAsync(readable, { x: 0, y, w, h: Math.min(READ_ROWS, h - y) });
    if (!rows || signal.aborted) return null;
    pixels.set(rows.data, y * w * 4);
  }
  return pixels;
}

export const layerPixelsAreEmpty = (pixels: Uint8Array): boolean => !hasVisibleAlpha(pixels);

export function useFindOverlayFocus(overlayRef: RefObject<HTMLDivElement | null>, dataAttr: string): void {
  useLayoutEffect(() => {
    overlayRef.current?.focus({ preventScroll: true });
    return () => {
      const active = globalThis.document.activeElement;
      if (!active || active === globalThis.document.body || active.closest(`[${dataAttr}]`)) globalThis.document.getElementById('canvas-workspace')?.focus({ preventScroll: true });
    };
  }, [dataAttr, overlayRef]);
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => { if (!globalThis.document.activeElement?.closest(`[${dataAttr}]`)) overlayRef.current?.focus({ preventScroll: true }); });
    return () => window.cancelAnimationFrame(frame);
  }, [dataAttr, overlayRef]);
}

export function shouldPassFindOverlayKey(event: KeyboardEvent<HTMLElement>): boolean {
  const cmd = event.metaKey || event.ctrlKey;
  return event.key === ' ' || event.key === 'Tab' || (cmd && /^[-+=_01]$/u.test(event.key))
    || Boolean(documentHistoryShortcut(event)) || (cmd && event.key.toLowerCase() === 'k' && !event.shiftKey)
    || event.nativeEvent.isComposing || event.key === 'Shift' || event.key === 'Alt';
}

export function panOverlayPointIntoView(layer: Layer, pt: Point, overlay: HTMLDivElement | null): Point {
  const vp = useEditorStore.getState().viewport, at = sourceToDocumentPoint(layer, pt), box = overlay?.getBoundingClientRect();
  let x = vp.panX + at.x * vp.zoom, y = vp.panY + at.y * vp.zoom;
  if (box && (x < 24 || y < 24 || x > box.width - 24 || y > box.height - 24)) {
    useEditorStore.getState().setViewport({ panX: vp.panX + box.width / 2 - x, panY: vp.panY + box.height / 2 - y });
    x = box.width / 2; y = box.height / 2;
  }
  return { x, y };
}

export function runOverlayWorker<Req, Res extends { readonly kind: string }, K extends Res['kind']>(
  create: () => Worker, request: Req, answer: K, transfers: Transferable[], signal: AbortSignal, errorMessage: string, onProgress?: (fraction: number) => void,
): Promise<Extract<Res, { kind: K }> | null> {
  if (signal.aborted) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const worker = create();
    const settle = (fn: () => void) => { signal.removeEventListener('abort', stop); worker.terminate(); fn(); };
    const stop = () => settle(() => resolve(null));
    const fail = () => settle(() => reject(new Error(errorMessage)));
    signal.addEventListener('abort', stop, { once: true });
    worker.onerror = fail; worker.onmessageerror = fail;
    worker.onmessage = ({ data }: MessageEvent<Res>) => {
      if (data.kind === 'progress' && 'fraction' in data) onProgress?.(data.fraction as number);
      else if (data.kind === answer) settle(() => resolve(data as Extract<Res, { kind: K }>));
      else fail();
    };
    worker.postMessage(request, transfers);
  });
}

export function useFindOverlayEscape(onStop: () => void): void {
  const stopRef = useRef(onStop);
  stopRef.current = onStop;
  // The status bar promises "Esc closes it"; honor Escape even when focus moved to a panel, unless a dialog or menu owns it.
  useEffect(() => addCanvasKeyListener(window, 'keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    if (globalThis.document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return;
    const el = event.target instanceof HTMLElement ? event.target : null;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
    event.preventDefault();
    stopRef.current();
  }), []);
}

export interface FindOverlayBarProps {
  readonly className: string; readonly dataAttr: 'data-find-specks' | 'data-find-cables'; readonly busy: boolean; readonly progress: number | null;
  readonly status: string; readonly leftOutText: string | null; readonly srStatus: string | null;
  readonly slider?: { readonly value: number; readonly defaultValue: number; readonly label: string; readonly low: string; readonly high: string; readonly tooltip: string; readonly valueText: string; readonly onChange: (next: number) => void } | null;
  readonly extra?: ReactNode;
  readonly cancelLabel: string; readonly actionLabel: string | null; readonly actionDisabled: boolean;
  readonly onCancel: () => void; readonly onAction: () => void; readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void; readonly footer?: ReactNode;
}

/** Synchronously validates live document state, commits patches as one History step, and shows the Undo toast. */
export function commitFindOverlayPatches(
  patches: readonly CleanedRegionPatch[],
  opts: {
    readonly target: FindOverlayTarget; readonly compositor: Compositor; readonly compositorRef: RefObject<Compositor | null>;
    readonly dirtyRef: { current: boolean }; readonly editIsActive: () => boolean;
    readonly commitLayerTileCommand: WholeLayerPixelOpRun['commitLayerTileCommand']; readonly showToast: ShowNotification;
    readonly tileSize: number; readonly historyLabel: string; readonly changedCopy: string; readonly doneCopy: string;
    readonly onDone: () => void; readonly onAbortClose: () => void;
  },
): boolean {
  const live = useEditorStore.getState();
  if (live.document !== opts.target.document || live.resourceBridge !== opts.target.bridge || opts.compositorRef.current !== opts.compositor || opts.editIsActive()) {
    opts.showToast(opts.changedCopy, 'info'); opts.onAbortClose(); return false;
  }
  live.assertDocumentMutationAuthority(undefined);
  const size = layerSourceSize(opts.target.layer), readable = healReadableLayer(opts.target.layer);
  let witness: ReturnType<WholeLayerPixelOpRun['commitLayerTileCommand']> = null;
  commitCleanedRegionPatches(patches, {
    bridge: opts.target.bridge, layerId: opts.target.layer.id, size,
    read: (rect) => opts.compositor.readLayerRegionPixelsSrgb(readable, rect),
    commit: (diff) => { witness = opts.commitLayerTileCommand(opts.historyLabel, opts.target.layer.id, diff, { consumesFreshCanvas: true }); return witness !== null; },
  }, opts.tileSize);
  opts.dirtyRef.current = true;
  showDocumentEditSuccess(opts.showToast, opts.doneCopy, witness);
  opts.onDone();
  return true;
}

export function FindOverlayBar(p: FindOverlayBarProps) {
  return createElement('div', { className: p.className, [p.dataAttr]: 'bar', onKeyDown: p.onKeyDown, onPointerDown: (e: { stopPropagation(): void }) => e.stopPropagation() },
    createElement('div', { className: 'flex min-h-7 min-w-0 flex-auto items-center gap-2 rounded bg-input px-2 text-[12px]' },
      p.busy ? createElement(BusyMark, { progress: p.progress }) : null,
      createElement('span', { className: 'numeric min-w-[4.5rem] shrink-0 whitespace-nowrap text-primary', role: 'status' },
        p.status,
        p.leftOutText ? createElement('span', { className: 'text-secondary' }, ` · ${p.leftOutText}`) : null,
        p.srStatus ? createElement('span', { className: 'sr-only' }, p.srStatus) : null,
      ),
      p.slider ? createElement('span', { className: 'flex shrink-0 items-center gap-2 text-secondary' },
        createElement('span', { 'aria-hidden': true }, p.slider.low),
        createElement('span', { className: 'w-24 min-[1360px]:w-32' }, createElement(Slider, { defaultValue: p.slider.defaultValue, label: p.slider.label, ...REPAIR_AMOUNT, onChange: p.slider.onChange, tooltip: p.slider.tooltip, value: p.slider.value, valueText: p.slider.valueText })),
        createElement('span', { 'aria-hidden': true }, p.slider.high),
      ) : null,
      p.extra ?? null,
    ),
    createElement('div', { className: 'flex shrink-0 items-center gap-1' },
      createElement('button', { className: BTN + 'btn-quiet bg-button-fill text-primary hover:bg-button-fill-hover', onClick: p.onCancel, type: 'button' }, p.cancelLabel),
      p.actionLabel ? createElement('button', { className: BTN + 'btn-solid numeric bg-action text-on-action hover:bg-action-hover disabled:opacity-dim', disabled: p.actionDisabled, onClick: p.onAction, type: 'button' }, p.actionLabel) : null,
    ),
    p.footer,
  );
}
