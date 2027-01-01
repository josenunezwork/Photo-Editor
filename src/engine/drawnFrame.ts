import { layerContentBounds, layerContentSourceBox, unionBox, type ContentBox } from '@/lib/layer/layerContentBounds';
import { trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { effectivelyVisibleLayers } from '@/lib/stampVisible';
import type { Document } from '@/model/Document';
import { layerSourceSize, type Layer } from '@/model/Layer';
import { clippingBaseForLayer } from '@/model/LayerClipping';

import { stylesReach } from './layerPhotoPart';
import { drawsPartAlike, effectStackSpatialPadPx } from './ops/opSpatialClass';

/** Effects that bend the whole picture have no bound; this share of its longer side is looked at. */
const BENDS = 0.25;

/** One pixel more than anything reaches: where a picture of the frame is not clear there, something goes on past it. */
const SPARE = 1;

/** Trigonometry leaves a quarter turn a hair over a whole pixel. */
const HAIR = 1e-6;

function reachOf(effects: Layer['effects'], { height, width }: Pick<Document, 'width' | 'height'>): number {
  const most = Math.ceil(Math.max(width, height) * BENDS);
  return Math.min(most, effectStackSpatialPadPx(effects, { h: height, w: width }) ?? most);
}

function covers(box: ContentBox, { height, width }: Pick<Document, 'width' | 'height'>): boolean {
  return box.x <= 0 && box.y <= 0 && box.x + box.w >= width && box.y + box.h >= height;
}

function grown({ h, w, x, y }: ContentBox, by: number): ContentBox {
  return { h: h + 2 * by, w: w + 2 * by, x: x - by, y: y - by };
}

/** The artwork of a layer with what its own effects draw round it. */
function effectedBox(layer: Layer, photo: Document): ContentBox {
  const artwork = layerContentBounds(layer);
  if (!layer.effects.some((effect) => effect.enabled)) return artwork;
  const source = layerSourceSize(layer), inside = layerContentSourceBox(layer) ?? { h: source.h, w: source.w, x: 0, y: 0 };
  let box: ContentBox;
  if (layer.vector ?? layer.text) {
    // Shapes and words get room for their effects on the whole canvas. At its edge a blur repeats what is there.
    if (covers(artwork, photo)) return artwork;
    box = grown(inside, reachOf(layer.effects, photo));
  } else {
    // The effects of a pixel layer end at its own frame.
    const reach = drawsPartAlike(layer.effects) ? effectStackSpatialPadPx(layer.effects, source) : null;
    const wide = grown(inside, reach ?? Math.max(source.w, source.h));
    const x = Math.max(0, wide.x), y = Math.max(0, wide.y);
    box = { h: Math.min(source.h, wide.y + wide.h) - y, w: Math.min(source.w, wide.x + wide.w) - x, x, y };
  }
  const corners = [[box.x, box.y], [box.x + box.w, box.y], [box.x + box.w, box.y + box.h], [box.x, box.y + box.h]]
    .map(([x, y]) => trySourceToDocumentPoint(layer, { x: x!, y: y! }));
  // A layer bent to the horizon cannot be measured past its frame.
  return unionBox([artwork, ...corners.flatMap((corner) => (corner ? [{ ...corner, h: 0, w: 0 }] : []))])!;
}

/**
 * The canvas that holds all that `document` may draw, with what shadows, glows, outlines and effects draw past the
 * artwork; null when nothing reaches past the photo. Masks and faint ends are not taken off, so a part that lies outside
 * may still show nothing: only its pixels tell. `artwork` is the box of the layers alone.
 */
export function drawnFrame(document: Document): (ContentBox & { readonly artwork: ContentBox }) | null {
  const { height, layers, width } = document, photo = { h: height, w: width, x: 0, y: 0 };
  // A clipped layer shows only on its base, however far it reaches.
  const drawn = effectivelyVisibleLayers(document).filter((layer) => layer.opacity > 0 && !clippingBaseForLayer(layers, layer.id));
  const rasters = drawn.filter((layer) => layer.type === 'raster');
  const artwork = unionBox([photo, ...rasters.map(layerContentBounds)])!;
  // The effects of groups and adjustments work on the whole canvas and repeat a photo that ends at its edge.
  const onCanvas = rasters.some((layer) => covers(layerContentBounds(layer), document)) ? 0
    : drawn.reduce((sum, layer) => sum + (layer.type === 'raster' ? 0 : reachOf(layer.effects, document)), 0);
  const all = unionBox([photo, ...rasters.map((layer) =>
    grown(effectedBox(layer, document), onCanvas + stylesReach(layer, layer.styles.filter((style) => style.enabled), document)))])!;
  const past = (beyond: number) => (beyond > HAIR ? Math.ceil(beyond - HAIR) + SPARE : 0);
  const left = past(-all.x), top = past(-all.y);
  const right = past(all.x + all.w - width), bottom = past(all.y + all.h - height);
  return left + top + right + bottom === 0 ? null
    : { artwork, h: top + height + bottom, w: left + width + right, x: 0 - left, y: 0 - top };
}
