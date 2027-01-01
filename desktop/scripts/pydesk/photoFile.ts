/** Whether a file is a photo that one of our own readers opens, by how it begins: the app hands a photo in under the name that the person gave it, whatever the file is now. */
import { open } from 'node:fs/promises';

const HEAD = 256, BRANDS = /^(?:hei[cxms]|hev[cxms]|mif1|msf1)$/u;
/** HEIC, and not AVIF or a camera's raw file, which come in the same box. */
function isHeic(head: string): boolean {
  if (head.slice(4, 8) !== 'ftyp') return false;
  const size = Buffer.from(head.slice(0, 4), 'latin1').readUInt32BE(0), brands = [head.slice(8, 12), ...(head.slice(16, Math.max(16, size)).match(/[^]{4}/gu) ?? [])];
  return !brands.some((one) => one === 'avif' || one === 'avis') && brands.some((one) => BRANDS.test(one));
}
export async function isPhotoFile(path: string): Promise<boolean> {
  const file = await open(path), bytes = Buffer.alloc(HEAD);
  let head = '';
  try { head = bytes.toString('latin1', 0, (await file.read(bytes, 0, HEAD, 0)).bytesRead); } finally { await file.close(); }
  // A camera's raw file begins as a TIFF does, and none of our readers opens it: there the name has to say it, too.
  return /^(?:\x89PNG\r\n\x1a\n|\xff\xd8\xff|RIFF[^]{4}WEBP)/u.test(head) || isHeic(head) || (/^(?:II\*\0|MM\0\*)/u.test(head) && /\.tiff?$/iu.test(path));
}
