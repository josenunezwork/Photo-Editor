/** How the app holds what a program makes. A photo of 12 million pixels takes 48 MB as pixels and about 4 as a file: the first ones stay pixels, the others become the file they will be saved as. Large files leave the memory, too. */
import type { ProgramBoxGiven, ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import { decodeBlobToImageData, type EncodeOptions, type ExportFormat } from '@/lib/export/exportFormats';
import { encodeInWorker } from '@/lib/export/encoderWorker';

export type PictureResult = Extract<ProgramBoxResult, { readonly kind: 'picture' }>;

const MOST_PIXEL_BYTES = 512 * 1024 * 1024;
const FORMATS: Readonly<Record<string, ExportFormat>> = { png: 'png', jpg: 'jpeg', jpeg: 'jpeg', webp: 'webp', tif: 'tiff', tiff: 'tiff' };
const formatOf = ({ name }: PictureResult): ExportFormat => FORMATS[/[^.]*$/u.exec(name)![0].toLowerCase()] ?? 'png';
const howTo = (format: ExportFormat, { dpi, quality }: PictureResult): EncodeOptions => ({ format, ...(format === 'jpeg' || format === 'webp' ? { quality: (quality ?? 92) / 100 } : {}), ...(dpi ? { resolution: dpi } : {}) });

/** Two photos with the same print have the same pixels. */
const printOf = async ({ data, width }: { readonly width: number; readonly data: Uint8Array }): Promise<string> => `${String(width)} ${[...new Uint8Array(await crypto.subtle.digest('SHA-256', data as Uint8Array<ArrayBuffer>))].join(' ')}`;

/** For one program: `given` hears of each photo it is handed, `pack` of each result. */
export function picturePacker(most = MOST_PIXEL_BYTES): { readonly given: (name: string, photo: ProgramBoxGiven) => Promise<void>; readonly pack: (result: ProgramBoxResult) => Promise<ProgramBoxResult> } {
  const prints = new Map<string, string>();
  let held = 0;
  return {
    given: async (name, photo) => { if ('data' in photo) prints.set(await printOf(photo), name); },
    pack: async (result) => {
      if (held + result.bytes.byteLength <= most) { held += result.bytes.byteLength; return result; }
      if (result.kind === 'photoshop' || result.kind === 'file') return { ...result, bytes: new Uint8Array(), packed: { same: null, file: new Blob([result.bytes as Uint8Array<ArrayBuffer>]) } };
      if (result.kind !== 'picture') return result;
      const { bytes: data, height, width } = result, same = prints.get(await printOf({ width, data })) ?? null, format = formatOf(result);
      // No page shows a TIFF: it stays a PNG until it is saved, which loses nothing. The pixels are copied, not handed over: when it cannot be packed they are still needed.
      try { return { ...result, bytes: new Uint8Array(), packed: { same, file: await encodeInWorker({ width, height, data }, howTo(format === 'tiff' ? 'png' : format, result)) } }; }
      catch { return result; }
    },
  };
}

export async function unpacked(file: Blob): Promise<ProgramBoxGiven> {
  const { data, height, width } = await decodeBlobToImageData(file);
  return { width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
}

/** A result for a small view. */
export const bitmapOf = ({ bytes, height, packed, width }: PictureResult): Promise<ImageBitmap> => createImageBitmap(packed?.file ?? new ImageData(new Uint8ClampedArray(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength), width, height));

/** The file it is saved as. */
export async function fileOf(result: PictureResult): Promise<Blob> {
  const { bytes, height, packed, width } = result, format = formatOf(result);
  if (packed && format !== 'tiff') return packed.file;
  const pixels = packed ? await unpacked(packed.file) : { width, height, data: bytes };
  if (!('data' in pixels)) throw new Error('This picture could not be read.');
  return encodeInWorker({ width, height, data: pixels.data }, howTo(format, result));
}
