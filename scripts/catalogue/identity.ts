import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename, extname, isAbsolute } from 'node:path';
import { isRecord } from '@/lib/guards';
import { CatalogueUsageError, type PresentationSpec } from './spec';

export const hash = (value: Uint8Array | string): string => createHash('sha256').update(value).digest('hex');

export function decodedToneCaptureIdentity(source: { width: number; height: number; rgba: Uint8Array }): string {
  return `${source.width}x${source.height}:${hash(source.rgba)}`;
}

export function isDecodedToneCaptureIdentity(value: unknown): value is string {
  return typeof value === 'string' && /^[1-9]\d*x[1-9]\d*:[a-f0-9]{64}$/u.test(value);
}
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (isRecord(value)) return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  return JSON.stringify(value);
}
export const slug = (value: string): string => value.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-+|-+$/gu, '').slice(0, 60) || 'item';

export interface Listing extends Record<string, unknown> { id: string; title: string; images: ListingImage[] }
export interface ListingImage extends Record<string, unknown> { path: string; id?: string }
export interface PlannedImage { id: string; listing: Listing; image: ListingImage; index: number; originalFilename: string; filenames: string[] }
export interface CatalogueRenderIdentity { fingerprint: string; renderFingerprint: string }

// Bump for changes to the checkpoint payload or to its deterministic decode, matte or evidence dependencies.
const CPU_SEPARATION_CHECKPOINT_REVISION = 1;

export const CPU_SEPARATION_SOURCES = [
  'package-lock.json',
  'scripts/cli/loopbackEgress.ts',
  'scripts/gate/pythonRuntime.mjs',
  'scripts/marketplaceBatch/colourWasm.ts',
  'native/colour-wasm/colour.wasm',
  'scripts/marketplaceBatch/decode.ts',
  'scripts/marketplaceBatch/iccConvert.ts',
  'scripts/marketplaceBatch/jpegDecodeRgba.ts',
  'scripts/marketplaceBatch/jpegTurboNative.ts',
  'scripts/marketplaceBatch/jpegWasmDecode.ts',
  'scripts/marketplaceBatch/pipeline.ts',
  'scripts/marketplaceBatch/segmentation.ts',
  'scripts/marketplaceBatch/sourceGuard.ts',
  'src/lib/marketplace/productSeparation.ts',
  'src/lib/marketplace/plainBackgroundCutout.ts',
  'src/lib/marketplace/color.ts',
  'src/lib/marketplace/cutoutDetails.ts',
  'src/lib/marketplace/layout.ts',
  'src/lib/marketplace/subject.ts',
  'src/lib/marketplace/maskSanity.ts',
  'src/lib/marketplace/morphology.ts',
  'src/lib/marketplace/types.ts',
  'src/lib/automation/agent/agentColorDifference.ts',
  'src/lib/automation/agent/creativePartner/regions/subjectCutoutGrid.ts',
  'src/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement.ts',
  'src/lib/automation/agent/creativePartner/regions/subjectCutoutQuality.ts',
  'src/lib/automation/generalImage/perceptualBracket.ts',
  'src/engine/readExportBitmapPixels.ts',
  'src/lib/dimensions.ts',
  'src/lib/export/metadata.ts',
  'src/lib/export/pngWriter.ts',
  'src/lib/export/resolution.ts',
  'src/lib/export/srgbProfile.ts',
  'src/lib/shell/copyFormat.ts',
  'src/lib/bytes.ts',
  'src/lib/color/color.ts',
  'src/lib/image/colorProfile.ts',
  'src/lib/image/documentColorSettings.ts',
  'src/lib/image/tiffIcc.ts',
  'src/lib/image/cmykIccTable.ts',
  'src/lib/image/turnedWebp.ts',
  'src/lib/image/webpTurn.ts',
  'src/lib/image/turnPixelsUpright.ts',
  'src/lib/export/convertPhotos/cameraData.ts',
  'src/lib/platform/archiveLimits.ts',
  'src/lib/shell/byteFormat.ts',
  'src/lib/image/decodeImageSurface.ts',
  'src/lib/image/encodedDimensions.ts',
  'src/lib/image/foreignImageDecode.ts',
  'src/lib/image/foreignImageFormat.ts',
  'src/lib/image/heicPictureData.ts',
  'src/lib/image/iccTransformWasm.ts',
  'src/lib/image/isobmffColorProfile.ts',
  'native/colour-wasm/icc_transform.wasm',
  'src/lib/image/libheifWasm.ts',
  'src/lib/image/rawImageDecode.ts',
  'src/lib/image/jpegXmpOrientation.ts',
  'src/lib/image/decodeWorkerClient.ts',
  'src/lib/image/fastHeaderProbe.ts',
  'src/lib/image/nclxColorProfile.ts',
  'src/lib/image/openableImageFile.ts',
  'src/lib/image/pngDecoder.ts',
  'src/lib/image/readSrgbExportBitmapPixels.ts',
  'src/lib/image/srgbSource.ts',
  'src/lib/image/storedPng.ts',
  'src/lib/image/tiffDecoder.ts',
  'src/lib/library/captureMetadata.ts',
  'src/lib/mathUtils.ts',
  'src/lib/pixelOps/connectedComponents.ts',
  'src/lib/retainedBufferBytes.ts',
  'src/model/Selection.ts',
  'src/model/selectionBlockSummary.ts',
  'src/tools/select/fuzzy.ts',
] as const;

export async function cpuSeparationImplementation(): Promise<string | undefined> {
  const repoRoot = new URL('../..', import.meta.url);
  try {
    const revisions = await Promise.all(CPU_SEPARATION_SOURCES.map(async path => hash(await readFile(new URL(path, repoRoot)))));
    return hash(canonical([CPU_SEPARATION_CHECKPOINT_REVISION, process.versions.node, process.arch, revisions]));
  } catch {
    // If the running implementation cannot be identified, only final-output resume is available.
  }
}

export function cpuSeparationKey(input: {
  implementation: string;
  sourceSha256: string;
  tonedSourceSha256: string;
  toneStage: string;
  toneAdjustment: unknown;
  settings: { subjectPolicy: string; holePolicy: string };
}): string {
  // The encoded digests bind EXIF orientation, ICC and any original alpha before decoding.
  return hash(canonical(input));
}

export function listingRenderDigest(listing: Listing): string {
  // Only listing price is known to be unused by rendering, naming and QC. Keep unknown fields bound.
  const { price: _price, ...renderListing } = listing;
  return hash(canonical(renderListing));
}

export function parseListings(value: unknown): Listing[] {
  if (!isRecord(value) || !Array.isArray(value.listings) || !value.listings.length) throw new CatalogueUsageError('listings: expected { listings: [ … ] }');
  const ids = new Set<string>();
  return value.listings.map((raw, index) => {
    const path = `listings[${index}]`;
    if (!isRecord(raw) || typeof raw.id !== 'string' || !raw.id.trim() || raw.id.length > 240 || ids.has(raw.id)
      || typeof raw.title !== 'string' || !Array.isArray(raw.images) || !raw.images.length) throw new CatalogueUsageError(path + ': unique nonempty id, title and nonempty images required');
    ids.add(raw.id);
    const imageKeys = new Set<string>();
    const images = raw.images.map((image, n) => {
      if (!isRecord(image) || typeof image.path !== 'string' || !image.path || isAbsolute(image.path) || image.path.split(/[\\/]/u).some(part => part === '..')
        || /[\u0000-\u001f]/u.test(image.path) || image.id !== undefined && (typeof image.id !== 'string' || !image.id.trim())) throw new CatalogueUsageError(`${path}.images[${n}]: expected relative asset path and optional nonempty id`);
      if (image.path.includes('\\')) throw new CatalogueUsageError(`${path}.images[${n}]: use forward slashes in asset paths`);
      const key = typeof image.id === 'string' ? image.id : image.path;
      if (imageKeys.has(key)) throw new CatalogueUsageError(`${path}.images[${n}]: duplicate image identity; supply distinct image ids`);
      imageKeys.add(key);
      return image as ListingImage;
    });
    return { ...raw, images } as Listing;
  });
}

export function imageId(listingId: string, image: ListingImage): string {
  return 'im-' + hash(canonical([listingId, image.id ?? image.path])).slice(0, 24);
}

function filename(template: string, fields: Record<string, string>, format: PresentationSpec['format']): string {
  const rendered = template.replace(/\{([^{}]+)\}/gu, (_, key: string) => fields[key] ?? 'item');
  const extension = format === 'png' ? '.png' : '.jpg';
  const stem = rendered.replace(/\.(png|jpe?g)$/iu, '').normalize('NFKD').replace(/[^a-zA-Z0-9._-]+/gu, '-').replace(/^\.+/u, '').slice(0, 140) || 'item';
  return stem + extension;
}

export function planImages(listings: Listing[], spec: PresentationSpec): PlannedImage[] {
  const planned = listings.flatMap(listing => listing.images.map((image, index): PlannedImage => {
    const id = imageId(listing.id, image);
    return { id, listing, image, index, originalFilename: basename(image.path), filenames: spec.sizes.map(size => filename(spec.filename, {
      sku: slug(typeof listing.sku === 'string' ? listing.sku : listing.id), listingId: slug(listing.id), imageId: id,
      n: String(index + 1), slug: slug(listing.title), size: size.name, ext: spec.format === 'png' ? 'png' : 'jpg',
    }, spec.format)) };
  }));
  const counts = new Map<string, number>();
  for (const item of planned) for (const name of item.filenames) counts.set(name.toLowerCase(), (counts.get(name.toLowerCase()) ?? 0) + 1);
  for (const item of planned) item.filenames = item.filenames.map((name, i) => counts.get(name.toLowerCase())! > 1
    ? name.slice(0, -extname(name).length) + '--' + item.id + '-' + spec.sizes[i]!.name + extname(name) : name);
  const names = planned.flatMap(item => item.filenames.map(name => name.toLowerCase()));
  if (new Set(names).size !== names.length) throw new CatalogueUsageError('filename collision after disambiguation; include {imageId} and {size}');
  return planned;
}

export interface Selection { only: string[]; shard: { index: number; count: number } | null }
export function selectImages(planned: PlannedImage[], selection: Selection): PlannedImage[] {
  for (const id of selection.only) if (!planned.some(item => item.listing.id === id)) throw new CatalogueUsageError('--only: unknown listing id ' + JSON.stringify(id));
  return planned.filter(item => (!selection.only.length || selection.only.includes(item.listing.id))
    && (!selection.shard || Number.parseInt(hash(item.listing.id).slice(0, 8), 16) % selection.shard.count === selection.shard.index - 1));
}

export function shouldResume(
  resume: boolean, only: readonly string[], listingId: string, identity: CatalogueRenderIdentity,
  previous: { fingerprint: string; renderFingerprint?: string; complete: boolean; status: string } | undefined, legacyExact: boolean,
): boolean {
  return resume && !only.includes(listingId) && previous?.complete === true && ['prepared', 'held'].includes(previous.status)
    && (previous.renderFingerprint === undefined
      ? legacyExact && previous.fingerprint === identity.fingerprint
      : previous.renderFingerprint === identity.renderFingerprint);
}
