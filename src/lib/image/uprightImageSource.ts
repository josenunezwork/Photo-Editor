import { jpegFileWithXmpOrientation } from './jpegXmpOrientation';
import { uprightWebpSource } from './webpTurn';

/**
 * What to hand `createImageBitmap` for a photo file of the person's: the file itself wherever the browser turns it
 * upright, else upright sRGB pixels (a WebP stored turned) or a file the browser does turn (a JPEG that says so only in
 * its XMP). A photo read without this lies on its side beside every place that reads it upright.
 */
export async function uprightImageSource(file: Blob): Promise<Blob | ImageData> {
  const source = await uprightWebpSource(file);
  if (source !== file || file.type !== 'image/jpeg') return source;
  // One that cannot be read is refused by the decoder, in its own words.
  const own = file instanceof File ? file : new File([file], 'photo', { type: file.type }), turned = await jpegFileWithXmpOrientation(own).catch(() => own);
  return turned === own ? file : turned;
}
