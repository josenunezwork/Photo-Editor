import { chromium } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type ViteDevServer } from 'vite';

describe('browser text raster layout parity', () => {
  let server: ViteDevServer; let origin = '';
  beforeAll(async () => { server = await createServer({ configFile: false, root: process.cwd(), logLevel: 'silent', server: { host: '127.0.0.1', port: 0 } }); await server.listen(); origin = server.resolvedUrls?.local[0] ?? ''; });
  afterAll(async () => { await server?.close(); });

  it('clips auto-fit raster alpha inside the bounded box with center/right anchors and tracking', async () => {
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage(); await page.goto(origin);
      const result = await page.evaluate(async () => {
        const module = await (0, eval)('import("/src/lib/text.ts")') as typeof import('./text');
        const text = { content: 'A very long title\nwith tracking', fontFamily: 'Arial', fontSize: 32, color: '#ffffff', align: 'right' as const, bold: false, italic: false, letterSpacing: 2, lineHeight: 1, x: 12, y: 8, boxWidth: 50, boxHeight: 20, overflow: 'auto-fit' as const };
        const pixels = module.renderTextToPixels(text, 100, 60);
        const points: Array<[number, number]> = [];
        for (let y = 0; y < 60; y += 1) for (let x = 0; x < 100; x += 1) if (pixels[(y * 100 + x) * 4 + 3] > 0) points.push([x, y]);
        return { count: points.length, inside: points.every(([x, y]) => x >= 12 && x < 62 && y >= 8 && y < 28) };
      });
      expect(result.count).toBeGreaterThan(0); expect(result.inside).toBe(true);
    } finally { await browser.close(); }
  });

  it('keeps point-text left, center, and right anchors aligned across raster, CSS, and SVG', async () => {
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage(); await page.goto(origin);
      const result = await page.evaluate(async () => {
        const textModule = await (0, eval)('import("/src/lib/text.ts")') as typeof import('./text');
        const cssModule = await (0, eval)('import("/src/lib/textCss.ts")') as typeof import('./textCss');
        const alignments = ['left', 'center', 'right'] as const;
        return alignments.map((align) => {
          const text = { content: 'MMMM', fontFamily: 'Arial', fontSize: 32, color: '#ffffff', align, bold: false, italic: false, letterSpacing: 0, lineHeight: 1, x: 100, y: 12 };
          const pixels = textModule.renderTextToPixels(text, 220, 80);
          const alphaXs: number[] = [];
          for (let y = 0; y < 80; y += 1) for (let x = 0; x < 220; x += 1) if (pixels[(y * 220 + x) * 4 + 3] > 0) alphaXs.push(x);
          const host = document.createElement('div'); host.innerHTML = '<style>' + cssModule.textLayerCss(text, '.probe') + '</style><div class="probe">MMMM</div>' + cssModule.textLayerSvg(text, 'probe-svg', 220, 80); document.body.append(host);
          const css = host.querySelector<HTMLElement>('.probe')!.getBoundingClientRect();
          const svgText = host.querySelector<SVGTextElement>('text')!.getBBox();
          host.remove();
          const rasterMin = Math.min(...alphaXs);
          const rasterMax = Math.max(...alphaXs);
          const measure = document.createElement('canvas').getContext('2d')!;
          measure.font = 'normal 400 32px Arial';
          const metrics = measure.measureText('MMMM');
          const drawX = align === 'left' ? 100 : align === 'center' ? 100 - metrics.width / 2 : 100 - metrics.width;
          // Canvas alpha extrema include glyph bearings. They must be judged
          // against those metrics, separately from the logical anchor shared
          // by CSS and SVG.
          const expectedMin = Math.max(0, Math.floor(drawX - metrics.actualBoundingBoxLeft));
          const expectedMax = Math.min(219, Math.ceil(drawX + metrics.actualBoundingBoxRight) - 1);
          const svgAnchor = align === 'left' ? svgText.x : align === 'center' ? svgText.x + svgText.width / 2 : svgText.x + svgText.width;
          return { align, cssAnchor: align === 'left' ? css.left : align === 'center' ? css.left + css.width / 2 : css.right, expectedMin, expectedMax, rasterMin, rasterMax, svgAnchor };
        });
      });
      for (const entry of result) {
        expect(entry.cssAnchor).toBeCloseTo(100, 0);
        expect(entry.svgAnchor).toBeCloseTo(100, 0);
        expect(Math.abs(entry.rasterMin - entry.expectedMin)).toBeLessThanOrEqual(1);
        expect(Math.abs(entry.rasterMax - entry.expectedMax)).toBeLessThanOrEqual(1);
      }
    } finally { await browser.close(); }
  });
});
