import type { CanvasSize, Viewport } from '@/model/EditorValueTypes';
import type { RectShape } from '@/model/Selection';

/** Where the last image this editor put on the clipboard came from. */
export interface CopiedRegion extends RectShape {
  readonly documentId: string;
  readonly documentWidth: number;
  readonly documentHeight: number;
  readonly selectionBounds: RectShape | null;
  /** `aiMade` of the layer pasted from this image: how much of it an image model painted. */
  readonly aiMade?: 'all' | 'part';
}

interface PasteTarget {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly selection: { readonly bounds: RectShape | null } | null;
}

export interface PastePlacement {
  readonly size: { readonly w: number; readonly h: number };
  readonly offset: { readonly x: number; readonly y: number };
  /** Below 1 when the image was scaled down to fit inside the photo. */
  readonly scale: number;
}

/**
 * Browsers re-encode a copied PNG and drop its text chunks, so the clipboard cannot carry the
 * position back. It is remembered here and matched by size: an image copied elsewhere that happens
 * to have exactly the same size lands in place too.
 */
let copiedRegion: CopiedRegion | null = null;

/** Call only once the clipboard has accepted the image. Pass `null` when its size no longer matches the region. */
export function rememberCopiedRegion(region: CopiedRegion | null): void {
  copiedRegion = region;
}

export function lastCopiedRegion(): CopiedRegion | null {
  return copiedRegion;
}

export function copiedRegionOf(document: PasteTarget, region: RectShape, aiMade?: CopiedRegion['aiMade']): CopiedRegion {
  const bounds = document.selection?.bounds;
  return {
    documentId: document.id,
    documentWidth: document.width,
    documentHeight: document.height,
    x: region.x, y: region.y, w: region.w, h: region.h,
    selectionBounds: bounds ? { x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h } : null,
    ...(aiMade ? { aiMade } : {}),
  };
}

/** What the last copied image says about AI, when `image` has its size. */
export function copiedAiMade(image: { readonly w: number; readonly h: number }): Pick<CopiedRegion, 'aiMade'> {
  return copiedRegion?.aiMade && copiedRegion.w === image.w && copiedRegion.h === image.h ? { aiMade: copiedRegion.aiMade } : {};
}

function sameRect(left: RectShape | null, right: RectShape | null): boolean {
  return left === right || (left !== null && right !== null
    && left.x === right.x && left.y === right.y && left.w === right.w && left.h === right.h);
}

/** The part of the photo on screen; the whole photo when none of it is, or before the canvas is measured. */
function visibleRect(document: PasteTarget, viewport: Viewport, canvasSize: CanvasSize): RectShape {
  const left = Math.max(0, -viewport.panX / viewport.zoom);
  const top = Math.max(0, -viewport.panY / viewport.zoom);
  const right = Math.min(document.width, (canvasSize.width - viewport.panX) / viewport.zoom);
  const bottom = Math.min(document.height, (canvasSize.height - viewport.panY) / viewport.zoom);
  return right > left && bottom > top
    ? { x: left, y: top, w: right - left, h: bottom - top }
    : { x: 0, y: 0, w: document.width, h: document.height };
}

/**
 * Centres an image on `area`, scaled down to fit inside the photo (or `within` that share of it) and kept within its edges.
 * Only the display size changes: the layer keeps every source pixel.
 */
export function centredPlacement(
  document: Pick<PasteTarget, 'width' | 'height'>,
  image: { readonly w: number; readonly h: number },
  area: RectShape = { x: 0, y: 0, w: document.width, h: document.height },
  within = 1,
): PastePlacement {
  const scale = Math.min(1, document.width * within / image.w, document.height * within / image.h);
  const w = scale < 1 ? Math.max(1, Math.round(image.w * scale)) : image.w;
  const h = scale < 1 ? Math.max(1, Math.round(image.h * scale)) : image.h;
  const inside = (position: number, limit: number) => Math.max(0, Math.min(limit, Math.round(position)));
  return {
    size: { w, h },
    offset: {
      x: inside(area.x + (area.w - w) * 0.5, document.width - w),
      y: inside(area.y + (area.h - h) * 0.5, document.height - h),
    },
    scale,
  };
}

/** Free space round and between photos placed together, as a share of the canvas's shorter side. */
const GRID_GAP = 0.02;

/** One cell a photo, all the same size, in the grid that shows them largest; a short last row sits in the middle. */
export function placementCells(document: Pick<PasteTarget, 'width' | 'height'>, count: number): RectShape[] {
  const gap = Math.min(document.width, document.height) * GRID_GAP;
  const cellFor = (columns: number) => {
    const rows = Math.ceil(count / columns);
    return { columns, rows, w: (document.width - gap * (columns + 1)) / columns, h: (document.height - gap * (rows + 1)) / rows };
  };
  let best = cellFor(1);
  for (let columns = 2; columns <= count; columns += 1) {
    const next = cellFor(columns);
    const gain = Math.min(next.w, next.h) - Math.min(best.w, best.h);
    if (gain > 0.5 || (gain > -0.5 && next.columns * next.rows < best.columns * best.rows)) best = next;
  }
  const w = Math.max(1, best.w), h = Math.max(1, best.h);
  return Array.from({ length: count }, (_, index) => {
    const row = Math.floor(index / best.columns);
    const inRow = Math.min(best.columns, count - row * best.columns);
    const left = (document.width - inRow * w - (inRow - 1) * gap) / 2;
    return { x: left + (index % best.columns) * (w + gap), y: gap + row * (h + gap), w, h };
  });
}

/** Centres an image in `cell`, scaled down to fit it and never up. */
export function cellPlacement(image: { readonly w: number; readonly h: number }, cell: RectShape): PastePlacement {
  const scale = Math.min(1, cell.w / image.w, cell.h / image.h);
  const w = Math.max(1, Math.round(image.w * scale));
  const h = Math.max(1, Math.round(image.h * scale));
  return { size: { w, h }, offset: { x: Math.round(cell.x + (cell.w - w) / 2), y: Math.round(cell.y + (cell.h - h) / 2) }, scale };
}

/**
 * Where a pasted image lands: back in place when it was copied from this photo, else on a selection
 * made since the copy, else in the middle of the part of the photo on screen.
 */
export function pastePlacement({ document, image, viewport, canvasSize, copied }: {
  readonly document: PasteTarget;
  readonly image: { readonly w: number; readonly h: number };
  readonly viewport: Viewport;
  readonly canvasSize: CanvasSize;
  readonly copied: CopiedRegion | null;
}): PastePlacement {
  const selection = document.selection?.bounds ?? null;
  const fromThisPhoto = copied !== null
    && copied.documentId === document.id
    && copied.documentWidth === document.width && copied.documentHeight === document.height
    && copied.w === image.w && copied.h === image.h;
  if (fromThisPhoto
    && (selection === null || sameRect(selection, copied.selectionBounds))
    && copied.x < document.width && copied.y < document.height
    && copied.x + copied.w > 0 && copied.y + copied.h > 0) {
    return { size: { w: image.w, h: image.h }, offset: { x: copied.x, y: copied.y }, scale: 1 };
  }
  return centredPlacement(document, image, selection ?? visibleRect(document, viewport, canvasSize));
}
