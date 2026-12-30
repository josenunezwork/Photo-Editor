import { sized } from '@/lib/automation/askChain/picture';

/** The model's own small mask as large as the picture. */
export function coverAt({ alpha, height, width }: { readonly width: number; readonly height: number; readonly alpha: Uint8Array }, size: { readonly width: number; readonly height: number }): Uint8Array {
  const gray = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < width * height; p += 1) { gray.fill(alpha[p]!, p * 4, p * 4 + 3); gray[p * 4 + 3] = 255; }
  const large = sized({ width, height, data: gray }, { width: size.width, height: size.height }), cover = new Uint8Array(size.width * size.height);
  for (let p = 0; p < cover.length; p += 1) cover[p] = large.data[p * 4]!;
  return cover;
}
