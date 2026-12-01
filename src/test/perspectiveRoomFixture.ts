import type { RgbaImage } from '@/lib/marketplace/types';

export function perspectiveRoomFixture(scale = 1, { projective = true, rails = 7 } = {}): RgbaImage {
  const width = 500 * scale, height = 360 * scale;
  const posts = Array.from({ length: rails }, (_, i) => i * 49 - 147);
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / scale - 180;
    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / scale - 250;
      const w = projective ? 1 + 0.0008 * v : 1;
      const roomX = (u - (projective ? 0.032 * v : 0)) / w;
      const roomY = (v + (projective ? 0.032 * u : 0)) / w;
      const rail = posts.some(position => Math.abs(roomX - position) < 2.5);
      const shelf = Math.abs(roomY - 125) < 3 || Math.abs(roomY + 125) < 3;
      const luma = rail ? 25 : shelf ? 95 : 235;
      const offset = (y * width + x) * 4;
      data[offset] = luma; data[offset + 1] = luma; data[offset + 2] = luma; data[offset + 3] = 255;
    }
  }
  return { width, height, data };
}
