import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { chromium } from '@playwright/test';

import { APP_NAME } from '@/lib/brand';
import { BRAND_DRAWING } from '@/lib/brandDrawing';

const CREAM = '#fff1e4';
const GRAPHITE = '<linearGradient id="brand-tile" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#333337"/><stop offset="1" stop-color="#1b1b1d"/></linearGradient>';

interface IconShape {
  /** Width of the logo and of the tile, in hundredths of the picture. */
  readonly mark: number;
  readonly tile: number;
  /** Corner radius in hundredths of the tile; 0 fills the picture for a system that cuts its own shape. */
  readonly corner: number;
}

/** The large mark keeps the logo readable in a browser tab, where the whole tile is 16 px. */
const TAB: IconShape = { mark: 76, tile: 100, corner: 22 };
const APP: IconShape = { mark: 64, tile: 94, corner: 22 };
/** Android may cut anything outside the middle 80% circle. */
const MASKABLE: IconShape = { mark: 54, tile: 100, corner: 0 };
const APPLE_TOUCH: IconShape = { mark: 64, tile: 100, corner: 0 };
/** The macOS grid: 824 of 1024. */
const DESKTOP: IconShape = { mark: 52, tile: 80.5, corner: 22.5 };

export function iconSvg({ mark, tile, corner }: IconShape): string {
  const edge = (100 - tile) / 2, inset = (100 - mark) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" role="img" aria-label="${APP_NAME}">
  <defs>${GRAPHITE}</defs>
  <rect x="${edge}" y="${edge}" width="${tile}" height="${tile}" rx="${(tile * corner) / 100}" fill="url(#brand-tile)"/>
  <g color="${CREAM}" transform="translate(${inset} ${inset}) scale(${mark / 100})">${BRAND_DRAWING}</g>
</svg>
`;
}

const PICTURES: readonly { readonly file: string; readonly size: number; readonly shape: IconShape }[] = [
  { file: 'public/icon-192.png', size: 192, shape: APP },
  { file: 'public/icon-512.png', size: 512, shape: APP },
  { file: 'public/icon-maskable-512.png', size: 512, shape: MASKABLE },
  { file: 'public/apple-touch-icon.png', size: 180, shape: APPLE_TOUCH },
  { file: 'desktop/icon.png', size: 1024, shape: DESKTOP },
];

const INLINE_ICON = /(?<=<link rel="icon" href=")data:image\/svg\+xml,[^"]*(?=")/u;

/** The page head's own copy of the tab icon, which shows before any file has loaded. */
export function withInlineIcon(html: string): string {
  if (!INLINE_ICON.test(html)) throw new Error('index.html: the inline icon link is gone. Mend INLINE_ICON in scripts/brand/icons.ts.');
  const svg = iconSvg(TAB).replace(/\n\s*/gu, '').replaceAll('"', '\'');
  return html.replace(INLINE_ICON, () => `data:image/svg+xml,${svg.replace(/[%#<>{}]/gu, encodeURIComponent)}`);
}

/** Writes every icon under `root` and returns their paths. */
export async function writeIcons(root: string): Promise<string[]> {
  const save = (file: string, bytes: string | Uint8Array) => { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), bytes); };
  save('public/icon.svg', iconSvg(TAB));
  const browser = await chromium.launch();
  try {
    for (const { file, size, shape } of PICTURES) {
      const page = await browser.newPage({ deviceScaleFactor: 1, viewport: { width: size, height: size } });
      await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${iconSvg(shape)}`);
      save(file, await page.screenshot({ omitBackground: true, type: 'png' }));
      await page.close();
    }
  } finally {
    await browser.close();
  }
  return ['public/icon.svg', ...PICTURES.map(({ file }) => file)];
}
