import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PNG } from 'pngjs';

const out = process.argv[2];
if (!out || process.argv.length !== 3) throw new Error('Usage: node scripts/automationAgentKit/smoke-inputs.mjs <new-input-directory>');
mkdirSync(out);
const images = [[1000, 800], [900, 1000], [1024, 1024]];
for (const [index, [width, height]] of images.entries()) {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      const inside = x > width / 4 && x < 3 * width / 4 && y > height / 4 && y < 3 * height / 4;
      png.data.set(inside ? [50 + index * 70, 80, 180 - index * 50, index === 2 ? 128 : 255] : [255, 255, 255, index === 2 ? 0 : 255], offset);
    }
  }
  const bytes = PNG.sync.write(png, { colorType: 6, inputColorType: 6 });
  const path = resolve(out, `image-0${index + 1}.png`);
  writeFileSync(path, bytes, { flag: 'wx' });
  console.log(JSON.stringify({ path, width, height, sha256: createHash('sha256').update(bytes).digest('hex') }));
}
