// Caption pills and title cards, drawn as HTML at the takes' 2x size and saved as images for ffmpeg.
import { join } from 'node:path';

import { chromium } from '@playwright/test';

const escape = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
const FONT = "-apple-system, 'Helvetica Neue', Arial, sans-serif";

const captionHtml = (text: string): string => `<div style="position:fixed;left:24px;bottom:24px;padding:11px 20px;border-radius:14px;background:#111113;color:#fff;font:600 24px/1.25 ${FONT};box-shadow:0 0 0 1px #ffffff2e,0 6px 24px #0007">${escape(text)}</div>`;

/** A card's first line is its title; the rest are smaller. */
const cardHtml = (card: string): string => {
  const [title, ...lines] = card.split('\n');
  return `<div style="position:fixed;inset:0;display:grid;place-content:center;gap:14px;background:#161718;color:#f4f4f5;text-align:center;font:400 28px/1.4 ${FONT}"><div style="font-size:76px;font-weight:650;letter-spacing:-.03em">${escape(title!)}</div>${lines.map((line) => `<div style="color:#b4b4b8">${escape(line)}</div>`).join('')}</div>`;
};

export async function renderOverlays(dir: string, cards: readonly string[], captions: readonly string[], viewport: { width: number; height: number }): Promise<void> {
  if (cards.length + captions.length === 0) return;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport, deviceScaleFactor: 2 });
    for (const [index, text] of captions.entries()) {
      await page.setContent(captionHtml(text));
      await page.screenshot({ path: join(dir, `caption-${index.toString()}.png`), omitBackground: true });
    }
    for (const [index, card] of cards.entries()) {
      await page.setContent(cardHtml(card));
      await page.screenshot({ path: join(dir, `card-${index.toString()}.jpg`), quality: 95, type: 'jpeg' });
    }
  } finally {
    await browser.close();
  }
}
