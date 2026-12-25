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
/** `box` is the square cut out of a picture: left edge, top edge and side, as shares of its width and height. */
const LIST = [
  { name: 'lake', photo: 'alpine-lake', ...WIDE },
  { name: 'dusk', take: 'peak', mark: 'dusk', ...WIDE },
  { name: 'shoe', photo: 'coral-shoe', ...WIDE },
  { name: 'blue', take: 'recolour', mark: 'blue', ...WIDE },
  { name: 'backpack', photo: 'navy-backpack', box: [0.2, 0.02, 0.63], ...TILE },
  { name: 'bottle', photo: 'ribbed-vase', box: [0, 0.17, 1], ...TILE },
  { name: 'mug', photo: 'clay-mug', box: [0.251, 0.218, 0.648], ...TILE },
  { name: 'runner', photo: 'coral-shoe', box: [0.23, 0.12, 0.536], ...TILE },
  { name: 'vase', photo: 'cat-vase', box: [0.172, 0.254, 0.81], ...TILE },
  ...[['backpack', 'Navy backpack'], ['bottle', 'Bottle vase'], ['mug', 'Clay mug'], ['runner', 'Coral runner'], ['vase', 'Ribbed vase'], ['headphones', 'Cream headphones'], ['sneaker', 'White sneaker']]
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
  if (box) context.drawImage(picture, box[0] * picture.width, box[1] * picture.height, box[2] * picture.width, box[2] * picture.width, 0, 0, width, height);
  else context.drawImage(picture, 0, 0, width, height);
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
