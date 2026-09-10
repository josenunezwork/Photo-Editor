/**
 * Does this container declare a colour transform the browser would have to
 * apply on decode?
 *
 * `createImageBitmap(..., { colorSpaceConversion: 'default' })` converts a
 * *tagged* source into a browser-defined destination space, which is why
 * `open.ts` draws that result through an explicitly sRGB Canvas2D surface
 * before uploading it. An *untagged* source is decoded with no transform at
 * all, so that normalization pass changes nothing about the colour — it only
 * moves the pixels into premultiplied 8-bit backing storage, which cannot
 * retain RGB beneath zero alpha and quantizes it beneath low alpha.
 *
 * So this predicate answers exactly one question: may the straight-alpha
 * bitmap be uploaded as-is? It answers "no" for anything it does not
 * positively recognise as transform-free, including every container it does
 * not parse. A wrong colour transform is a worse defect than premultiplication
 * loss, so the fallback is always the existing normalized path.
 *
 * Deliberately separate from `colorProfile.ts`, whose job is to *summarize*
 * a profile for the document's colour settings. This one decides a pixel-path
 * question and must stay conservative independently of that summary — a PNG
 * with `gAMA` but no ICC profile summarizes as unmanaged yet is still
 * colour-transformed on decode.
 */
export function declaresNoColorTransform(bytes: Uint8Array): boolean {
  if (isPng(bytes)) return pngDeclaresNoColorTransform(bytes);
  if (isWebp(bytes)) return webpDeclaresNoColorTransform(bytes);

  // JPEG and everything else keep the normalized path. JPEG has no alpha
  // channel, so premultiplication is the identity there and this boundary
  // buys it nothing; formats this module cannot parse are not safe to assume
  // untagged. Both are documented fallbacks, not oversights.
  return false;
}

function isPng(bytes: Uint8Array): boolean {
  return bytes.length >= 8 && bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71
    && bytes[4] === 13 && bytes[5] === 10 && bytes[6] === 26 && bytes[7] === 10;
}

function isWebp(bytes: Uint8Array): boolean {
  return bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP';
}

/**
 * `sRGB` is not disqualifying: it names sRGB itself, which is the space the
 * bitmap bytes are already in. `iCCP`, `gAMA`, `cHRM` and `cICP` all make the
 * browser resample the colour, and `acTL` makes the file an animation whose
 * still frame this path has no business choosing.
 */
function pngDeclaresNoColorTransform(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let sawEnd = false;

  for (let offset = 8; offset + 12 <= bytes.length;) {
    const length = view.getUint32(offset);
    const type = ascii(bytes, offset + 4, 4);
    if (['iCCP', 'gAMA', 'cHRM', 'cICP', 'acTL'].includes(type)) return false;
    if (type === 'IEND') sawEnd = true;
    const next = offset + length + 12;
    if (next <= offset || next > bytes.length) return false;
    offset = next;
  }

  return sawEnd;
}

/** A WebP carries its profile in an `ICCP` chunk inside the extended header. */
function webpDeclaresNoColorTransform(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(4, true) + 8 > bytes.length) return false;
  let sawImage = false;

  for (let offset = 12; offset + 8 <= bytes.length;) {
    const type = ascii(bytes, offset, 4);
    const length = view.getUint32(offset + 4, true);
    if (type === 'ICCP') return false;
    // An animation's still frame is not this path's to choose, and an unknown
    // chunk may carry colour information this module does not model.
    if (!['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'EXIF', 'XMP '].includes(type)) return false;
    if (type === 'VP8 ' || type === 'VP8L') sawImage = true;
    const next = offset + 8 + length + (length % 2);
    if (next <= offset || next > bytes.length) return false;
    offset = next;
  }

  return sawImage;
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  let result = '';
  for (let index = 0; index < length; index += 1) result += String.fromCharCode(bytes[offset + index] ?? 0);
  return result;
}
