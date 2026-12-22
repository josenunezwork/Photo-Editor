/**
 * How a 16-bit document's layers travel to and from files: the exact half-float values beside the 8-bit PNG every
 * reader needs. An 8-bit document takes none of these paths, so its files stay as they were.
 */
import type { Compositor } from '@/engine/Compositor';
import { halfColorHoldsOnlySrgbBytes } from '@/engine/gl/rawTextureSnapshot';
import type { createGimpshopArchive, ParsedGimpshopProject } from '@/lib/project/gimpshop';
import { readProjectDeepRasterAsset, type DeepProjectRasterPixels } from '@/lib/project/deepRasterArchive';
import type { DeepDecodedPixels } from '@/lib/image/decodeWorkerClient';
import type { Document } from '@/model/Document';

type ArchiveOptions = Parameters<typeof createGimpshopArchive>[0];

/** Save options that keep a 16-bit document's depth; empty for an 8-bit one. A layer holding only 8-bit values needs no second copy. */
export function deepSaveOptions(
  compositor: Pick<Compositor, 'readLayerHalfPixels'>,
  document: Pick<Document, 'bitDepth'>,
  onSkipped: (layerIds: readonly string[]) => void,
): Pick<ArchiveOptions, 'readLayerDeepPixels' | 'onDeepRasterSkipped'> {
  if (document.bitDepth !== 16) return {};
  return {
    readLayerDeepPixels: (layer) => {
      const half = compositor.readLayerHalfPixels(layer);
      return half && !halfColorHoldsOnlySrgbBytes(half.data) ? { format: 'rgba16f-half', ...half } : null;
    },
    onDeepRasterSkipped: onSkipped,
  };
}

/** Marks a half value no layer may hold: not a number, infinite, or an alpha outside 0 to 1. */
const UNUSABLE = 256;
let halfCodes: CodeTables | null = null;

interface CodeTables { readonly colour: Uint16Array; readonly alpha: Uint16Array }

/** The 8-bit code each half value is saved as, for colour and for alpha. */
function halfCodeTables(): CodeTables {
  if (halfCodes) return halfCodes;
  const colour = new Uint16Array(65_536);
  const alpha = new Uint16Array(65_536);
  for (let bits = 0; bits < 65_536; bits += 1) {
    const exponent = (bits >> 10) & 31;
    const size = exponent === 0 ? (bits & 1023) * 2 ** -24 : (1 + (bits & 1023) / 1024) * 2 ** (exponent - 15);
    const value = bits & 0x8000 ? -size : size;
    const unit = Math.min(1, Math.max(0, value));
    colour[bits] = exponent === 31 ? UNUSABLE : Math.round(255 * (unit <= 0.003_130_8 ? unit * 12.92 : 1.055 * Math.pow(unit, 1 / 2.4) - 0.055));
    // A renderer may leave an alpha a rounding step outside the range.
    alpha[bits] = exponent === 31 || value < -1 / 255 || value > 1 + 1 / 255 ? UNUSABLE : Math.round(255 * unit);
  }
  halfCodes = { colour, alpha };
  return halfCodes;
}

/** The same for the whole-number sRGB format, which this app reads and never writes. */
function integerCodeTables(): CodeTables {
  const codes = Uint16Array.from({ length: 65_536 }, (_, value) => Math.round(value / 257));
  return { colour: codes, alpha: codes };
}

/**
 * Whether stored 16-bit values are usable and are the picture the 8-bit pixels show. Save writes both from one texture,
 * so they differ by a rounding step at most; anything more means another program or damage changed one of them. A
 * colour difference counts by how much of it shows through its alpha.
 */
function showsSamePicture({ data, format }: DeepProjectRasterPixels, eightBit: Uint8Array): boolean {
  if (data.length !== eightBit.length) return false;
  const { colour, alpha } = format === 'rgba16f-half' ? halfCodeTables() : integerCodeTables();
  for (let at = 0; at < data.length; at += 4) {
    const a = alpha[data[at + 3]!]!;
    if (a === UNUSABLE || Math.abs(a - eightBit[at + 3]!) > 1) return false;
    for (let channel = at; channel < at + 3; channel += 1) {
      const code = colour[data[channel]!]!;
      if (code === UNUSABLE || Math.abs(code - eightBit[channel]!) * a > 2 * 255) return false;
    }
  }
  return true;
}

/**
 * A project layer's 16-bit pixels as the renderer takes them, or null when its 8-bit pixels are what to show: the file
 * holds only those, or its 16-bit values do not show the same picture (`onUnusable`). `readEightBit` reads the layer
 * after its 8-bit pixels are uploaded, and is asked only when there are 16-bit values to compare.
 */
export function readProjectLayerDepth(
  project: Pick<ParsedGimpshopProject, 'files'>,
  layer: { readonly deepRasterAsset?: string } | undefined,
  readEightBit: () => { readonly data: Uint8Array } | null,
  onUnusable?: () => void,
): DeepDecodedPixels | null {
  if (!layer?.deepRasterAsset) return null;
  const deep = readProjectDeepRasterAsset(project, layer.deepRasterAsset);
  const eightBit = readEightBit();
  if (eightBit && showsSamePicture(deep, eightBit.data)) {
    return { ...deep, format: deep.format === 'rgba16f-half' ? 'rgba16f-linear' : deep.format };
  }
  onUnusable?.();
  return null;
}
