import { useEffect, useRef, useState, type RefObject } from 'react';

import type { EncodeOptions, PixelBuffer } from '@/lib/export/exportFormats';
import type { ExportPreviewSample } from '@/lib/export/previewEstimate';
import type { ExportPreviewView, PreviewBox, PreviewRect } from './exportPreviewView';

interface SourceRect { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
interface DetailPixels { readonly rect: SourceRect; readonly pixels: PixelBuffer }

/** Part of the file at its own pixels, laid over the small picture of the whole. */
export interface ExportPreviewPatch extends PreviewRect {
  readonly src: string;
  /** The same part before compression, once something asked for it. */
  readonly original: string | null;
}

interface HeldPatch { readonly source: string; readonly optionsKey: string; readonly rect: SourceRect; readonly src: string; readonly original: string | null }

/** Read past each side of the frame, as a share of the frame, so a short drag stays inside what is already there. */
const DETAIL_MARGIN = 0.2;
/** JPEG and WebP compress in blocks counted from the file's corner; a part cut on their grid shows the file's own blocks. */
const BLOCK_GRID = 16;

/** From here in, a file too large to preview whole is encoded where the person looks; further out the small picture is enough. */
export const SAMPLE_DETAIL_ZOOM = 0.5;

/** The middle of the photo, read with the size estimate and large enough to fill the frame: 100% opens on it at once. */
export function exportSampleRegion(width: number, height: number): SourceRect {
  const w = Math.min(960, width), h = Math.min(720, height);
  const middle = (extent: number, part: number) => Math.floor((extent - part) / 2 / BLOCK_GRID) * BLOCK_GRID;
  return { x: middle(width, w), y: middle(height, h), w, h };
}

/** Where the photo sits in the file: a square export centres it between its bars. */
function photoInFile(photo: PreviewBox, options: EncodeOptions): { scale: number; left: number; top: number } {
  const { squareSize } = options;
  if (squareSize === undefined) return { scale: options.scale ?? 1, left: 0, top: 0 };
  const scale = squareSize / Math.max(photo.width, photo.height);
  return { scale, left: (squareSize - photo.width * scale) / 2, top: (squareSize - photo.height * scale) / 2 };
}

function sourceRect(shown: PreviewRect, photo: PreviewBox, options: EncodeOptions, margin: number, grid: number): SourceRect | null {
  const at = photoInFile(photo, options);
  const span = (start: number, extent: number, offset: number, limit: number): [number, number] => {
    const from = (start - extent * margin - offset) / at.scale, to = (start + extent * (1 + margin) - offset) / at.scale;
    const low = Math.max(0, Math.floor(from / grid) * grid);
    return [low, Math.min(limit, Math.ceil(to / grid) * grid) - low];
  };
  const [x, w] = span(shown.left, shown.width, at.left, photo.width);
  const [y, h] = span(shown.top, shown.height, at.top, photo.height);
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

const covers = (outer: SourceRect, inner: SourceRect) => outer.x <= inner.x && outer.y <= inner.y
  && outer.x + outer.w >= inner.x + inner.w && outer.y + outer.h >= inner.y + inner.h;

function patchPlace(rect: SourceRect, photo: PreviewBox, options: EncodeOptions): PreviewRect {
  const at = photoInFile(photo, options);
  return { left: at.left + rect.x * at.scale, top: at.top + rect.y * at.scale, width: rect.w * at.scale, height: rect.h * at.scale };
}

async function decodedUrl(blob: Blob): Promise<string> {
  const src = URL.createObjectURL(blob);
  const image = new Image();
  image.src = src;
  // Decoded before it is shown, so a new part never flashes empty.
  if (typeof image.decode === 'function') await image.decode().catch(() => undefined);
  return src;
}

/**
 * A file too large to preview whole is encoded where the person looks: the part inside the frame, again when a drag
 * leaves it or a setting changes. One part at a time, always the newest place and setting.
 */
export function useExportPreviewDetail(props: {
  /** False while the whole picture is enough. */
  active: boolean;
  view: ExportPreviewView;
  photo: PreviewBox;
  /** Names the pixels: another photo, or an edit to it, is another source. */
  source: string;
  options: EncodeOptions;
  optionsKey: string;
  wantsOriginal: boolean;
  /** The middle region (`exportSampleRegion`) as the size estimate read and encoded it. */
  middle: { src: string | null; read: RefObject<{ key: string; sample: ExportPreviewSample } | null> };
  read: (rect: SourceRect, signal: AbortSignal) => Promise<PixelBuffer | null>;
}): { patch: ExportPreviewPatch | null; busy: boolean } {
  const { active, view, source, optionsKey, wantsOriginal } = props;
  const [held, setHeld] = useState<HeldPatch | null>(null);
  const [busy, setBusy] = useState(false);
  const live = useRef(props);
  live.current = props;
  const heldRef = useRef<HeldPatch | null>(null);
  const pixelsRef = useRef<(DetailPixels & { source: string }) | null>(null);
  const followRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const { signal } = controller;
    const step = async () => {
      const { options, optionsKey: key, wantsOriginal: withOriginal, photo, middle, read } = live.current;
      const shown = view.getShown();
      const needed = shown && sourceRect(shown, photo, options, 0, 1);
      if (!shown || !needed) return;
      const last = heldRef.current?.source === source ? heldRef.current : null;
      const inside = last !== null && covers(last.rect, needed);
      if (inside && last.optionsKey === key && (last.original !== null || !withOriginal)) return;
      setBusy(true);
      let from = pixelsRef.current?.source === source && covers(pixelsRef.current.rect, needed) ? pixelsRef.current : null;
      if (!from) {
        const middleRect = exportSampleRegion(photo.width, photo.height);
        const ready = middle.read.current?.key.startsWith(source + ':') && covers(middleRect, needed) ? middle.read.current.sample.visible : null;
        const rect = ready ? middleRect : sourceRect(shown, photo, options, DETAIL_MARGIN, BLOCK_GRID)!;
        const pixels = ready ?? await read(rect, signal);
        if (signal.aborted || !pixels) return;
        from = { source, rect, pixels };
        pixelsRef.current = from;
      }
      const { encodePreviewInWorker } = await import('@/lib/export/encoderWorker');
      const partOptions: EncodeOptions = { ...options, resize: undefined, scale: photoInFile(photo, options).scale, squareSize: undefined };
      const same = last !== null && last.rect === from.rect;
      const src = same && last.optionsKey === key ? last.src
        : await decodedUrl((await encodePreviewInWorker(from.pixels, partOptions, signal)).blob);
      // The original does not change with Quality, so the one made for this part stays.
      const original = same && last.original !== null ? last.original : !withOriginal ? null
        : await decodedUrl((await encodePreviewInWorker(from.pixels, { ...partOptions, format: 'png', quality: 1 }, signal)).blob);
      if (signal.aborted) {
        if (src !== last?.src) URL.revokeObjectURL(src);
        if (original !== null && original !== last?.original) URL.revokeObjectURL(original);
        return;
      }
      heldRef.current = { source, optionsKey: key, rect: from.rect, src, original };
      setHeld(heldRef.current);
    };
    let running = false, again = false;
    const follow = () => {
      again = true;
      if (running) return;
      running = true;
      void (async () => {
        while (again && !signal.aborted) {
          again = false;
          // A part that cannot be read leaves the whole picture in its place; the next move tries again.
          await step().catch(() => undefined);
        }
        running = false;
        if (!signal.aborted) setBusy(false);
      })();
    };
    followRef.current = follow;
    follow();
    const unsubscribe = view.subscribeShown(follow);
    return () => {
      unsubscribe();
      controller.abort();
      followRef.current = null;
      heldRef.current = null;
      pixelsRef.current = null;
      setHeld(null);
      setBusy(false);
    };
  }, [active, source, view]);

  useEffect(() => { followRef.current?.(); }, [optionsKey, wantsOriginal]);

  const src = held?.src ?? null, original = held?.original ?? null;
  useEffect(() => () => { if (src) URL.revokeObjectURL(src); }, [src]);
  useEffect(() => () => { if (original) URL.revokeObjectURL(original); }, [original]);

  const { photo, options, middle } = props;
  const patch = !active ? null
    : held && held.source === source ? { src: held.src, original: held.original, ...patchPlace(held.rect, photo, options) }
      : middle.src ? { src: middle.src, original: null, ...patchPlace(exportSampleRegion(photo.width, photo.height), photo, options) } : null;
  return { patch, busy: active && busy };
}
