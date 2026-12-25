// Makes the small WebP pictures the README's opening carries inside itself.
//   node scripts/readme-film/intro/pictures.mjs <intro folder> <film photos folder> <work folder>
import { chromium } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const [intro, photos, work] = process.argv.slice(2).map((path) => resolve(path));
if (!work) throw new Error('Give three folders: the intro folder, the film photos, and where the small pictures go.');

const WIDE = { width: 960, height: 640, quality: 0.78 };
const TILE = { width: 300, height: 300, quality: 0.82 };
/** `box` is the square cut out of a photo: left edge, top edge and side, as shares of its width and height. */
const LIST = [
  { name: 'lake', from: join(intro, 'pictures/lake-before.jpg'), ...WIDE },
  { name: 'dusk', from: join(intro, 'pictures/lake-poster.jpg'), under: join(intro, 'pictures/lake-before.jpg'), ...WIDE },
  { name: 'shoe', from: join(intro, 'pictures/shoe-before.jpg'), ...WIDE },
  { name: 'blue', from: join(intro, 'pictures/shoe-after.jpg'), ...WIDE },
  { name: 'backpack', from: join(photos, 'navy-backpack.jpg'), box: [0.2, 0.02, 0.63], ...TILE },
  { name: 'bottle', from: join(photos, 'ribbed-vase.jpg'), box: [0, 0.17, 1], ...TILE },
  { name: 'mug', from: join(photos, 'clay-mug.jpg'), box: [0.251, 0.218, 0.648], ...TILE },
  { name: 'runner', from: join(photos, 'coral-shoe.jpg'), box: [0.23, 0.12, 0.536], ...TILE },
  { name: 'vase', from: join(photos, 'cat-vase.jpg'), box: [0.172, 0.254, 0.81], ...TILE },
  ...[['backpack', 'backpack'], ['bottle', 'bottle-vase'], ['mug', 'clay-mug'], ['runner', 'runner'], ['vase', 'ribbed-vase'],
    ['headphones', 'headphones'], ['sneaker', 'sneaker']]
    .map(([name, file]) => ({ name: `${name}-white`, from: join(intro, `pictures/shop-${file}-after.jpg`), box: [0, 0, 1], ...TILE })),
];

/** Runs in the page: scales one picture; with `under`, takes the headline back out of the poster's sky. */
async function shrink({ from, under, box, width, height, quality }) {
  const pixels = async (source) => {
    const image = new Image(); image.src = source; await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width, height });
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.imageSmoothingQuality = 'high'; context.fillStyle = '#fff'; context.fillRect(0, 0, width, height);
    const { naturalWidth: w, naturalHeight: h } = image;
    const side = box ? box[2] * w : 0;
    if (box) context.drawImage(image, box[0] * w, box[1] * h, side, side, 0, 0, width, height);
    else context.drawImage(image, 0, 0, width, height);
    return { canvas, context };
  };
  const { canvas, context } = await pixels(from);
  if (under) {
    // The app's grade changes the sky smoothly. Under the letters that change is carried in from around them and laid
    // on the ungraded photo, so the sky without the headline is the app's sky.
    const graded = context.getImageData(0, 0, width, height), plain = (await pixels(under)).context.getImageData(0, 0, width, height);
    const g = graded.data, p = plain.data, count = width * height;
    const letter = new Uint8Array(count);
    for (let y = Math.round(height * 0.11); y < height * 0.34; y += 1) for (let x = Math.round(width * 0.045); x < width * 0.87; x += 1) {
      const i = (y * width + x) * 4;
      if (Math.min(g[i], g[i + 1], g[i + 2]) < 205) continue;
      for (let dy = -5; dy <= 5; dy += 1) for (let dx = -5; dx <= 5; dx += 1) letter[(y + dy) * width + x + dx] = 1;
    }
    for (let c = 0; c < 3; c += 1) {
      const change = new Float32Array(count);
      for (let i = 0; i < count; i += 1) change[i] = letter[i] ? 0 : g[i * 4 + c] - p[i * 4 + c];
      for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { // a first guess: straight across each gap
        if (!letter[y * width + x]) continue;
        let end = x; while (letter[y * width + end]) end += 1;
        const a = change[y * width + x - 1], b = change[y * width + end];
        for (let k = x; k < end; k += 1) change[y * width + k] = a + ((b - a) * (k - x + 1)) / (end - x + 1);
        x = end;
      }
      for (let round = 0; round < 1500; round += 1) for (let i = width; i < count - width; i += 1) {
        if (letter[i]) change[i] = (change[i - 1] + change[i + 1] + change[i - width] + change[i + width]) / 4;
      }
      for (let i = 0; i < count; i += 1) if (letter[i]) g[i * 4 + c] = p[i * 4 + c] + change[i];
    }
    context.putImageData(graded, 0, 0);
  }
  return canvas.toDataURL('image/webp', quality);
}

await mkdir(work, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage();
const data = async (path) => `data:image/jpeg;base64,${(await readFile(path)).toString('base64')}`;
for (const picture of LIST) {
  const url = await page.evaluate(shrink, { ...picture, from: await data(picture.from), under: picture.under && await data(picture.under) });
  const bytes = Buffer.from(url.split(',')[1], 'base64');
  await writeFile(join(work, `${picture.name}.webp`), bytes);
  console.log(picture.name, `${Math.round(bytes.length / 1024)} kB`);
}
await browser.close();
