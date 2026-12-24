import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { useEffect, useMemo, useState } from 'react';
import { uint8ArrayToArrayBuffer } from '@/lib/export/exportFormats';
import { encodeGeneralImagePng } from '@/lib/automation/generalImage/pixels';
import {
  downsampleAreaSourceRgba,
  type AreaEditCropPlan,
  type AreaEditRect,
} from '@/lib/automation/generalImage/areaEdit';
import type { GeneralImageAsset, GeneralImageCandidate, GeneralImageCapture, GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { generalImageInspectionCapture } from '@/lib/automation/generalImage/nativeInspection';
import type { WholePhotoScalePlan } from '@/lib/automation/generalImage/wholePhotoScale';
import type { GeneralImageFollowups } from '@/automationRuntime/generalImage/generalImageFollowupController';
import {
  getGeneralImageKeepProgress,
  renderGeneralImageAreaPreviewPatch,
  renderGeneralImageScaledPreviewPngAsync,
  subscribeGeneralImageKeepProgress,
} from '@/ui/canvas/agent/generalImage/generalImageLivePreview';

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
  const [loadedPatch, setLoadedPatch] = useState<{ binding: typeof binding; pixels: GeneralImagePixels; url: string } | null>(null);
  const patchUrl = loadedPatch?.binding === binding && loadedPatch.pixels === pixels ? loadedPatch.url : null;

  useEffect(() => {
    if (!areaEdit || !binding || !pixels) {
      setLoadedPatch(null);
      return undefined;
    }
    const rendered = renderGeneralImageAreaPreviewPatch(binding, pixels, 'replacement', true);
    if (!rendered) {
      setLoadedPatch(null);
      return undefined;
    }
    const previewPatch = scaleAreaPreviewPatch(
      rendered.compositedCropRgba,
      rendered.plan.cropRect.width,
      rendered.plan.cropRect.height,
    );
    if (previewPatch.data.length <= 262_144) {
      const url = URL.createObjectURL(new Blob([uint8ArrayToArrayBuffer(encodeRgba8Png(previewPatch))], { type: 'image/png' }));
      setLoadedPatch({ binding, pixels, url });
      return () => URL.revokeObjectURL(url);
    }
    let current = true;
    let nextUrl: string | null = null;
    void encodeGeneralImagePng(previewPatch.width, previewPatch.height, previewPatch.data).then(png => {
      if (!current) return;
      nextUrl = URL.createObjectURL(new Blob([uint8ArrayToArrayBuffer(png)], { type: 'image/png' }));
      setLoadedPatch({ binding, pixels, url: nextUrl });
    }, () => { if (current) setLoadedPatch(null); });
    return () => {
      current = false;
      if (nextUrl) URL.revokeObjectURL(nextUrl);
    };
  }, [areaEdit, binding, pixels]);

  const frameStyle = useMemo(
    () => (areaEdit ? generalImageAreaCropFrame(areaEdit.cropRect, { width: areaEdit.documentWidth, height: areaEdit.documentHeight }) : null),
    [areaEdit],
  );

  return { areaScoped, areaEdit, patchUrl, frameStyle };
}

export function generalImageResultMatchesScaledDocument(
  openDocument: Readonly<{ id: string; width: number; height: number }> | null,
  documentId: string,
  scaledPhoto: WholePhotoScalePlan,
  pixels: Readonly<{ width: number; height: number }>,
): boolean {
  return openDocument !== null
    && openDocument.id === documentId
    && openDocument.width === scaledPhoto.documentWidth
    && openDocument.height === scaledPhoto.documentHeight
    && pixels.width === scaledPhoto.requestWidth
    && pixels.height === scaledPhoto.requestHeight;
}

/** Projects a worker-reported region from scaled working-copy coordinates into full-document percentages. */
export function generalImageScaledRegionFrame(
  bounds: Readonly<{ x: number; y: number; width: number; height: number }>,
  scaledPhoto: WholePhotoScalePlan,
): GeneralImageAreaFrameStyle | null {
  if (scaledPhoto.requestWidth <= 0 || scaledPhoto.requestHeight <= 0 || bounds.width <= 0 || bounds.height <= 0) {
    return null;
  }
  const clamp = (value: number) => Math.min(100, Math.max(0, value));
  const left = clamp((bounds.x / scaledPhoto.requestWidth) * 100);
  const top = clamp((bounds.y / scaledPhoto.requestHeight) * 100);
  const right = clamp(((bounds.x + bounds.width) / scaledPhoto.requestWidth) * 100);
  const bottom = clamp(((bounds.y + bounds.height) / scaledPhoto.requestHeight) * 100);
  if (right <= left || bottom <= top) return null;
  return {
    left: `${String(left)}%`,
    top: `${String(top)}%`,
    width: `${String(right - left)}%`,
    height: `${String(bottom - top)}%`,
  };
}

export interface GeneralImageScaledPreviewState {
  readonly scaledPhoto: WholePhotoScalePlan | null;
  readonly previewUrl: string | null;
  readonly unavailable: boolean;
}

/** Renders the live difference-feathered screen-stage preview over a scaled whole photo before Keep. */
export function useGeneralImageScaledPreview(
  sourceCapture: GeneralImageCapture | null | undefined,
  pixels: GeneralImagePixels | null,
): GeneralImageScaledPreviewState {
  const scaledPhoto = sourceCapture?.scaledPhoto?.downscaled ? sourceCapture.scaledPhoto : null;
  const binding = sourceCapture?.binding ?? null;
  const [loadedPreview, setLoadedPreview] = useState<{ binding: typeof binding; pixels: GeneralImagePixels; url: string | null } | null>(null);
  const loaded = loadedPreview?.binding === binding && loadedPreview.pixels === pixels ? loadedPreview : null;
  const previewUrl = loaded?.url ?? null;

  useEffect(() => {
    if (!scaledPhoto || !binding || !pixels) {
      setLoadedPreview(null);
      return undefined;
    }
    let current = true;
    let nextUrl: string | null = null;
    void renderGeneralImageScaledPreviewPngAsync(binding, pixels).then(png => {
      if (!png) { if (current) setLoadedPreview({ binding, pixels, url: null }); return; }
      if (!current) return;
      nextUrl = URL.createObjectURL(new Blob([uint8ArrayToArrayBuffer(png)], { type: 'image/png' }));
      setLoadedPreview({ binding, pixels, url: nextUrl });
    }, () => { if (current) setLoadedPreview({ binding, pixels, url: null }); });
    return () => {
      current = false;
      if (nextUrl) URL.revokeObjectURL(nextUrl);
    };
  }, [binding, pixels, scaledPhoto]);

  return {
    scaledPhoto,
    previewUrl,
    unavailable: loaded !== null && loaded.url === null,
  };
}

/** Subscribes to full-size Keep progress while the delayed on-photo indicator is visible. */
export function useGeneralImageKeepProgress(enabled: boolean): number | null {
  const [progress, setProgress] = useState<number | null>(() => (enabled ? getGeneralImageKeepProgress() : null));
  useEffect(() => {
    if (!enabled) {
      setProgress(null);
      return undefined;
    }
    setProgress(getGeneralImageKeepProgress());
    return subscribeGeneralImageKeepProgress(setProgress);
  }, [enabled]);
  return progress;
}

/**
 * The capture Keep will publish to. A request sent after Keep, or a strength change on a kept result, reads the document
 * again inside the controller; the capture the panel sent first then belongs to a photo that is gone, so its full-size
 * pixels can no longer be read and a result over it is measured against the photo before that Keep.
 */
export function generalImageLiveCapture(
  followups: GeneralImageFollowups | null,
  source: GeneralImageAsset | null,
  sent: GeneralImageCapture,
): GeneralImageCapture {
  const live = followups?.capture() ?? (source ? generalImageInspectionCapture(source) : null);
  // Only whether the two are the same reading: which is newer is the session's to say. After Undo the revision can be the
  // same while the first capture can no longer be read, and a marked area is read at the same revision and source.
  return live && live.binding.documentId === sent.binding.documentId
    && (live.sourceKey !== sent.sourceKey || live.areaEdit !== sent.areaEdit
      || live.binding.revision !== sent.binding.revision || live.binding.generation !== sent.binding.generation) ? live : sent;
}

/**
 * What the photo shows for a finished result: the session's own pixels, never a copy reduced for the screen. Up to
 * 4.2 MP they are what Keep writes. Over that they are smaller than the photo, and fine detail still differs from Keep.
 */
export function generalImageShownPixels(
  candidate: Pick<GeneralImageCandidate, 'pixels' | 'upscale' | 'frame'>,
  followups: GeneralImageFollowups | null,
): GeneralImagePixels {
  if (candidate.upscale || candidate.frame) return candidate.pixels;
  return followups?.pixels() ?? candidate.pixels;
}

/** At actual size, only the visible native pixels need a detailed draft; the rest stays a bounded preview. */
export function useGeneralImageNativePreview(
  capture: GeneralImageCapture | null | undefined,
  pixels: GeneralImagePixels | null,
  viewport: Readonly<{ zoom: number; panX: number; panY: number }>,
  bounds: Readonly<{ width: number; height: number }>,
): Readonly<{ url: string | null; png: Uint8Array | null; rect: AreaEditRect | null }> {
  const plan = capture?.scaledPhoto;
  const binding = capture?.binding;
  const { zoom, panX, panY } = viewport;
  const width = bounds.width, height = bounds.height;
  const rect = useMemo(() => {
    if (!plan?.downscaled || zoom < 1 || width <= 0 || height <= 0) return null;
    const x = Math.max(0, Math.floor(-panX / zoom)), y = Math.max(0, Math.floor(-panY / zoom));
    const right = Math.min(plan.documentWidth, Math.ceil((width - panX) / zoom), x + MAX_AREA_PREVIEW_EDGE);
    const bottom = Math.min(plan.documentHeight, Math.ceil((height - panY) / zoom), y + MAX_AREA_PREVIEW_EDGE);
    return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
  }, [plan, zoom, panX, panY, width, height]);
  // The PNG's own bytes go with its address: a reader of the pixels takes them directly, never by fetching the address.
  const [loaded, setLoaded] = useState<Readonly<{ binding: typeof binding; pixels: GeneralImagePixels; rect: AreaEditRect; url: string; png: Uint8Array }> | null>(null);
  useEffect(() => {
    if (!binding || !pixels || !rect) return undefined;
    let current = true;
    let url: string | null = null;
    const timer = setTimeout(() => {
      // The canvas host has already loaded by now: it took the capture this binding belongs to.
      void import('@/ui/canvas/agent/generalImage/generalImageCanvasHost').then(host => host.renderGeneralImageNativePreviewPngAsync(binding, pixels, rect)).then(png => {
        if (!png || !current) return;
        url = URL.createObjectURL(new Blob([uint8ArrayToArrayBuffer(png)], { type: 'image/png' }));
        setLoaded({ binding, pixels, rect, url, png });
      }, () => {});
    }, 100);
    return () => { current = false; clearTimeout(timer); if (url) URL.revokeObjectURL(url); };
  }, [binding, pixels, rect]);
  const ready = loaded !== null && loaded.binding === binding && loaded.pixels === pixels && loaded.rect === rect ? loaded : null;
  return { url: ready?.url ?? null, png: ready?.png ?? null, rect };
}
