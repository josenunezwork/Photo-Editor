/** RGBA8 pixels stored as an Exif Orientation (1 to 8) says, turned and mirrored so that they are upright. */
export function turnPixelsUpright(data: Uint8Array, width: number, height: number, orientation: number): { width: number; height: number; data: Uint8Array } {
  if (orientation <= 1 || orientation > 8) return { width, height, data };
  const swap = orientation >= 5;
  const outWidth = swap ? height : width;
  const outHeight = swap ? width : height;
  const out = new Uint8Array(data.length);
  const source = new Uint32Array(data.buffer, data.byteOffset, width * height);
  const target = new Uint32Array(out.buffer, out.byteOffset, width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let column: number;
      let line: number;
      switch (orientation) {
        case 2: column = width - 1 - x; line = y; break;
        case 3: column = width - 1 - x; line = height - 1 - y; break;
        case 4: column = x; line = height - 1 - y; break;
        case 5: column = y; line = x; break;
        case 6: column = height - 1 - y; line = x; break;
        case 7: column = height - 1 - y; line = width - 1 - x; break;
        default: column = y; line = width - 1 - x; break; // 8
      }
      target[line * outWidth + column] = source[y * width + x]!;
    }
  }
  return { width: outWidth, height: outHeight, data: out };
}
