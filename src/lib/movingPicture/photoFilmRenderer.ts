import { countNoun } from '@/lib/shell/copyFormat';

import type { CropRect } from './movingPicturePlan';
import type { FilmFrameState, FilmTitleStyle } from './photoFilmPlan';

export type FilmDrawContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface FilmRenderVisuals {
  readonly title: string;
  readonly titleStyle: FilmTitleStyle;
  readonly closingText: string;
  readonly photoCount: number;
}

const CARD_BG = '#0d0d0f';
const EDITORIAL_BG = '#f5f4f1';
const EDITORIAL_INK = '#141416';
const EDITORIAL_SUBTLE = 'rgba(20, 20, 22, 0.56)';
const LIGHT_INK = '#fafaf8';
const LIGHT_SUBTLE = 'rgba(250, 250, 248, 0.68)';

const SANS_FONT = '-apple-system, BlinkMacSystemFont, "Helvetica Neue", "Segoe UI", sans-serif';
const SERIF_FONT = 'Georgia, "Iowan Old Style", "Palatino Linotype", serif';

/** Wraps text into at most `maxLines` balanced lines within `maxWidth`. */
function wrapTitleLines(ctx: FilmDrawContext, text: string, maxWidth: number, maxLines = 2): string[] {
  const clean = text.trim();
  if (!clean) return [];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (current) lines.push(current);
  if (lines.length > maxLines) lines.length = maxLines;
  return lines;
}

/** The colors along a photo's two free edges, spread softly outward, so a plain background simply runs on. */
const backdrops = new WeakMap<object, OffscreenCanvas>();
const EDGE_POINTS = 7;

function backdropOf({ height, source, width }: FilmPhotoDrawable, sideways: boolean): OffscreenCanvas | null {
  const known = backdrops.get(source);
  if (known) return known;
  const points = sideways ? new OffscreenCanvas(2, EDGE_POINTS) : new OffscreenCanvas(EDGE_POINTS, 2);
  const soft = new OffscreenCanvas(96, 96);
  const small = points.getContext('2d');
  const large = soft.getContext('2d');
  if (!small || !large) return null;
  small.imageSmoothingQuality = 'high';
  if (sideways) {
    const edge = width * 0.04;
    small.drawImage(source, 0, 0, edge, height, 0, 0, 1, EDGE_POINTS);
    small.drawImage(source, width - edge, 0, edge, height, 1, 0, 1, EDGE_POINTS);
  } else {
    const edge = height * 0.04;
    small.drawImage(source, 0, 0, width, edge, 0, 0, EDGE_POINTS, 1);
    small.drawImage(source, 0, height - edge, width, edge, 0, 1, EDGE_POINTS, 1);
  }
  large.imageSmoothingQuality = 'high';
  large.drawImage(points, 0, 0, 96, 96);
  backdrops.set(source, soft);
  return soft;
}

function drawPhotoLayer(
  ctx: FilmDrawContext,
  photo: FilmPhotoDrawable,
  crop: CropRect,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  const sideways = crop.width > photo.width + 1;
  if (sideways || crop.height > photo.height + 1) {
    const backdrop = backdropOf(photo, sideways);
    if (backdrop) ctx.drawImage(backdrop, 0, 0, backdrop.width, backdrop.height, x, y, width, height);
  }
  // The canvas itself leaves out what lies beyond the photo's edges.
  ctx.drawImage(photo.source, crop.x, crop.y, crop.width, crop.height, x, y, width, height);
}

interface PhotoLayer {
  readonly photo: FilmPhotoDrawable;
  readonly crop: CropRect;
  readonly alpha: number;
}

function drawEditorialPhotoFrame(
  ctx: FilmDrawContext,
  width: number,
  height: number,
  activePhotos: readonly PhotoLayer[],
  title: string,
  opacity: number,
  progress: number,
): void {
  const minSide = Math.min(width, height);
  // Uniform scale preserves exact `width / height` aspect ratio at every frame from framed matte to full bleed.
  const matteStrength = opacity;
  const innerScale = 1 - 0.24 * matteStrength;
  const innerW = Math.max(2, Math.round(width * innerScale));
  const innerH = Math.max(2, Math.round(height * innerScale));
  const innerX = Math.round((width - innerW) / 2);
  const innerY = Math.round((height - innerH) * 0.30);
  const padBottom = Math.max(0, height - (innerY + innerH));

  ctx.save();
  ctx.globalAlpha = matteStrength;
  ctx.fillStyle = EDITORIAL_BG;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();

  ctx.save();
  ctx.imageSmoothingQuality = 'high';
  for (let i = 0; i < activePhotos.length; i += 1) {
    const layer = activePhotos[i]!;
    if (layer.alpha <= 0.002) continue;
    ctx.globalAlpha = layer.alpha;
    drawPhotoLayer(ctx, layer.photo, layer.crop, innerX, innerY, innerW, innerH);
  }
  ctx.restore();

  if (title.trim() && matteStrength > 0.01) {
    ctx.save();
    ctx.globalAlpha = matteStrength;
    const fontSize = Math.round(Math.max(20, Math.min(minSide * 0.062, width * 0.048)));
    ctx.font = `400 ${fontSize.toString()}px ${SERIF_FONT}`;
    ctx.fillStyle = EDITORIAL_INK;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const lines = wrapTitleLines(ctx, title, width * 0.78, 2);
    const bandCenterY = innerY + innerH + padBottom * 0.50 + (1 - matteStrength) * 6 + progress * 2;
    const lineHeight = fontSize * 1.2;
    const startY = bandCenterY - ((lines.length - 1) * lineHeight) / 2;
    for (let i = 0; i < lines.length; i += 1) {
      ctx.fillText(lines[i]!, width / 2, startY + i * lineHeight);
    }
    ctx.restore();
  }
}

function drawCardTitle(
  ctx: FilmDrawContext,
  width: number,
  height: number,
  title: string,
  photoCount: number,
  opacity: number,
  progress: number,
): void {
  const minSide = Math.min(width, height);
  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.fillStyle = CARD_BG;
  ctx.fillRect(0, 0, width, height);

  const fontSize = Math.round(Math.max(26, Math.min(minSide * 0.088, width * 0.064)));
  ctx.font = `300 ${fontSize.toString()}px ${SANS_FONT}`;
  ctx.fillStyle = LIGHT_INK;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const lines = wrapTitleLines(ctx, title, width * 0.76, 2);
  const lineHeight = fontSize * 1.18;
  const driftY = (0.5 - progress) * Math.round(minSide * 0.012);
  const centerY = height * 0.49 + driftY;
  const startY = centerY - ((lines.length - 1) * lineHeight) / 2;
  for (let i = 0; i < lines.length; i += 1) {
    ctx.fillText(lines[i]!, width / 2, startY + i * lineHeight);
  }

  // Quiet hairline and photo count beneath the title.
  const subY = startY + lines.length * lineHeight + Math.round(minSide * 0.025);
  const ruleW = Math.round(Math.min(72, width * 0.06));
  ctx.fillStyle = 'rgba(250, 250, 248, 0.28)';
  ctx.fillRect(Math.round(width / 2 - ruleW / 2), Math.round(subY - minSide * 0.02), ruleW, 1);

  const subSize = Math.round(Math.max(14, minSide * 0.028));
  ctx.font = `400 ${subSize.toString()}px ${SANS_FONT}`;
  ctx.fillStyle = LIGHT_SUBTLE;
  ctx.fillText(countNoun(photoCount, 'photograph'), width / 2, subY + subSize * 0.5);
  ctx.restore();
}

function drawOverlayTitle(
  ctx: FilmDrawContext,
  width: number,
  height: number,
  title: string,
  opacity: number,
  progress: number,
): void {
  if (!title.trim() || opacity <= 0.005) return;
  const minSide = Math.min(width, height);
  ctx.save();
  ctx.globalAlpha = opacity;

  // Quiet bottom scrim so white type always stays effortlessly legible without looking heavy.
  const scrimTop = Math.round(height * 0.56);
  const grad = ctx.createLinearGradient(0, scrimTop, 0, height);
  grad.addColorStop(0, 'rgba(10, 10, 12, 0)');
  grad.addColorStop(0.55, 'rgba(10, 10, 12, 0.34)');
  grad.addColorStop(1, 'rgba(10, 10, 12, 0.66)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, scrimTop, width, height - scrimTop);

  const fontSize = Math.round(Math.max(24, Math.min(minSide * 0.076, width * 0.056)));
  ctx.font = `400 ${fontSize.toString()}px ${SANS_FONT}`;
  ctx.fillStyle = LIGHT_INK;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  const padX = Math.round(width * 0.075);
  const padBottom = Math.round(height * 0.09);
  const lines = wrapTitleLines(ctx, title, width - padX * 2, 2);
  const lineHeight = fontSize * 1.16;
  const driftY = (1 - progress) * Math.round(minSide * 0.008);
  for (let i = 0; i < lines.length; i += 1) {
    const y = height - padBottom - (lines.length - 1 - i) * lineHeight + driftY;
    ctx.fillText(lines[i]!, padX, y);
  }
  ctx.restore();
}

function drawClosingPicture(
  ctx: FilmDrawContext,
  width: number,
  height: number,
  visuals: FilmRenderVisuals,
  opacity: number,
  progress: number,
): void {
  if (opacity <= 0.005) return;
  const minSide = Math.min(width, height);
  const isEditorial = visuals.titleStyle === 'editorial';
  const label = (visuals.closingText || visuals.title).trim();

  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.fillStyle = isEditorial ? EDITORIAL_BG : CARD_BG;
  ctx.fillRect(0, 0, width, height);

  if (label) {
    const fontSize = Math.round(Math.max(20, Math.min(minSide * 0.06, width * 0.044)));
    ctx.font = isEditorial
      ? `400 ${fontSize.toString()}px ${SERIF_FONT}`
      : `300 ${fontSize.toString()}px ${SANS_FONT}`;
    ctx.fillStyle = isEditorial ? EDITORIAL_INK : LIGHT_INK;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const lines = wrapTitleLines(ctx, label, width * 0.72, 2);
    const lineHeight = fontSize * 1.2;
    // Gentle settle into stillness at the end of the film.
    const fadeOutTail = progress > 0.82 ? 1 - (progress - 0.82) / 0.18 : 1;
    ctx.globalAlpha = opacity * (0.25 + 0.75 * fadeOutTail);
    const startY = height * 0.5 - ((lines.length - 1) * lineHeight) / 2;
    for (let i = 0; i < lines.length; i += 1) {
      ctx.fillText(lines[i]!, width / 2, startY + i * lineHeight);
    }
    const subSize = Math.round(Math.max(13, minSide * 0.025));
    ctx.font = `400 ${subSize.toString()}px ${SANS_FONT}`;
    ctx.fillStyle = isEditorial ? EDITORIAL_SUBTLE : LIGHT_SUBTLE;
    ctx.fillText(
      countNoun(visuals.photoCount, 'photograph'),
      width / 2,
      startY + lines.length * lineHeight + Math.round(minSide * 0.022),
    );
  }
  ctx.restore();
}

export interface FilmPhotoDrawable {
  readonly source: CanvasImageSource;
  readonly width: number;
  readonly height: number;
}

function scaledCrop(
  crop: CropRect,
  srcWidth: number,
  srcHeight: number,
  bmpWidth: number,
  bmpHeight: number,
) {
  const sx = bmpWidth / Math.max(1, srcWidth);
  const sy = bmpHeight / Math.max(1, srcHeight);
  return {
    x: crop.x * sx,
    y: crop.y * sy,
    width: crop.width * sx,
    height: crop.height * sy,
  };
}

/**
 * Draws one complete film frame onto `ctx` (window preview canvas or worker OffscreenCanvas).
 * What plays in the window is the exact same composition saved into MP4 or GIF.
 */
export function drawFilmFrame(
  ctx: FilmDrawContext,
  width: number,
  height: number,
  state: FilmFrameState,
  getPhoto: (index: number) => FilmPhotoDrawable | null,
  visuals: FilmRenderVisuals,
  smoothing: ImageSmoothingQuality = 'high',
): void {
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.fillStyle = visuals.titleStyle === 'editorial' && state.titleOpacity > 0.01 ? EDITORIAL_BG : CARD_BG;
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = smoothing;

  const useEditorialOpening = visuals.titleStyle === 'editorial'
    && state.titleOpacity > 0.01
    && state.activePhotos.length > 0;

  if (useEditorialOpening) {
    const layers: PhotoLayer[] = [];
    for (let i = 0; i < state.activePhotos.length; i += 1) {
      const layer = state.activePhotos[i]!;
      const bmp = getPhoto(layer.index);
      if (!bmp || layer.alpha <= 0.002) continue;
      layers.push({
        photo: bmp,
        crop: scaledCrop(layer.crop, layer.srcWidth, layer.srcHeight, bmp.width, bmp.height),
        alpha: layer.alpha,
      });
    }
    drawEditorialPhotoFrame(ctx, width, height, layers, visuals.title, state.titleOpacity, state.titleProgress);
  } else {
    for (let i = 0; i < state.activePhotos.length; i += 1) {
      const layer = state.activePhotos[i]!;
      const bmp = getPhoto(layer.index);
      if (!bmp || layer.alpha <= 0.002) continue;
      const c = scaledCrop(layer.crop, layer.srcWidth, layer.srcHeight, bmp.width, bmp.height);
      ctx.save();
      ctx.globalAlpha = layer.alpha;
      drawPhotoLayer(ctx, bmp, c, 0, 0, width, height);
      ctx.restore();
    }

    if (state.titleOpacity > 0.005) {
      if (state.titleIsCard) {
        drawCardTitle(ctx, width, height, visuals.title, visuals.photoCount, state.titleOpacity, state.titleProgress);
      } else if (visuals.titleStyle === 'overlay') {
        drawOverlayTitle(ctx, width, height, visuals.title, state.titleOpacity, state.titleProgress);
      }
    }
  }

  if (state.closingOpacity > 0.005) {
    drawClosingPicture(ctx, width, height, visuals, state.closingOpacity, state.closingProgress);
  }
  ctx.restore();
}
