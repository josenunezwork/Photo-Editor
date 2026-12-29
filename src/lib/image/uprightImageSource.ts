/**
 * What to hand `createImageBitmap` for a photo file of the person's: the file itself wherever the browser turns it
 * upright, else upright sRGB pixels (a WebP stored turned, `turnedWebp.ts`) or a file the browser does turn (a JPEG that
 * says so only in its XMP). A photo read without this lies on its side beside every place that reads it upright, and an
 * outline or a result made from one no longer fits the other.
 */
export async function uprightImageSource(file: Blob): Promise<Blob | ImageData> {
  let head: Uint8Array;
  // A file that cannot be read is refused by the decoder, in its own words.
  try { head = new Uint8Array(await file.slice(0, 21).arrayBuffer()); } catch { return file; }
  const named = () => file instanceof File ? file : new File([file], 'photo', { type: file.type });
  if (head[0] === 0xff && head[1] === 0xd8) {
    const { jpegFileWithXmpOrientation } = await import('./jpegXmpOrientation');
    const own = named(), turned = await jpegFileWithXmpOrientation(own);
    return turned === own ? file : turned;
  }
  // The Exif flag of a WebP with parts.
  if (String.fromCharCode(...head.subarray(12, 16)) !== 'VP8X' || !(head[20]! & 8)) return file;
  if (!await (await import('./turnedWebp')).webpTurn(file)) return file;
  const { width, height, data } = await (await import('./foreignImageDecode')).decodeForeignImageToSrgbPixels(named());
  return new ImageData(new Uint8ClampedArray(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength), width, height);
}
