import { PNG } from 'pngjs';
import { inspectSource } from '../../graphicsPack/decode';
import { LIMITS, sha256 } from '../../graphicsPack/contract';
import { json } from '../../catalogCards/contract';
import type { CellInput } from '../core/renderIdentity';
import { openReuseChecker } from './reused';
import { openArtifactCapsule, type ArtifactCapsule } from '../core/artifacts';
import type { ChannelEvidence } from '../core/contract';
import type { ChannelId, EditionContext, Promotion, RenderedChannel } from '../types';
import { designFor, type Field } from './design';
import { openText, type TextLayer } from './text';
import { encode, openPhotos, PHOTO_RULES, type PhotoCacheLimits, type PhotoCacheStats } from './photo';
import { CAPS, invariant, literal, overlaps, union } from './policy';
export { LayoutHold } from './policy';

export type PixelPromotion = Pick<Promotion, 'id' | 'product' | 'price' | 'sku' | 'photoSha256'>;
export interface PlannedCell {
  readonly input: CellInput;
  readonly capsule: ArtifactCapsule;
  render(): Promise<RenderedChannel>;
  reuse(bytes: Buffer, previous: Pick<RenderedChannel, 'photoBox' | 'textBoxes'>, file?: ChannelEvidence): Promise<RenderedChannel>;
  discard(): void;
}

/** Offline artboards. Preflight and either consumption path charge the same one-use budgets. */
export async function openLayouts(context: EditionContext, options: { photoCache?: PhotoCacheLimits; sourceMemoBytes?: number } = {}) {
  const brand = { ...context.brand }, font = Buffer.from(context.font), fontSha256 = sha256(font);
  literal(brand.name, 'brand'); literal(brand.priceLabel, 'priceLabel');
  invariant(/^#[a-fA-F0-9]{6}$/u.test(brand.accent), 'brand accent must be opaque hex');
  invariant(Buffer.isBuffer(context.font) && context.font.length > 0 && context.font.length <= CAPS.fontBytes, 'font byte cap');
  const photos = openPhotos(options.photoCache), checker = openReuseChecker(options.sourceMemoBytes), text = await openText(font);
  let lastSha: string | undefined;
  let activeCapsule: ArtifactCapsule | undefined;
  let busy = false, closed = false, attempts = 0, work = 0, outputBytes = 0, paints = 0, encodes = 0, reused = 0;
  async function planCell(channel: ChannelId, promotion: PixelPromotion, photo: Buffer): Promise<PlannedCell> {
    invariant(!closed && !busy, 'renderer closed or concurrent render');
    activeCapsule?.close(); activeCapsule = undefined;
    invariant(++attempts <= CAPS.attempts, 'render attempt cap'); busy = true;
    try {
      invariant(Buffer.isBuffer(photo) && photo.length <= CAPS.photoBytes, 'photo byte cap');
      const photoCopy = Buffer.allocUnsafeSlow(photo.length); photo.copy(photoCopy);
      const row = { id: promotion.id, product: promotion.product, price: promotion.price, sku: promotion.sku, photoSha256: promotion.photoSha256 };
      literal(row.product, 'product'); literal(row.price, 'price'); literal(row.sku, 'sku');
      const design = designFor(channel, brand.accent), { width, height } = design;
      const plannedPhoto = photos.prepare(photoCopy, row.photoSha256, design.photo), source = inspectSource(photoCopy);
      if (lastSha !== plannedPhoto.plan.sourceSha256) checker.clear();
      lastSha = plannedPhoto.plan.sourceSha256;
      invariant(work + plannedPhoto.work <= CAPS.work, 'session photo work cap'); work += plannedPhoto.work;
      text.begin();
      const values = { brand: brand.name, product: row.product, price: row.price, priceLabel: brand.priceLabel, sku: row.sku };
      const fields: { field: Field; layers: TextLayer[] }[] = [];
      for (const region of design.fields) fields.push({ field: region.field, layers: await text.fit(values[region.field], region) });
      const photoBox = plannedPhoto.photoBox;
      const textBoxes = Object.fromEntries(fields.map(({ field, layers }) => [field, union(layers.map(layer => layer.result.proof.ink))]));
      const all = [photoBox, ...Object.values(textBoxes)];
      for (const [i, box] of all.entries()) invariant(!all.slice(i + 1).some(other => overlaps(box, other)), 'actual ink overlap');
      const input: CellInput = { version: 1, id: row.id, channel, values, fontSha256, photoSha256: row.photoSha256,
        recipe: json({ design, photo: source, fit: plannedPhoto.plan, photoRules: PHOTO_RULES, layoutCaps: CAPS, rasterLimits: LIMITS,
          encoding: { colorType: 6, inputColorType: 6, bitDepth: 8 }, text: { lineHeight: 1.3, lineExtra: 16, padding: 8, face: 'normal-400-normal', direction: 'ltr', kerning: 'normal', ligatures: 'normal' } }) };
      // This snapshot is private; neither caller mutation nor a restored plan can select pixel inputs.
      const sealedInput = json(input);
      const capsule = openArtifactCapsule();
      activeCapsule = capsule;
      let used = false;
      function consume(): void { invariant(!closed && !used && busy, 'cell already consumed or session closed'); used = true; }
      function charge(bytes: Buffer): void {
        invariant(bytes.length <= width * height * 5 + 1024, 'PNG output size cap');
        invariant(outputBytes + bytes.length <= CAPS.outputBytes, 'session output byte cap'); outputBytes += bytes.length;
      }
      return {
        capsule,
        get input(): CellInput { return JSON.parse(sealedInput) as CellInput; },
        discard() { consume(); capsule.close(); busy = false; },
        async reuse(bytes, previous, file) {
          consume();
          try {
            charge(bytes);
            invariant(!file || (file.channel === channel && file.rowId === row.id && file.path === `${channel}/${row.id}.png`), 'reused cell mismatch');
            await checker.check(bytes, photoCopy, design, plannedPhoto.plan, photoBox, textBoxes, previous, file ? { capsule, file } : undefined);
            reused++; return { bytes, width, height, photoBox, textBoxes };
          } catch (error) { checker.clear(); lastSha = undefined; throw error; }
          finally { busy = false; }
        },
        async render() {
          consume();
          try {
            checker.clear();
            const output = Buffer.alloc(width * height * 4, 255);
            for (const surface of design.surfaces) {
              const rgb = [1, 3, 5].map(i => parseInt(surface.color.slice(i, i + 2), 16));
              for (let y = surface.y; y < surface.y + surface.height; y++) for (let x = surface.x; x < surface.x + surface.width; x++) {
                const p = (y * width + x) * 4;
                output[p] = rgb[0]!; output[p + 1] = rgb[1]!; output[p + 2] = rgb[2]!;
              }
            }
            await plannedPhoto.paint(output, width); paints++;
            for (const { layers } of fields) text.paint(output, width, height, layers);
            const bytes = encode(width, height, output); encodes++; charge(bytes);
            const decoded = PNG.sync.read(bytes, { checkCRC: true });
            invariant(decoded.width === width && decoded.height === height && decoded.data.equals(output), 'PNG pixel round trip');
            return { bytes, width, height, photoBox, textBoxes };
          } finally { busy = false; }
        },
      };
    } catch (error) { checker.clear(); lastSha = undefined; busy = false; throw error; }
  }
  return {
    get identity(): unknown { return text.identity; }, planCell,
    async render(channel: ChannelId, promotion: Promotion, photo: Buffer): Promise<RenderedChannel> { return (await planCell(channel, promotion, photo)).render(); },
    counters: () => ({ attempts, work, outputBytes, paints, encodes, reused, photoSourceDecodes: photos.stats().sourceDecodes, ...checker.counters() }),
    photoCacheStats: (): PhotoCacheStats => photos.stats(),
    async close() {
      if (closed) return;
      closed = true; busy = false; activeCapsule?.close(); activeCapsule = undefined; checker.close(); photos.close(); await text.close();
    },
  };
}
