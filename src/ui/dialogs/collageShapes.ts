import { EXPORT_PAPERS, paperPpi, type ExportPaper } from '@/lib/export/quickPresets';
import type { Size } from '@/model/types';

/** The shape of a whole collage, as width over height before it is turned. */
export interface CollageShape { readonly key: string; readonly name: string; readonly w: number; readonly h: number }

const PAPERS: readonly ExportPaper[] = ['photo-4-6', 'photo-5-7', 'photo-8-10', 'letter', 'a4'];
const PAPER_SET = new Set<string>(PAPERS);

/** Print resolution for a paper collage shape, or undefined for screen ratios. */
export function collagePaperDpi(shape: CollageShape, canvas: Size): number | undefined {
  return PAPER_SET.has(shape.key) ? Math.round(paperPpi(canvas.w, canvas.h, shape.key as ExportPaper)) : undefined;
}

/** The shapes people post, then the papers Export already prints on, upright. The first is the start. */
export const COLLAGE_SHAPES: readonly CollageShape[] = [
  { key: 'square', name: 'Square', w: 1, h: 1 },
  { key: '4:5', name: '4:5', w: 4, h: 5 },
  { key: '9:16', name: '9:16', w: 9, h: 16 },
  { key: '3:2', name: '3:2', w: 3, h: 2 },
  ...PAPERS.map((key) => {
    const { name, sides: [short, long] } = EXPORT_PAPERS[key];
    return { key, name: name.replace(/ \(.*\)$/u, ''), w: short, h: long };
  }),
];

/**
 * The most pixels a collage is given: 4,000 pixels square prints sharp at 33 cm. Each photo is a layer of its own, made
 * as large as its frame needs (`collagePhotoSize.ts`), so up to twenty still fit in what one tab may hold.
 */
export const COLLAGE_MOST_PIXELS = 16_000_000;
const COLLAGE_MOST_EDGE = 8192;
/** Small photos still make a collage that prints at a hand's size. */
const COLLAGE_LEAST_PIXELS = 4_000_000;
/** Each photo is seen whole in its frame only in part; this much of all their pixels is what the collage needs. */
const PHOTO_SHARE = 0.85;
/** A photo whose size is not known yet counts as a phone's. */
export const UNKNOWN_PHOTO_PIXELS = 12_000_000;

/** A canvas in the shape, as large as the photos' own pixels fill, never more than the app holds. */
export function collageCanvasSize(shape: CollageShape, turned: boolean, photoPixels: readonly number[]): Size {
  const [w, h] = turned ? [shape.h, shape.w] : [shape.w, shape.h];
  const own = photoPixels.reduce((sum, pixels) => sum + pixels, 0) * PHOTO_SHARE;
  const area = Math.min(COLLAGE_MOST_PIXELS, Math.max(COLLAGE_LEAST_PIXELS, own));
  const scale = Math.min(Math.sqrt(area / (w * h)), COLLAGE_MOST_EDGE / Math.max(w, h));
  // Even sides, so a half and a third of the canvas land on whole pixels more often.
  const side = (units: number) => Math.max(2, Math.floor(units * scale / 2) * 2);
  return { w: side(w), h: side(h) };
}
