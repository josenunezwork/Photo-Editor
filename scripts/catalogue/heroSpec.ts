import { measureProductContactY } from '@/lib/automation/generalImage/methodLocalFraming';
import { isRecord } from '@/lib/guards';
import { BRAND_MARK_RULES } from '@/lib/marketplace/brandMarks';
import { labelComponents } from '@/lib/marketplace/morphology';
import { alphaBoundingBox } from '@/lib/marketplace/layout';
import { productBackground, separatePlainProduct, type ProductRaster } from '@/lib/marketplace/productSeparation';
import type { Rect } from '@/lib/marketplace/types';
import { downscaleForSam } from '@/lib/segmentation/localSamRaster';
import type { DecodedSource } from '../marketplaceBatch/decode';
import { decodeSourceSrgbOrRaw } from './rawSource';
import { batchInput, batchRead } from './batchJournal';
import { analyzePlainSweep } from './consistency';
import { hash } from './identity';
import { CatalogueUsageError, parseSpec, type PresentationSpec } from './spec';

interface HeroFacts {
  width: number;
  height: number;
  borderRgb: readonly [number, number, number];
  fill: number | null;
  subjectConfidence: number;
  contactY: number | null;
  attachedShadow: boolean;
}

const MIN_CONFIDENCE = 0.95;
const DEFAULT_MARGIN = 0.075;
const SUPPLY_MARK = 'Supply separate artwork in spec.mark.file to place a mark.';

export function deriveHeroSpec(facts: HeroFacts) {
  const { width, height, borderRgb, fill, contactY, subjectConfidence, attachedShadow } = facts;
  const scale = Math.min(1, 4000 / Math.max(width, height), Math.sqrt(8_000_000 / (width * height)));
  const outputWidth = Math.max(1, Math.floor(width * scale));
  const outputHeight = Math.min(Math.max(1, Math.floor(height * scale)), Math.floor(8_000_000 / outputWidth));
  const borderWhiteMin = Math.min(...borderRgb);
  const background = borderWhiteMin >= 250 ? '#ffffff'
    : '#' + borderRgb.map(channel => channel.toString(16).padStart(2, '0')).join('');
  const margin = fill === null ? DEFAULT_MARGIN : Math.min(0.475, Number(((1 - fill) / 2).toFixed(6)));
  const baseline = subjectConfidence >= MIN_CONFIDENCE && contactY !== null && contactY > 0 && contactY <= height
    ? { fraction: contactY / height, role: 'product', view: 'front' } : undefined;
  const spec: PresentationSpec = {
    version: 1, background, sizes: [{ name: 'hero', width: outputWidth, height: outputHeight }],
    framing: { rule: 'centre', margin, ...(baseline ? { baseline } : {}) },
    shadow: attachedShadow ? 'rebuild' : 'none', mark: null, format: 'png', quality: 100,
    filename: '{listingId}-{imageId}-{size}.{ext}', blockingQc: [],
    stages: { separation: 'editor', tone: 'none' },
  };
  return { spec, facts };
}

function backdropIsEven(source: ProductRaster, box: Rect, rgb: HeroFacts['borderRgb']): boolean {
  // Take the median of the clear outer field so a small badge or isolated edge pixels do not veto contact.
  let samples = 0, different = 0;
  for (let row = 1; row < 20; row++) for (let column = 1; column < 20; column++) {
    const x = Math.floor(source.width * column / 20), y = Math.floor(source.height * row / 20);
    if (x >= box.x && x < box.x + box.width && y >= box.y) continue;
    const p = (y * source.width + x) * 4;
    samples++;
    if (rgb.some((channel, c) => Math.abs(source.rgba[p + c]! - channel) >= 8)) different++;
  }
  return samples > 0 && different * 2 < samples;
}

function touchesContactShadow(source: ProductRaster, alpha: Uint8Array, box: Rect, contactY: number,
  background: ReturnType<typeof productBackground>): boolean {
  const { width, height, rgba } = source;
  const first = Math.max(box.y + 1, Math.floor(contactY) - 1);
  const last = Math.min(height - 1, Math.ceil(contactY) + 1);
  const minimumRun = Math.max(2, Math.ceil(box.width * 0.04));
  for (let y = first; y <= last; y++) {
    let run = 0;
    for (let x = box.x; x < box.x + box.width; x++) {
      const i = y * width + x, p = i * 4;
      const r = background.rgb[0] - rgba[p]!, g = background.rgb[1] - rgba[p + 1]!, b = background.rgb[2] - rgba[p + 2]!;
      const lightestDrop = Math.min(r, g, b), darkestDrop = Math.max(r, g, b);
      const attached = alpha[i - width]! >= 192 && alpha[i]! < 192 && rgba[p + 3] === 255
        && lightestDrop > background.threshold && darkestDrop <= 38 && darkestDrop - lightestDrop <= 5;
      run = attached ? run + 1 : 0;
      if (run >= minimumRun) return true;
    }
  }
  return false;
}

function ignoreDetachedCornerInk(alpha: Uint8Array, source: ProductRaster): Uint8Array | null {
  const { width, height } = source;
  const { labels, components } = labelComponents(Uint8Array.from(alpha, value => value >= 128 ? 1 : 0), width, height);
  const [product, ...others] = [...components].sort((a, b) => b.pixels - a.pixels);
  if (!product || !others.length) return null;
  const { cornerWidth, cornerHeight } = BRAND_MARK_RULES;
  const cornerInk = others.every(({ box }) => {
    const atLeft = box.x + box.width <= width * cornerWidth;
    const atRight = box.x >= width * (1 - cornerWidth);
    const atTop = box.y + box.height <= height * cornerHeight;
    const atBottom = box.y >= height * (1 - cornerHeight);
    return (atLeft || atRight) && (atTop || atBottom);
  });
  if (!cornerInk || others.reduce((sum, part) => sum + part.pixels, 0) > product.pixels * 0.05) return null;
  // Omit disjoint margin ink from the measured matte. The source artwork stays in the hero.
  return Uint8Array.from(alpha, (value, i) => labels[i] === product.id ? value : 0);
}

export function measureHeroSpec(source: DecodedSource) {
  const { raster } = downscaleForSam(source);
  const background = productBackground(source);
  const separated = source.alphaInput ? null : separatePlainProduct(raster, 'auto', 'preserve');
  const originalAlpha = source.alphaInput ? Uint8Array.from({ length: raster.width * raster.height }, (_, i) => raster.rgba[i * 4 + 3]!)
    : separated && !separated.evidence.framePreserved ? separated.alpha : null;
  const isolated = originalAlpha && separated && separated.evidence.retainedComponents > 1
    ? ignoreDetachedCornerInk(originalAlpha, raster) : null;
  const alpha = isolated ?? originalAlpha;
  const alphaBox = alpha && alphaBoundingBox(alpha, raster, 128);
  const confidence = source.alphaInput ? 1 : separated && (isolated || separated.evidence.retainedComponents === 1)
    && !separated.evidence.reasons.includes('thin-parts') ? separated.evidence.edgeConfidence : 0;
  const clear = alphaBox && alphaBox.x > 0 && alphaBox.y > 0 && alphaBox.x + alphaBox.width < raster.width
    && alphaBox.y + alphaBox.height < raster.height;
  const subjectConfidence = clear && (source.alphaInput || backdropIsEven(raster, alphaBox, background.rgb)) ? confidence : 0;
  const contact = alpha && alphaBox && subjectConfidence >= MIN_CONFIDENCE ? measureProductContactY(alpha, raster, alphaBox) : null;
  const box = alphaBox ?? analyzePlainSweep({ ...source, ...raster })?.subjectBox;
  const measured = deriveHeroSpec({
    width: source.width, height: source.height, borderRgb: background.rgb, subjectConfidence,
    fill: box ? Math.max(box.width / raster.width, box.height / raster.height) : null,
    contactY: contact === null ? null : contact * source.height / raster.height,
    attachedShadow: Boolean(alpha && alphaBox && !source.alphaInput && contact !== null
      && touchesContactShadow(raster, alpha, alphaBox, contact, background)),
  });
  return { ...measured, warnings: heroSpecWarnings(measured.spec, measured.facts) };
}

export function heroSpecWarnings(spec: PresentationSpec, facts: HeroFacts): string[] {
  return [
    ...(facts.fill === null ? ['Hero subject bounds are unavailable. Review the framing margin in the spec.'] : []),
    ...(!spec.framing.baseline ? [facts.contactY !== null
      ? 'Baseline omitted because marketplace-cpu cannot apply it.'
      : 'No reliable product contact measured in the hero. Baseline omitted.'] : []),
    ...(!facts.attachedShadow && spec.shadow === 'none' ? ['No contact shadow detected in the hero. Shadow is set to none.'] : []),
    ...(spec.shadow === 'rebuild' && spec.stages.separation === 'marketplace-cpu'
      ? ['Use editor separation to apply the hero’s rebuilt shadow.'] : []),
    ...(!spec.mark ? [SUPPLY_MARK] : []),
  ];
}

export function mergeHeroSpec(derived: PresentationSpec, explicit: unknown): PresentationSpec {
  if (!isRecord(explicit)) throw new CatalogueUsageError('spec: expected an object');
  const stages = isRecord(explicit.stages) ? { ...derived.stages, ...explicit.stages } : derived.stages;
  const framing: Record<string, unknown> = isRecord(explicit.framing) ? { ...derived.framing, ...explicit.framing } : { ...derived.framing };
  if (isRecord(explicit.framing) && isRecord(explicit.framing.baseline)) {
    framing.baseline = { ...derived.framing.baseline, ...explicit.framing.baseline };
  } else if (stages.separation === 'marketplace-cpu' && !(isRecord(explicit.framing) && Object.hasOwn(explicit.framing, 'baseline'))) {
    delete framing.baseline;
  }
  return parseSpec({
    ...derived, ...explicit,
    framing: explicit.framing === undefined || isRecord(explicit.framing) ? framing : explicit.framing,
    stages: explicit.stages === undefined || isRecord(explicit.stages) ? stages : explicit.stages,
  });
}

export async function readHeroSpec(path: string) {
  const source = await batchInput(path);
  const bytes = await batchRead(source, 128 * 1024 ** 2);
  // A decoder that fails to start is reported like a refused photo, so the usage-error exit stays the same.
  const decoded = await decodeSourceSrgbOrRaw(bytes)
    .catch((error: unknown) => ({ ok: false as const, reason: error instanceof Error ? error.message : String(error) }));
  if (!decoded.ok) throw new CatalogueUsageError('Hero photo: ' + decoded.reason);
  return { ...measureHeroSpec(decoded.source), source, sourceSha256: hash(bytes) };
}

export interface HeroSpecReport {
  sourceSha256: string;
  facts: HeroFacts;
  derivedSpec: PresentationSpec;
  warnings: string[];
}
