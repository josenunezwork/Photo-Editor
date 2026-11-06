import { PNG } from 'pngjs';
import type { ChannelId, EditionContext, Promotion, RenderedChannel } from '../types';
import { designFor } from './design';
import { openText } from './text';
import { encode, openPhotos, type PhotoCacheLimits, type PhotoCacheStats } from './photo';
import { CAPS, invariant, literal, overlaps, type Box } from './policy';
export { LayoutHold } from './policy';

/** Offline campaign artboards. Callers supply verified bytes; no paths or publication authority enter here. */
export async function openLayouts(context: EditionContext, options: { photoCache?: PhotoCacheLimits } = {}): Promise<{
  render(channel: ChannelId, promotion: Promotion, photo: Buffer): Promise<RenderedChannel>;
  photoCacheStats(): PhotoCacheStats;
  close(): Promise<void>;
}> {
  const brand = { ...context.brand };
  literal(brand.name, 'brand'); literal(brand.priceLabel, 'priceLabel');
  invariant(/^#[a-fA-F0-9]{6}$/u.test(brand.accent), 'brand accent must be opaque hex');
  invariant(Buffer.isBuffer(context.font) && context.font.length > 0 && context.font.length <= CAPS.fontBytes, 'font byte cap');
  const photos = openPhotos(options.photoCache);
  const text = await openText(Buffer.from(context.font));
  let busy = false, closed = false, attempts = 0, work = 0, outputBytes = 0;
  return {
    async render(channel, promotion, photo) {
      invariant(!closed && !busy, 'renderer closed or concurrent render');
      invariant(++attempts <= CAPS.attempts, 'render attempt cap');
      busy = true;
      try {
        const row = { ...promotion };
        literal(row.product, 'product'); literal(row.price, 'price'); literal(row.sku, 'sku');
        const design = designFor(channel, brand.accent), { width, height } = design;
        const plan = photos.prepare(photo, row.photoSha256, design.photo);
        invariant(work + plan.work <= CAPS.work, 'session photo work cap'); work += plan.work;
        text.begin();
        const values = { brand: brand.name, product: row.product, price: row.price, priceLabel: brand.priceLabel, sku: row.sku };
        const fields = [];
        for (const region of design.fields) fields.push({ field: region.field, layers: await text.fit(values[region.field], region) });
        const output = Buffer.alloc(width * height * 4, 255);
        for (const surface of design.surfaces) {
          const rgb = [1, 3, 5].map(i => parseInt(surface.color.slice(i, i + 2), 16));
          for (let y = surface.y; y < surface.y + surface.height; y++) for (let x = surface.x; x < surface.x + surface.width; x++) {
            const p = (y * width + x) * 4;
            output[p] = rgb[0]!; output[p + 1] = rgb[1]!; output[p + 2] = rgb[2]!;
          }
        }
        const photoBox = await plan.paint(output, width);
        const textBoxes: Record<string, Box> = {};
        for (const { field, layers } of fields) textBoxes[field] = text.paint(output, width, height, layers);
        const boxes = [photoBox, ...Object.values(textBoxes)];
        for (const [i, box] of boxes.entries()) invariant(!boxes.slice(i + 1).some(other => overlaps(box, other)), 'actual ink overlap');
        const bytes = encode(width, height, output);
        invariant(bytes.length <= width * height * 5 + 1024, 'PNG output size cap');
        invariant(outputBytes + bytes.length <= CAPS.outputBytes, 'session output byte cap'); outputBytes += bytes.length;
        const decoded = PNG.sync.read(bytes, { checkCRC: true });
        invariant(decoded.width === width && decoded.height === height && decoded.data.equals(output), 'PNG pixel round trip');
        return { bytes, width, height, photoBox, textBoxes };
      } finally { busy = false; }
    },
    photoCacheStats: () => photos.stats(),
    async close() {
      invariant(!busy, 'cannot close during render');
      if (closed) return;
      closed = true; photos.close(); await text.close();
    },
  };
}
