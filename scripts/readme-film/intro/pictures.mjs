// Makes the small WebP pictures the README's opening carries inside itself: out of the film photos, and out of what the app
// made of them, taken from the filmed page where a mark says that it lies.
//   node scripts/readme-film/intro/pictures.mjs <folder of the takes> <film photos folder> <work folder>
import { chromium } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const [takes, photos, work] = process.argv.slice(2).map((path) => resolve(path));
if (!work) throw new Error('Give three folders: the takes, the film photos, and where the small pictures go.');

const PAGE_WIDTH = 1280;
const WIDE = { width: 960, height: 640, quality: 0.78 };
const TILE = { width: 300, height: 300, quality: 0.82 };
/**
 * `box` is the square cut out of a photo: left edge as a share of its width, top edge of its height, side of its width. A
 * product's square is the one the app cut out, so it stays in its place when the white comes. Where that square is wider
 * than the photo, the photo's own edge goes on.
 */
const LIST = [
  { name: 'lake', photo: 'alpine-lake', ...WIDE },
  { name: 'dusk', take: 'peak', mark: 'dusk', ...WIDE },
  { name: 'shoe', photo: 'coral-shoe', ...WIDE },
  { name: 'blue', take: 'recolour', mark: 'blue', ...WIDE },
  { name: 'backpack', photo: 'navy-backpack', box: [0.183, 0.038, 0.63], ...TILE },
  { name: 'bottle', photo: 'ribbed-vase', box: [-0.037, 0.172, 1.075], ...TILE },
  { name: 'mug', photo: 'clay-mug', box: [0.257, 0.199, 0.643], ...TILE },
  { name: 'runner', photo: 'coral-shoe', box: [0.238, 0.103, 0.529], ...TILE },
  { name: 'candle', photo: 'blue-candle', box: [0.283, 0.209, 0.435], ...TILE },
  ...[['backpack', 'Navy backpack'], ['bottle', 'Bottle vase'], ['mug', 'Clay mug'], ['runner', 'Coral runner'], ['candle', 'Blue candle'], ['headphones', 'Cream headphones'], ['sneaker', 'White sneaker']]
    .map(([name, mark]) => ({ name: `${name}-white`, take: 'shop', mark, square: true, ...TILE })),
];

/** The square in the middle of a tile, inside the tile's own round corners. */
function middle({ x, y, width, height }) {
  const side = Math.min(width, height) * 0.975;
  return { x: x + (width - side) / 2, y: y + (height - side) / 2, width: side, height: side };
}

/** The file that shows the picture, and where on the page the picture lies in it. */
async function find({ photo, take, mark, square }) {
  if (photo) return { file: join(photos, `${photo}.jpg`) };
  const dir = join(takes, take, 'frames');
  const { frames, marks } = JSON.parse(await readFile(join(dir, 'frames.json'), 'utf8'));
  const found = marks.find((entry) => entry.label === mark);
  if (!found?.at) throw new Error(`Take "${take}" has no mark "${mark}" that says where its picture lies.`);
  // The page sends a frame only when it changes.
  return { file: join(dir, frames.filter((frame) => frame.t <= found.t).sort((a, b) => a.t - b.t).at(-1).file), at: square ? middle(found.at) : found.at };
}

/** Runs in the page. */
async function shrink({ source, at, box, pageWidth, width, height, quality }) {
  const image = new Image(); image.src = source; await image.decode();
  const scale = image.naturalWidth / pageWidth;
  const picture = at ? await createImageBitmap(image, ...[at.x, at.y, at.width, at.height].map((value) => Math.round(value * scale))) : await createImageBitmap(image);
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  const context = canvas.getContext('2d');
  context.imageSmoothingQuality = 'high'; context.fillStyle = '#fff'; context.fillRect(0, 0, width, height);
  if (box) {
    const side = box[2] * picture.width, top = box[1] * picture.height, small = width / side, left = -box[0] * picture.width * small, right = left + picture.width * small;
    if (left > 0) context.drawImage(picture, 0, top, 1, side, 0, 0, left + 1, height);
    if (right < width) context.drawImage(picture, picture.width - 1, top, 1, side, right - 1, 0, width - right + 1, height);
    context.drawImage(picture, left, -top * small, picture.width * small, picture.height * small);
  } else context.drawImage(picture, 0, 0, width, height);
  return canvas.toDataURL('image/webp', quality);
}

await mkdir(work, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage();
for (const picture of LIST) {
  const { file, at } = await find(picture);
  const url = await page.evaluate(shrink, { ...picture, at, pageWidth: PAGE_WIDTH, source: `data:image/jpeg;base64,${(await readFile(file)).toString('base64')}` });
  const bytes = Buffer.from(url.split(',')[1], 'base64');
  await writeFile(join(work, `${picture.name}.webp`), bytes);
  console.log(picture.name, `${Math.round(bytes.length / 1024)} kB`);
}
await browser.close();
