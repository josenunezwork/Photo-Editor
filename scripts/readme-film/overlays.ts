// Caption pills, title cards and the backdrop, drawn as HTML and saved as images for ffmpeg.
import { join } from 'node:path';

import { chromium, type Page } from '@playwright/test';

const escape = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
const FONT = "-apple-system, 'Helvetica Neue', Arial, sans-serif";
/** Graphite with a warm and a cool glow: the app's own colors. */
export const BACKDROP = 'radial-gradient(90% 80% at 8% 0%, #ff7a5966, transparent 62%), radial-gradient(90% 90% at 100% 100%, #5b7cff55, transparent 60%), radial-gradient(70% 70% at 90% 0%, #c45bff33, transparent 60%), #131418';

interface Size { readonly width: number; readonly height: number }

const captionHtml = (text: string): string => `<div id="caption" style="display:inline-block;padding:40px"><div style="padding:12px 24px;border-radius:999px;background:#101114ee;color:#fff;white-space:nowrap;font:600 25px/1.25 ${FONT};letter-spacing:-.01em;box-shadow:0 0 0 1px #ffffff2e,0 8px 28px #0009">${escape(text)}</div></div>`;

/** A card's first line is its title; the rest are smaller. */
const cardHtml = (card: string): string => {
  const [title, ...lines] = card.split('\n');
  return `<div style="position:fixed;inset:0;display:grid;place-content:center;gap:16px;background:${BACKDROP};color:#f7f7f8;text-align:center;font:400 29px/1.4 ${FONT}"><div style="font-size:86px;font-weight:700;letter-spacing:-.04em">${escape(title!)}</div>${lines.map((line) => `<div style="color:#c9c9cf">${escape(line)}</div>`).join('')}</div>`;
};

/** The app's window on the backdrop: 4.5 % of the picture stays free on each side. */
export function windowBox(out: Size): { readonly x: number; readonly y: number; readonly width: number; readonly height: number } {
  const even = (value: number): number => Math.round(value / 2) * 2;
  const x = even(out.width * 0.045);
  const y = even(out.height * 0.045);
  return { x, y, width: out.width - 2 * x, height: out.height - 2 * y };
}

async function render(page: Page, html: string, path: string): Promise<void> {
  await page.setContent(`<style>body{margin:0}</style>${html}`);
  await page.screenshot(path.endsWith('.png') ? { path, omitBackground: true } : { path, quality: 95, type: 'jpeg' });
}

export interface OverlayJob {
  readonly cards: readonly string[];
  readonly captions: readonly string[];
  readonly out: Size;
  /** Where the app's picture stands, and how round its corners are; null leaves it square and full. */
  readonly window: (Size & { readonly x: number; readonly y: number; readonly radius: number }) | null;
  /** Rounds the corners of the whole picture, backdrop and all. */
  readonly outerRadius?: number;
}

/** Writes caption-N.png (cut to the pill), card-N.jpg, backdrop.png, mask.png and outer.png. */
export async function renderOverlays(dir: string, o: OverlayJob): Promise<void> {
  if (o.cards.length + o.captions.length === 0 && o.window === null) return;
  const browser = await chromium.launch();
  try {
    const layer = await browser.newPage({ viewport: { width: 1280, height: Math.round((1280 * o.out.height) / o.out.width) }, deviceScaleFactor: o.out.width / 1280 });
    for (const [index, text] of o.captions.entries()) {
      await layer.setContent(`<style>body{margin:0}</style>${captionHtml(text)}`);
      await layer.locator('#caption').screenshot({ path: join(dir, `caption-${index.toString()}.png`), omitBackground: true });
    }
    for (const [index, card] of o.cards.entries()) await render(layer, cardHtml(card), join(dir, `card-${index.toString()}.jpg`));
    if (o.window !== null) {
      const pixels = await browser.newPage({ viewport: o.out, deviceScaleFactor: 1 });
      const { x, y, width, height, radius } = o.window;
      const box = (left: number, top: number, look: string): string => `<div style="position:fixed;left:${left.toString()}px;top:${top.toString()}px;width:${width.toString()}px;height:${height.toString()}px;border-radius:${radius.toString()}px;${look}"></div>`;
      await render(pixels, `<div style="position:fixed;inset:0;background:${BACKDROP}"></div>${box(x, y, 'box-shadow:0 0 0 1px #ffffff30,0 24px 70px #000b;background:#1c1d1f')}`, join(dir, 'backdrop.png'));
      await render(pixels, `<div style="position:fixed;inset:0;background:#000"></div>${box(0, 0, 'background:#fff')}`, join(dir, 'mask.png'));
      if (o.outerRadius !== undefined) await render(pixels, `<div style="position:fixed;inset:0;background:#000"></div><div style="position:fixed;inset:0;background:#fff;border-radius:${o.outerRadius.toString()}px"></div>`, join(dir, 'outer.png'));
    }
  } finally {
    await browser.close();
  }
}
