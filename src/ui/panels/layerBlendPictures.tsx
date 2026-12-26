import { useLayoutEffect, useRef } from 'react';

import { passThroughGroupEligibility } from '@/engine/groupCompositing';
import { layerDocumentBounds } from '@/lib/layer/layerTransform';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { clippingBaseForLayer } from '@/model/LayerClipping';
import { SkeletonSheen } from '@/ui/primitives/SkeletonSheen';
import { ROW_CHECKER_CLASS } from './LayerRowParts';
import { useSmallPicture, type SmallPictureShelf } from './adjust/useSmallPhotoPictures';

/** The box of `MenuPicture`, in CSS pixels. */
const PICTURE = { width: 36, height: 24 } as const;
/** The least part of the photo's longer side one picture spans: below it, the drawing's 256 px limit would blur it. */
const LEAST_SPAN = (PICTURE.width * 1.5) / 256;

/** The part of the photo the pictures show, in document pixels. */
export interface BlendPictureFrame { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

/** Whether anything is drawn under this layer for it to blend with. Inside an isolated group only the group's own layers count. */
export function layerHasBackdrop(document: Document, layer: Layer): boolean {
  const seen = new Set<string>();
  const draws = (candidate: Layer): boolean => candidate.visible && candidate.opacity > 0 && candidate.type !== 'adjustment'
    && (candidate.type !== 'group' || document.layers.some((child) => child.parentId === candidate.id && child.visible));
  for (let node: Layer | undefined = layer; node && !seen.has(node.id);) {
    const { id, parentId }: Layer = node;
    seen.add(id);
    const index = document.layers.indexOf(node);
    if (document.layers.some((candidate, at) => at < index && candidate.parentId === parentId && draws(candidate))) return true;
    node = parentId ? document.layers.find((candidate) => candidate.id === parentId) : undefined;
    if (node && !passThroughGroupEligibility(node).eligible) return false;
    if (node?.clipToBelow) {
      const base = clippingBaseForLayer(document.layers, node.id);
      return Boolean(base && draws(base));
    }
  }
  return false;
}

/** The middle of the layer, filling the picture: the photo round it looks the same in every mode, so any of it is wasted. */
export function blendPictureFrame(document: Document, layer: Layer | null): BlendPictureFrame {
  const ratio = PICTURE.width / PICTURE.height;
  const widest = Math.min(document.width, document.height * ratio);
  const whole = { x: 0, y: 0, w: document.width, h: document.height };
  const bounds = layer && layer.type !== 'group' && layer.type !== 'adjustment' ? layerDocumentBounds(layer) : whole;
  const left = Math.max(0, bounds.x), top = Math.max(0, bounds.y);
  const right = Math.min(document.width, bounds.x + bounds.w), bottom = Math.min(document.height, bounds.y + bounds.h);
  const seen = right > left && bottom > top ? { x: left, y: top, w: right - left, h: bottom - top } : whole;
  const w = Math.min(widest, Math.max(Math.min(seen.w, seen.h * ratio), Math.max(document.width, document.height) * LEAST_SPAN));
  const h = w / ratio;
  const within = (centre: number, size: number, limit: number) => Math.min(limit - size, Math.max(0, centre - size / 2));
  return { x: within(seen.x + seen.w / 2, w, document.width), y: within(seen.y + seen.h / 2, h, document.height), w, h };
}

/** The size the whole photo is drawn at so that `frame` fills one picture. */
export function blendPictureTile(document: Document, frame: BlendPictureFrame): { width: number; height: number } {
  const scale = PICTURE.width / frame.w;
  return { width: document.width * scale, height: document.height * scale };
}

/** The photo with this mode on the layer in hand; a sheen until it lands, and an empty tile when it cannot be drawn. */
export function BlendModePicture({ documentWidth, frame, index, mode, shelf }: {
  readonly documentWidth: number;
  readonly frame: BlendPictureFrame;
  readonly index: number;
  readonly mode: string;
  readonly shelf: SmallPictureShelf;
}) {
  const picture = useSmallPicture(shelf, mode);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const context = picture ? canvas?.getContext('2d') : null;
    if (!canvas || !context || !picture) return;
    const scale = picture.width / documentWidth;
    canvas.width = Math.max(1, Math.round(frame.w * scale));
    canvas.height = Math.max(1, Math.round(frame.h * scale));
    const image = context.createImageData(picture.width, picture.height);
    image.data.set(picture.data);
    context.putImageData(image, -Math.round(frame.x * scale), -Math.round(frame.y * scale));
  }, [documentWidth, frame, picture]);
  return (
    <span className="relative block h-full w-full overflow-hidden rounded-inner"
      data-blend-picture={picture ? 'drawn' : picture === null ? 'none' : 'waiting'}>
      {picture ? <canvas className={'absolute inset-0 h-full w-full object-cover ' + ROW_CHECKER_CLASS} ref={canvasRef}
        style={{ animation: 'wait-arrive var(--mo-swap) var(--ease-out) backwards' }} /> : null}
      {picture === undefined ? <SkeletonSheen index={index} /> : null}
    </span>
  );
}
