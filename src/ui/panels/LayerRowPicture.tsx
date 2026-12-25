import type { Layer } from '@/model/Layer';
import { ROW_CHECKER_CLASS, ROW_PICTURE_CLASS } from './LayerRowParts';
import { useLayerPictureCrop } from './layerPictureCrop';
import { useAdjustedLayerPicture } from './useAdjustedLayerPicture';

const TILE_PX = 32;

/** A layer's picture. One that is mostly empty shows its content instead, with a corner mark that says so. */
export function LayerRowPicture({ layer, src }: { layer: Layer; src: string }) {
  const { crop, url } = useLayerPictureCrop(useAdjustedLayerPicture(layer, src));
  if (!crop) return <img alt="" className={ROW_PICTURE_CLASS + ' ' + ROW_CHECKER_CLASS} draggable={false} src={url} />;
  const scale = TILE_PX / Math.max(crop.w, crop.h);
  return (
    <span className={'relative block overflow-hidden rounded-sm ' + ROW_CHECKER_CLASS} data-layer-picture-cropped=""
      style={{ height: crop.h * scale, width: crop.w * scale }}>
      <img alt="" className="absolute max-w-none" draggable={false} src={url}
        style={{ height: crop.wholeH * scale, left: -crop.x * scale, top: -crop.y * scale, width: crop.wholeW * scale }} />
      <span className="pointer-events-none absolute inset-0 rounded-sm shadow-[inset_0_0_0_1px_var(--tile-edge)]" />
      <svg aria-hidden="true" className="pointer-events-none absolute right-0 top-0 h-2.5 w-2.5 text-primary" fill="none" viewBox="0 0 10 10">
        <path d="M0 0H10V10A10 10 0 0 1 0 0Z" fill="var(--bg-elevated)" />
        <path d="M4.5 2.25H7.75V5.5" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.25" />
      </svg>
    </span>
  );
}
