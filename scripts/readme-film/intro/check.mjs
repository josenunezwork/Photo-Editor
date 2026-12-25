// Looks at the opening moment by moment, in Chromium.
//   node scripts/readme-film/intro/check.mjs <intro.svg> <folder> 1.2 3.4 ...   full pictures at these seconds
//   node scripts/readme-film/intro/check.mjs <intro.svg> <folder> --every 0.0166667   every frame, for a video
import { chromium } from '@playwright/test';
import { mkdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const [file, folder, ...rest] = process.argv.slice(2);
const svg = await readFile(resolve(file), 'utf8'), loop = Number(/dur="([\d.]+)s"/.exec(svg)[1]);
const every = rest[0] === '--every' ? Number(rest[1]) : 0;
const times = every ? Array.from({ length: Math.round(loop / every) }, (_, i) => i * every) : rest.map(Number);
await mkdir(folder, { recursive: true });
const browser = await chromium.launch();
// Four tabs of one browser share the frames of a video.
await Promise.all(Array.from({ length: every ? 4 : 1 }, async (_, tab, tabs = every ? 4 : 1) => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 640 } });
  await page.setContent(`<body style="margin:0;background:#fff">${svg}</body>`);
  await page.evaluate(() => document.querySelector('svg').pauseAnimations());
  await page.waitForTimeout(400);
  for (let i = tab; i < times.length; i += tabs) {
    await page.evaluate((s) => { document.querySelector('svg').setCurrentTime(s); return new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); }); }, times[i]);
    await page.screenshot({ path: join(folder, every ? `f${String(i).padStart(4, '0')}.jpg` : `t${times[i].toFixed(2)}.jpg`), type: 'jpeg', quality: every ? 90 : 92 });
  }
}));
await browser.close();
