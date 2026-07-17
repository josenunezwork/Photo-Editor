import { chromium } from '@playwright/test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const sourcePath = fileURLToPath(new URL('../public/og-image.svg', import.meta.url));
const outputPath = fileURLToPath(new URL('../public/og-image.jpg', import.meta.url));
const browser = await chromium.launch();

try {
  const page = await browser.newPage({
    colorScheme: 'dark',
    deviceScaleFactor: 1,
    viewport: { height: 630, width: 1200 },
  });
  await page.goto(pathToFileURL(sourcePath).href);
  await page.locator('svg').waitFor({ state: 'visible' });
  await page.screenshot({
    animations: 'disabled',
    caret: 'hide',
    fullPage: false,
    path: outputPath,
    quality: 90,
    type: 'jpeg',
  });
} finally {
  await browser.close();
}

console.log('Rendered public/og-image.jpg from public/og-image.svg (1200x630).');
