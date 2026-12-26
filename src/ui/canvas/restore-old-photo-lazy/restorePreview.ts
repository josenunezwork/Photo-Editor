import { Compositor } from '@/engine/Compositor';
import { keptFrame, restoreLayers, type PixelRepairId, type RepairPicture, type RestoreLayer } from '@/lib/restoreOldPhoto/restoreLayers';
import { isRepaired, type OldPhoto, type RestoreImage, type RestoreSettings } from '@/lib/restoreOldPhoto/restoreTypes';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

/** The layers a person asked for, as strong as asked. Laying a print straight has no half way. */
export const layersInUse = (layers: readonly RestoreLayer[], settings: RestoreSettings) => layers.filter(({ id }) => isRepaired(settings, id))
  .map(({ id, layer }) => ({ id, layer: { ...layer, opacity: id === 'angle' ? 1 : settings.strength[id] } }));

/** The small pictures of the window, drawn by the editor's own renderer on a canvas nobody sees: what they show is what Keep makes. */
export interface RestorePreview {
  /** The photo as it was and as it will be, both cut to what is kept of it. */
  draw(settings: RestoreSettings): { readonly before: RestoreImage; readonly after: RestoreImage };
  dispose(): void;
}

function cut(picture: RestoreImage, x: number, y: number, width: number, height: number): RestoreImage {
  if (!x && !y && width === picture.width && height === picture.height) return picture;
  const data = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row += 1) data.set(picture.data.subarray(((y + row) * picture.width + x) * 4, ((y + row) * picture.width + x + width) * 4), row * width * 4);
  return { width, height, data };
}

export function createRestorePreview(old: OldPhoto): RestorePreview {
  const renderer = new Compositor(document.createElement('canvas'));
  const { photo } = old.small, { width, height } = photo;
  const upload = (id: string, picture: RestoreImage) => renderer.uploadPixelsToLayer(id, picture.width, picture.height, picture.data as Uint8Array);
  const base = createRasterLayer({ name: '', width, height });
  upload(base.id, photo);
  const pictures: Partial<Record<PixelRepairId, RepairPicture>> = {};
  for (const id of ['angle', 'dust', 'lines'] as const) {
    const picture = old.small[id];
    if (!picture) continue;
    upload(id, picture);
    pictures[id] = { x: 0, y: 0, ...old.page, columns: picture.width, rows: picture.height };
  }
  // The same pixels serve a print laid straight and one left as it lies.
  const stack = (isStraight: boolean) => restoreLayers(old, pictures, { width, height, parentId: null, isStraight }).map(({ id, layer }) => ({ id, layer: { ...layer, id } }));
  const straight = old.corners ? stack(true) : null, asItLies = stack(false), empty = createDocument({ name: '', width, height, layers: [base] });
  let { revision } = empty;
  return {
    draw: (settings) => {
      const isStraight = straight !== null && settings.on.angle, frame = keptFrame(old, isStraight);
      const layers = layersInUse(isStraight ? straight : asItLies, settings).map(({ layer }) => layer);
      revision += 1;
      const drawn = renderer.readCompositePixelsSrgb({ ...empty, layers: [base, ...layers], revision });
      const across = width / old.photo.width, down = height / old.photo.height;
      const x = Math.round(frame.x * across), y = Math.round(frame.y * down), wide = Math.min(width - x, Math.round(frame.width * across)), high = Math.min(height - y, Math.round(frame.height * down));
      return { before: cut(photo, x, y, wide, high), after: cut(drawn, x, y, wide, high) };
    },
    dispose: () => renderer.dispose(),
  };
}
