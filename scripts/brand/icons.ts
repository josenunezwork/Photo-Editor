import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { chromium } from '@playwright/test';

import { APP_NAME } from '@/lib/brand';
import { brandDrawing, type BrandDetail } from '@/lib/brandDrawing';
import { BRAND_LARGE, BRAND_MEDIUM } from '@/lib/brandDrawingDetailed';

const TILE = '#0b0b0c';
const ARCHES = '#fff';

interface IconShape {
  readonly detail: BrandDetail;
  /** Width of the logo and of the tile, in hundredths of the picture. */
  readonly mark: number;
  readonly tile: number;
  /** A full square, for a system that cuts its own shape. */
  readonly square?: true;
}

/** The small drawing and the large mark keep the logo readable in a browser tab, where the whole tile is 16 px. */
const TAB: IconShape = { detail: 'small', mark: 87.1875, tile: 100 };
const APP_SMALL: IconShape = { detail: BRAND_MEDIUM, mark: 75.9375, tile: 100 };
const APP: IconShape = { detail: BRAND_LARGE, mark: 73.125, tile: 100 };
/** Android may cut anything outside the middle 80% circle. */
const MASKABLE: IconShape = { detail: BRAND_LARGE, mark: 58.125, tile: 100, square: true };
const APPLE_TOUCH: IconShape = { detail: BRAND_MEDIUM, mark: 66.5625, tile: 100, square: true };
/** The macOS grid: 824 of 1024. */
const DESKTOP: IconShape = { detail: BRAND_LARGE, mark: 59.0625, tile: 80.46875 };

/** One corner of the tile, from where the first edge begins to bend to where the second is straight: how far along each edge, in corner radii. */
const BEND = [
  [1.528665, 0], [1.08849296, 0], [0.86840694, 0], [0.63149379, 0.07491139], [0.37282383, 0.16905956],
  [0.16905956, 0.37282383], [0.07491139, 0.63149379], [0, 0.86840694], [0, 1.08849296], [0, 1.528665],
] as const;

/** The tile's outline. Its corners begin gently, as the systems' own icons do; a plain `rx` starts at once and looks harder. */
function tilePath(size: number): string {
  const near = (100 - size) / 2, far = near + size, radius = size * 0.225;
  const corners: readonly ((a: number, b: number) => readonly number[])[] = [
    (a, b) => [far - a, near + b], (a, b) => [far - b, far - a], (a, b) => [near + a, far - b], (a, b) => [near + b, near + a],
  ];
  return `M${corners.map((at) => {
    const [start, ...curves] = BEND.map(([a, b]) => at(a * radius, b * radius).map((value) => Math.round(value * 100) / 100).join(' '));
    return `${start}C${curves.join(' ')}`;
  }).join('L')}Z`;
}

export function iconSvg({ detail, mark, tile, square }: IconShape): string {
  const inset = (100 - mark) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" role="img" aria-label="${APP_NAME}">
  <path d="${square ? 'M0 0H100V100H0Z' : tilePath(tile)}" fill="${TILE}"/>
  <g color="${ARCHES}" transform="translate(${inset} ${inset}) scale(${mark / 100})">${brandDrawing(detail)}</g>
</svg>
`;
}

const PICTURES: readonly { readonly file: string; readonly size: number; readonly shape: IconShape }[] = [
  { file: 'public/icon-192.png', size: 192, shape: APP_SMALL },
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
