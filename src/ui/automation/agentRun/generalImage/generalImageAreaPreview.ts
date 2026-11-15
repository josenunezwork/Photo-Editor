import { useEffect, useMemo, useState } from 'react';
import { uint8ArrayToArrayBuffer } from '@/lib/export/encode';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import {
  downsampleAreaSourceRgba,
  type AreaEditCropPlan,
  type AreaEditRect,
} from '@/lib/automation/generalImage/areaEdit';
import type { GeneralImageCapture, GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { renderGeneralImageAreaPreviewPatch } from '@/ui/canvas/agent/generalImage/generalImageCanvasHost';

/**
 * Screen-stage PNG preview cap per ADR 0106: Keep composites directly at full native document resolution,
 * while the ephemeral `<img>` preview before Keep avoids multi-second JS deflate on 16–48 MP full-frame masks.
 */
export const MAX_AREA_PREVIEW_EDGE = 1600;

export function scaleAreaPreviewPatch(
  compositedCropRgba: Uint8Array,
  cropWidth: number,
  cropHeight: number,
  maxEdge: number = MAX_AREA_PREVIEW_EDGE,
): Readonly<{ data: Uint8Array; width: number; height: number }> {
  const longest = Math.max(cropWidth, cropHeight);
  if (longest <= maxEdge || maxEdge < 1) {
    return { data: compositedCropRgba, width: cropWidth, height: cropHeight };
  }
  const scale = maxEdge / longest;
  const width = Math.max(1, Math.round(cropWidth * scale));
  const height = Math.max(1, Math.round(cropHeight * scale));
  return {
    data: downsampleAreaSourceRgba(compositedCropRgba, cropWidth, cropHeight, width, height),
    width,
    height,
  };
}

export type GeneralImageAreaFrameStyle = Readonly<{
  left: string;
  top: string;
  width: string;
  height: string;
}>;

/** Projects a crop rectangle inside the full-document canvas frame as percentages. */
export function generalImageAreaCropFrame(
  cropRect: AreaEditRect,
  documentSize: Readonly<{ width: number; height: number }>,
): GeneralImageAreaFrameStyle | null {
  if (
    documentSize.width <= 0
    || documentSize.height <= 0
    || cropRect.width <= 0
    || cropRect.height <= 0
  ) {
    return null;
  }
  const clamp = (value: number) => Math.min(100, Math.max(0, value));
  const left = clamp((cropRect.x / documentSize.width) * 100);
  const top = clamp((cropRect.y / documentSize.height) * 100);
  const right = clamp(((cropRect.x + cropRect.width) / documentSize.width) * 100);
  const bottom = clamp(((cropRect.y + cropRect.height) / documentSize.height) * 100);
  if (right <= left || bottom <= top) return null;
  return {
    left: `${String(left)}%`,
    top: `${String(top)}%`,
    width: `${String(right - left)}%`,
    height: `${String(bottom - top)}%`,
  };
}

/**
 * Maps a document-wide Compare split percentage (`0..100`) or Hold-Before toggle into a local `clip-path`
 * on the positioned crop patch so the split line aligns to the exact pixel on the photo.
 */
export function generalImageAreaClipPath(
  cropRect: AreaEditRect,
  documentWidth: number,
  splitPercent: number,
  before: boolean,
): string {
  if (before) return 'inset(0 0 0 100%)';
  if (splitPercent <= 0 || documentWidth <= 0 || cropRect.width <= 0) return 'inset(0 0 0 0%)';
  const splitDocX = (splitPercent / 100) * documentWidth;
  const localPercent = Math.min(100, Math.max(0, ((splitDocX - cropRect.x) / cropRect.width) * 100));
  return `inset(0 0 0 ${String(localPercent)}%)`;
}

/** Projects a worker-reported region from cropped request coordinates into full-document percentages. */
export function generalImageAreaRegionFrame(
  bounds: Readonly<{ x: number; y: number; width: number; height: number }>,
  areaEdit: AreaEditCropPlan,
): GeneralImageAreaFrameStyle | null {
  if (
    areaEdit.requestWidth <= 0
    || areaEdit.requestHeight <= 0
    || areaEdit.documentWidth <= 0
    || areaEdit.documentHeight <= 0
    || bounds.width <= 0
    || bounds.height <= 0
  ) {
    return null;
  }
  const scaleX = areaEdit.cropRect.width / areaEdit.requestWidth;
  const scaleY = areaEdit.cropRect.height / areaEdit.requestHeight;
  const docX = areaEdit.cropRect.x + bounds.x * scaleX;
  const docY = areaEdit.cropRect.y + bounds.y * scaleY;
  const docW = bounds.width * scaleX;
  const docH = bounds.height * scaleY;
  const clamp = (value: number) => Math.min(100, Math.max(0, value));
  const left = clamp((docX / areaEdit.documentWidth) * 100);
  const top = clamp((docY / areaEdit.documentHeight) * 100);
  const right = clamp(((docX + docW) / areaEdit.documentWidth) * 100);
  const bottom = clamp(((docY + docH) / areaEdit.documentHeight) * 100);
  if (right <= left || bottom <= top) return null;
  return {
    left: `${String(left)}%`,
    top: `${String(top)}%`,
    width: `${String(right - left)}%`,
    height: `${String(bottom - top)}%`,
  };
}

export function generalImageResultMatchesAreaDocument(
  openDocument: Readonly<{ id: string; width: number; height: number }> | null,
  documentId: string,
  areaEdit: AreaEditCropPlan,
  pixels: Readonly<{ width: number; height: number }>,
): boolean {
  return openDocument !== null
    && openDocument.id === documentId
    && openDocument.width === areaEdit.documentWidth
    && openDocument.height === areaEdit.documentHeight
    && pixels.width === areaEdit.requestWidth
    && pixels.height === areaEdit.requestHeight;
}

export interface GeneralImageAreaPreviewState {
  readonly areaScoped: boolean;
  readonly areaEdit: AreaEditCropPlan | null;
  readonly patchUrl: string | null;
  readonly frameStyle: GeneralImageAreaFrameStyle | null;
}

/** Renders the live feathered full-resolution crop patch over the photo before Keep. */
export function useGeneralImageAreaPreview(
  sourceCapture: GeneralImageCapture | null | undefined,
  pixels: GeneralImagePixels | null,
): GeneralImageAreaPreviewState {
  const areaEdit = sourceCapture?.areaEdit ?? null;
  const binding = sourceCapture?.binding ?? null;
  const areaScoped = Boolean(areaEdit || sourceCapture?.selectionMask);
  const [patchUrl, setPatchUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!areaEdit || !binding || !pixels) {
      setPatchUrl(null);
      return undefined;
    }
    const rendered = renderGeneralImageAreaPreviewPatch(binding, pixels, 'replacement');
    if (!rendered) {
      setPatchUrl(null);
      return undefined;
    }
    const previewPatch = scaleAreaPreviewPatch(
      rendered.compositedCropRgba,
      rendered.plan.cropRect.width,
      rendered.plan.cropRect.height,
    );
    const png = encodeRgba8Png(previewPatch);
    const nextUrl = URL.createObjectURL(new Blob([uint8ArrayToArrayBuffer(png)], { type: 'image/png' }));
    setPatchUrl(nextUrl);
    return () => {
      URL.revokeObjectURL(nextUrl);
    };
  }, [areaEdit, binding, pixels]);

  const frameStyle = useMemo(
    () => (areaEdit ? generalImageAreaCropFrame(areaEdit.cropRect, { width: areaEdit.documentWidth, height: areaEdit.documentHeight }) : null),
    [areaEdit],
  );

  return { areaScoped, areaEdit, patchUrl, frameStyle };
}
