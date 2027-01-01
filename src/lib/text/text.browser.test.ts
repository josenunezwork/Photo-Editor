import { startModuleBrowser } from '@/test/moduleBrowser';
import { type Browser, type Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { TextContent } from '@/model/Layer';

describe('browser text raster layout parity', () => {
  let browser: Browser; let host: Awaited<ReturnType<typeof startModuleBrowser>>; let origin = '';
  beforeAll(async () => {
    host = await startModuleBrowser();
    ({ browser, url: origin } = host);
  }, 60_000);
  afterAll(async () => {
    await host?.close();
  }, 60_000);

  async function withPage<T>(run: (page: Page) => Promise<T>): Promise<T> {
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await page.goto(origin);
      return await run(page);
    } finally {
      await context.close();
    }
  }

  it('tells an invented font from an installed, generic or page-loaded one, where the browser check says all are there', async () => {
    await withPage(async (page) => {
      const result = await page.evaluate(async () => {
        const module = await (0, eval)('import("/src/lib/text/fontPresence.ts")') as typeof import('./fontPresence');
        const ready = (families: string) => module.pageFontIsReady(`16px ${families}`, families, 'Sale');
        const invented = '"Zzz Not A Font", sans-serif';
        const before = ready('"Page Font", sans-serif');
        const face = await new FontFace('Page Font', 'local("Arial"), local("Liberation Sans")').load();
        document.fonts.add(face);
        const loaded = ready('"Page Font", sans-serif');
        document.fonts.delete(face);
        return {
          check: document.fonts.check(`16px ${invented}`, 'Sale'), invented: ready(invented),
          installed: ready('Arial, sans-serif'), generic: ready('monospace'), standard: ready('Inter, system-ui, sans-serif'),
          before, loaded, removed: ready('"Page Font", sans-serif'),
        };
      });
      expect(result).toEqual({ check: true, invented: false, installed: true, generic: true, standard: true, before: false, loaded: true, removed: false });
    });
  });

  it('clips auto-fit raster alpha inside the bounded box with center/right anchors and tracking', async () => {
    await withPage(async (page) => {
      const result = await page.evaluate(async () => {
        const module = await (0, eval)('import("/src/lib/text/text.ts")') as typeof import('./text');
        const text = { content: 'A very long title\nwith tracking', fontFamily: 'Arial', fontSize: 32, color: '#ffffff', align: 'right' as const, bold: false, italic: false, letterSpacing: 2, lineHeight: 1, x: 12, y: 8, boxWidth: 50, boxHeight: 20, overflow: 'auto-fit' as const };
        const pixels = module.renderTextToPixels(text, 100, 60);
        const points: Array<[number, number]> = [];
        for (let y = 0; y < 60; y += 1) for (let x = 0; x < 100; x += 1) if (pixels[(y * 100 + x) * 4 + 3] > 0) points.push([x, y]);
        return { count: points.length, inside: points.every(([x, y]) => x >= 12 && x < 62 && y >= 8 && y < 28) };
      });
      expect(result.count).toBeGreaterThan(0); expect(result.inside).toBe(true);
    });
  });

  it('keeps point-text left, center, and right anchors aligned across raster, CSS, and SVG', async () => {
    await withPage(async (page) => {
      const result = await page.evaluate(async () => {
        const textModule = await (0, eval)('import("/src/lib/text/text.ts")') as typeof import('./text');
        const cssModule = await (0, eval)('import("/src/lib/text/textCss.ts")') as typeof import('./textCss');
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
    });
  });
  it('renders a run-free layer byte-identically to the pre-CS3a renderer', async () => {
    await withPage(async (page) => {
      const result = await page.evaluate(async () => {
        // The A/B that matters is old build versus new build. A same-build A/B —
        // a run-free layer against the same layer carrying a whole-string run —
        // is a tautology: `normalizeTextRuns` never sees it, `buildStyleSegments`
        // emits one segment, `resolveRunStyle` returns the layer default, and
        // both arms execute the identical lines of the identical function. It
        // stayed green while the auto-fit fit test was choosing a different font
        // size than the pre-CS3a build. So the old module is frozen in
        // `text.legacy.fixture.ts` and both renderers run here, on one page,
        // over one corpus, with the same fonts.
        const module = await (0, eval)('import("/src/lib/text/text.ts")') as typeof import('./text');
        const legacy = await (0, eval)('import("/src/lib/text/text.legacy.fixture.ts")') as typeof import('./text.legacy.fixture');
        const base = { fontFamily: 'Arial', fontSize: 28, color: '#ffffff', align: 'left' as const, bold: false, italic: false, letterSpacing: 0, lineHeight: 1.25, x: 14, y: 10 };
        const corpus: Array<{ name: string; text: TextContent }> = [
          { name: 'point text', text: { ...base, content: 'Point text' } },
          { name: 'point text centered', text: { ...base, content: 'Point text', align: 'center' } },
          { name: 'point text right', text: { ...base, content: 'Point text', align: 'right' } },
          { name: 'tracked point text', text: { ...base, content: 'Tracked point text', letterSpacing: 2.5 } },
          { name: 'negative tracking', text: { ...base, content: 'Tight tracking here', letterSpacing: -1.2 } },
          { name: 'bounded clip', text: { ...base, content: 'A bounded title that wraps', boxWidth: 120, boxHeight: 70, overflow: 'clip' } },
          { name: 'bounded auto-fit centered', text: { ...base, content: 'A bounded title that wraps', boxWidth: 120, boxHeight: 40, overflow: 'auto-fit', align: 'center' } },
          { name: 'bounded visible right', text: { ...base, content: 'A bounded title that wraps', boxWidth: 120, boxHeight: 70, overflow: 'visible', align: 'right' } },
          { name: 'multi paragraph tracked', text: { ...base, content: 'First paragraph\n\nThird paragraph', boxWidth: 150, boxHeight: 90, overflow: 'clip', letterSpacing: 1 } },
          { name: 'bold italic stretched', text: { ...base, content: 'Bold italic sample', bold: true, italic: true, fontWeight: 650, fontStretch: 87 } },
          // The four cases that falsified the guarantee: an unbreakable token,
          // arriving after other text, inside an auto-fit box. Every Studio
          // text layer is `overflow: 'auto-fit'` over brief-supplied copy, so
          // one URL or hashtag in a headline lands here.
          { name: 'unbreakable after text, auto-fit', text: { ...base, content: 'Hi supercalifragilisticexpialidocious', boxWidth: 100, boxHeight: 120, overflow: 'auto-fit' } },
          { name: 'url after text, auto-fit', text: { ...base, content: 'Read https://example.com/a/very/long/path/indeed now', boxWidth: 110, boxHeight: 140, overflow: 'auto-fit' } },
          { name: 'hashtag headline, auto-fit', text: { ...base, content: 'Launch #TheLongestHashtagWeCouldPossiblyShip today', boxWidth: 96, boxHeight: 120, overflow: 'auto-fit', align: 'center' } },
          { name: 'unbreakable after text, clip', text: { ...base, content: 'Hi supercalifragilisticexpialidocious', boxWidth: 100, boxHeight: 120, overflow: 'clip' } },
          // A word wider than its box is not exotic — it is the ordinary case
          // that made the two pre-CS3a wrappers disagree.
          { name: 'long word in narrow box, auto-fit', text: { ...base, content: 'A bounded title that wraps', boxWidth: 46, boxHeight: 120, overflow: 'auto-fit' } },
        ];
        return corpus.map(({ name, text }) => {
          const next = module.renderTextToPixels(text, 220, 160);
          const before = legacy.renderTextToPixels(text, 220, 160);
          let differing = 0; let ink = 0;
          for (let i = 0; i < before.length; i += 1) if (before[i] !== next[i]) differing += 1;
          for (let i = 3; i < before.length; i += 4) if (before[i]! > 0) ink += 1;
          return { name, differing, ink };
        });
      });
      expect(result.length).toBeGreaterThan(0);
      for (const entry of result) {
        expect({ name: entry.name, differing: entry.differing }).toEqual({ name: entry.name, differing: 0 });
        expect(entry.ink).toBeGreaterThan(0);
      }
    });
  });

  it('renders a run-free layer byte-identically to the same layer carrying a whole-string run', async () => {
    await withPage(async (page) => {
      const result = await page.evaluate(async () => {
        // Weaker than the old-vs-new comparison above and kept only for what it
        // does prove: that a restated whole-string run collapses back to the
        // layer default rather than becoming a second style.
        const module = await (0, eval)('import("/src/lib/text/text.ts")') as typeof import('./text');
        const base = { fontFamily: 'Arial', fontSize: 28, color: '#ffffff', align: 'left' as const, bold: false, italic: false, letterSpacing: 0, lineHeight: 1.25, x: 14, y: 10 };
        const corpus: TextContent[] = [
          { ...base, content: 'Point text' },
          { ...base, content: 'A bounded title that wraps', boxWidth: 120, boxHeight: 40, overflow: 'auto-fit' as const, align: 'center' as const },
          { ...base, content: 'Bold italic sample', bold: true, italic: true, fontWeight: 650, fontStretch: 87 },
        ];
        return corpus.map((text, index) => {
          const restated = { ...text, runs: [{ start: 0, end: text.content.length, style: { fontFamily: text.fontFamily, fontSize: text.fontSize, color: text.color, bold: text.bold, italic: text.italic, letterSpacing: text.letterSpacing, ...(text.fontWeight === undefined ? {} : { fontWeight: text.fontWeight }), ...(text.fontStretch === undefined ? {} : { fontStretch: text.fontStretch }) } }] };
          const plain = module.renderTextToPixels(text, 200, 120);
          const withRun = module.renderTextToPixels(restated, 200, 120);
          let differing = 0; let ink = 0;
          for (let i = 0; i < plain.length; i += 1) if (plain[i] !== withRun[i]) differing += 1;
          for (let i = 3; i < plain.length; i += 4) if (plain[i]! > 0) ink += 1;
          return { index, differing, ink };
        });
      });
      for (const entry of result) {
        expect({ index: entry.index, differing: entry.differing }).toEqual({ index: entry.index, differing: 0 });
        expect(entry.ink).toBeGreaterThan(0);
      }
    });
  });

  it('shares one alphabetic baseline across mixed-size runs on a line', async () => {
    await withPage(async (page) => {
      const result = await page.evaluate(async () => {
        const module = await (0, eval)('import("/src/lib/text/text.ts")') as typeof import('./text');
        const text = { content: 'HH nn', fontFamily: 'Arial', fontSize: 16, color: '#ffffff', align: 'left' as const, bold: false, italic: false, letterSpacing: 0, lineHeight: 1.25, x: 10, y: 10 };
        const width = 300; const height = 120;
        const inkBottom = (pixels: Uint8Array, fromX: number, toX: number) => {
          let bottom = -1;
          for (let y = 0; y < height; y += 1) for (let x = fromX; x < toX; x += 1) if (pixels[(y * width + x) * 4 + 3]! > 0) bottom = Math.max(bottom, y);
          return bottom;
        };
        const inkColumns = (pixels: Uint8Array) => { let min = width; let max = -1; for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (pixels[(y * width + x) * 4 + 3]! > 0) { min = Math.min(min, x); max = Math.max(max, x); } return { min, max }; };
        const mixed = module.renderTextToPixels({ ...text, runs: [{ start: 0, end: 2, style: { fontSize: 48, bold: true } }] }, width, height);
        const columns = inkColumns(mixed);
        // 'H' and 'n' both sit on the baseline with no descender, so the two
        // fragments' ink bottoms coincide when the baseline is shared.
        const boundary = Math.round((columns.min + columns.max) / 2);
        return { large: inkBottom(mixed, columns.min, boundary), small: inkBottom(mixed, boundary, columns.max + 1), columns, uniform: inkBottom(module.renderTextToPixels(text, width, height), 0, width) };
      });
      expect(result.columns.max).toBeGreaterThan(result.columns.min);
      expect(Math.abs(result.large - result.small)).toBeLessThanOrEqual(1);
      expect(result.large).toBeGreaterThan(result.uniform);
    });
  });

  it('keeps one vertical rhythm when only some lines of a layer are mixed', async () => {
    await withPage(async (page) => {
      const result = await page.evaluate(async () => {
        const module = await (0, eval)('import("/src/lib/text/text.ts")') as typeof import('./text');
        const width = 300; const height = 200;
        const text = { content: 'Hn\nHn', fontFamily: 'Arial', fontSize: 32, color: '#ffffff', align: 'left' as const, bold: false, italic: false, letterSpacing: 0, lineHeight: 1.25, x: 10, y: 10 };
        const lineTops = (pixels: Uint8Array) => {
          const rows: number[] = [];
          for (let y = 0; y < height; y += 1) { let hit = false; for (let x = 0; x < width; x += 1) if (pixels[(y * width + x) * 4 + 3]! > 0) { hit = true; break; } if (hit) rows.push(y); }
          const tops: number[] = [];
          for (const [index, row] of rows.entries()) if (index === 0 || row !== rows[index - 1]! + 1) tops.push(row);
          return tops;
        };
        // A run that changes nothing but the COLOUR of one character on line 1.
        // Routed per line, that alone dropped line 1 by fontSize / 8 relative to
        // line 2 and broke the layer's rhythm.
        const mixed = { ...text, runs: [{ start: 0, end: 1, style: { color: '#ff0044' } }] };
        return { plain: lineTops(module.renderTextToPixels(text, width, height)), mixed: lineTops(module.renderTextToPixels(mixed, width, height)) };
      });
      expect(result.plain.length).toBe(2);
      expect(result.mixed.length).toBe(2);
      // 32px at lineHeight 1.25 → a 40px advance, on both lines, in both cases.
      expect(result.plain[1]! - result.plain[0]!).toBe(40);
      expect(result.mixed[1]! - result.mixed[0]!).toBe(40);
    });
  });

  it('leaves the letters on their baseline in another font of the same size', async () => {
    await withPage(async (page) => {
      const result = await page.evaluate(async () => {
        const module = await (0, eval)('import("/src/lib/text/text.ts")') as typeof import('./text');
        const place = await (0, eval)('import("/src/lib/text/textLinePlace.ts")') as typeof import('./textLinePlace');
        const foot = (text: TextContent) => {
          const pixels = module.renderTextToPixels(text, 500, 240);
          for (let at = pixels.length - 1; at > 0; at -= 4) if (pixels[at]! > 127) return Math.floor(at / 4 / 500);
          return -1;
        };
        const georgia: TextContent = { content: 'HIH', fontFamily: 'Georgia', fontSize: 60, color: '#ffffff', align: 'left', bold: false, italic: false, letterSpacing: 0, lineHeight: 1.25, x: 60, y: 80 };
        return ['Arial', 'Helvetica Neue', 'Impact', 'Avenir Next', 'Courier New', 'Times New Roman'].map((fontFamily) => {
          const other = place.keepTextLinesInPlace(georgia, { ...georgia, fontFamily }), back = place.keepTextLinesInPlace(other, { ...other, fontFamily: 'Georgia' });
          return { fontFamily, before: foot({ ...georgia, fontFamily }) - foot(georgia), now: foot(other) - foot(georgia), back: back.y };
        });
      });
      for (const { back, fontFamily, now } of result) expect([fontFamily, Math.abs(now) <= 1, back]).toEqual([fontFamily, true, 80]);
    });
  });

  it('keeps a line in place when an edit recolors part of it, and paints saved mixed text as before', async () => {
    await withPage(async (page) => {
      const result = await page.evaluate(async () => {
        const module = await (0, eval)('import("/src/lib/text/text.ts")') as typeof import('./text');
        const place = await (0, eval)('import("/src/lib/text/textLinePlace.ts")') as typeof import('./textLinePlace');
        const width = 260; const height = 140;
        const inkTop = (text: TextContent) => {
          const pixels = module.renderTextToPixels(text, width, height);
          for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (pixels[(y * width + x) * 4 + 3]! > 127) return y;
          return -1;
        };
        return [24, 32, 48].map((fontSize) => {
          const plain: TextContent = { content: 'Hn Hn', fontFamily: 'Arial', fontSize, color: '#ffffff', align: 'left', bold: false, italic: false, letterSpacing: 0, lineHeight: 1.25, x: 10, y: 30 };
          const runs = [{ start: 0, end: 1, style: { color: '#ff0044' } }];
          // What a file saved before this edit rule holds: the same origin with runs beside it.
          const saved: TextContent = { ...plain, runs };
          const recolored = place.keepTextLinesInPlace(plain, { ...plain, runs });
          const cleared = place.keepTextLinesInPlace(recolored, { ...recolored, runs: undefined });
          const savedAgain = place.keepTextLinesInPlace(saved, { ...saved, runs: [{ start: 0, end: 2, style: { color: '#00ff44' } }] });
          const boxed: TextContent = { ...plain, boxWidth: 200, boxHeight: 80, overflow: 'clip' };
          return {
            fontSize, plain: inkTop(plain), saved: inkTop(saved), recolored: inkTop(recolored), cleared: inkTop(cleared),
            clearedY: cleared.y, savedAgainY: savedAgain.y, boxedY: place.keepTextLinesInPlace(boxed, { ...boxed, runs }).y,
          };
        });
      });
      for (const entry of result) {
        expect(entry.recolored).toBe(entry.plain);
        expect(entry.cleared).toBe(entry.plain);
        expect(entry.clearedY).toBe(30);
        // Stored text paints as it always has: an eighth of the type size lower, at its own origin.
        expect(entry.saved - entry.plain).toBe(entry.fontSize / 8);
        expect(entry.savedAgainY).toBe(30);
        // A box that clips goes along with its lines, which would otherwise drop inside it.
        expect(entry.boxedY).toBe(30 - entry.fontSize / 8);
      }
    });
  });

  it('records how far the legacy top placement sits from an ascent-derived alphabetic baseline', async () => {
    await withPage(async (page) => {
      const measured = await page.evaluate(() => {
        const width = 240; const height = 120;
        const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
        const ctx = canvas.getContext('2d')!;
        const inkTop = () => { const data = ctx.getImageData(0, 0, width, height).data; for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (data[(y * width + x) * 4 + 3]! > 0) return y; return -1; };
        return [16, 24, 32, 48, 64].map((size) => {
          ctx.font = 'normal 400 ' + size.toString() + 'px Arial';
          ctx.fillStyle = '#ffffff';
          // Box ascents are reported relative to the current textBaseline, so
          // this has to be read on the alphabetic baseline to mean anything.
          ctx.textBaseline = 'alphabetic';
          const ascent = ctx.measureText('Hxy').fontBoundingBoxAscent;
          ctx.clearRect(0, 0, width, height); ctx.textBaseline = 'top'; ctx.fillText('Hxy', 10, 12);
          const top = inkTop();
          ctx.clearRect(0, 0, width, height); ctx.textBaseline = 'alphabetic'; ctx.fillText('Hxy', 10, 12 + ascent);
          return { size, ascent, divergence: inkTop() - top };
        });
      });
      // CS3b converges the uniform and mixed paint paths. This is the number it
      // needs, and it is not zero: on Chromium/Arial the ascent-derived
      // alphabetic placement sits BELOW the legacy 'top' placement by very
      // nearly one eighth of an em —
      //   16px → 2   24px → 3   32px → 4   48px → 6   64px → 8
      // — so converging the two paths would move every existing single-style
      // layer down by fontSize/8. That is a migration, not a refactor, which is
      // why CS3a keeps the uniform short-circuit rather than assuming the two
      // agree. The spec guessed they probably would; measured, they do not.
      for (const entry of measured) {
        expect(entry.ascent).toBeGreaterThan(0);
        expect(entry.divergence).toBeGreaterThan(0);
        expect(Math.abs(entry.divergence - entry.size / 8)).toBeLessThanOrEqual(1);
      }
    });
  });

  // ---- DT6a: the parts only a real engine can settle ----
  //
  // Underline placement, small-caps synthesis and case-aware measurement are
  // approximations against real font metrics. The node suite deliberately does
  // not assert them — a stub measurer would agree with itself — so they are
  // measured here, on Chromium, against Arial.
  //
  // Every control below carries a plain colour run so it takes the SAME
  // fragment paint path as the decorated arm. Comparing a decorated layer with
  // a run-free one would fold in the CS3a top-vs-alphabetic divergence the test
  // above measures (fontSize/8) and read it as decoration geometry.

  it('places underline below the baseline and strikethrough above it, at the documented em fractions', async () => {
    await withPage(async (page) => {
      const result = await page.evaluate(async () => {
        const module = await (0, eval)('import("/src/lib/text/text.ts")') as typeof import('./text');
        const width = 220; const height = 120; const fontSize = 40;
        // 'nnnn' has no descender, so its ink stops at the baseline and any row
        // of ink below that can only be a rule.
        const base: TextContent = { content: 'nnnn', fontFamily: 'Arial', fontSize, color: '#ffffff', align: 'left', bold: false, italic: false, letterSpacing: 0, lineHeight: 1.25, x: 20, y: 10 };
        const profile = (text: TextContent) => {
          const pixels = module.renderTextToPixels(text, width, height);
          const rows: number[] = [];
          let top = -1; let bottom = -1;
          for (let y = 0; y < height; y += 1) {
            let count = 0;
            for (let x = 0; x < width; x += 1) if (pixels[(y * width + x) * 4 + 3]! > 0) count += 1;
            rows.push(count);
            if (count > 0) { if (top < 0) top = y; bottom = y; }
          }
          return { bottom, rows, top, widest: Math.max(...rows) };
        };
        const canvas = document.createElement('canvas').getContext('2d')!;
        const layout = module.resolveTextEditingLayout(base, canvas, (style) => { canvas.font = module.fragmentFontShorthand(style); });
        return {
          baseline: base.y + layout.editingLines[0]!.baseline,
          control: profile({ ...base, runs: [{ start: 0, end: 2, style: { color: '#fefefe' } }] }),
          fontSize,
          struck: profile({ ...base, strikethrough: true }),
          underlined: profile({ ...base, underline: true }),
        };
      });

      const em = result.fontSize;
      // Underline: ink appears below everything the undecorated arm painted,
      // and it appears in the band the named constants predict — 0.12em below
      // the baseline, 0.06em thick.
      expect(result.underlined.bottom).toBeGreaterThan(result.control.bottom);
      const ruleRows = result.underlined.rows
        .map((count, y) => ({ count, y }))
        .filter((row) => row.y > result.control.bottom && row.count > 0);
      expect(ruleRows.length).toBeGreaterThan(0);
      // A rule spans the fragment, not a stray antialiased pixel or two.
      expect(Math.max(...ruleRows.map((row) => row.count))).toBeGreaterThan(result.control.widest * 0.9);
      expect(Math.min(...ruleRows.map((row) => row.y))).toBeGreaterThanOrEqual(Math.floor(result.baseline + em * 0.12) - 1);
      expect(Math.max(...ruleRows.map((row) => row.y))).toBeLessThanOrEqual(Math.ceil(result.baseline + em * 0.18) + 1);

      // Strikethrough adds no ink below the baseline; it thickens a row that is
      // already inside the glyphs, roughly 0.28em above the baseline.
      expect(result.struck.bottom).toBeLessThanOrEqual(result.control.bottom);
      expect(result.struck.widest).toBeGreaterThan(result.control.widest);
      const struckRow = result.struck.rows.indexOf(result.struck.widest);
      expect(struckRow).toBeGreaterThan(result.control.top);
      expect(struckRow).toBeLessThan(result.control.bottom);
      expect(Math.abs(struckRow - (result.baseline - em * 0.28))).toBeLessThanOrEqual(2);
    });
  });

  it('measures and wraps all-caps text against the capitals it actually paints', async () => {
    await withPage(async (page) => {
      const result = await page.evaluate(async () => {
        const module = await (0, eval)('import("/src/lib/text/text.ts")') as typeof import('./text');
        const measure = document.createElement('canvas').getContext('2d')!;
        measure.font = 'normal 400 32px Arial';
        const lower = measure.measureText('warm winter').width;
        const upper = measure.measureText('WARM WINTER').width;
        // A box between the two: it holds the phrase as typed and cannot hold
        // it in capitals, so the break is decided by which string the measurer
        // was handed.
        const boxWidth = Math.ceil((lower + upper) / 2);
        const base: TextContent = { content: 'warm winter', fontFamily: 'Arial', fontSize: 32, color: '#ffffff', align: 'left', bold: false, italic: false, letterSpacing: 0, lineHeight: 1.25, x: 4, y: 4, boxWidth, boxHeight: 200, overflow: 'clip' };
        // A layout with no applier measures against the canvas default font
        // (10px sans-serif) and would fit anything; the applier is what makes
        // this a measurement of Arial at 32px.
        const linesOf = (text: TextContent) => {
          const canvas = document.createElement('canvas').getContext('2d')!;
          return module.resolveTextEditingLayout(text, canvas, (style) => { canvas.font = module.fragmentFontShorthand(style); }).lines;
        };
        return { boxWidth, capped: linesOf({ ...base, caps: 'all' }), lower, plain: linesOf(base), upper };
      });

      expect(result.upper).toBeGreaterThan(result.lower);
      expect(result.plain).toEqual(['warm winter']);
      // Measuring the source string would have produced one line here too.
      // `lines` is the source-mode break, which keeps the separator on the line
      // it ended; `paintEnd` is what trims it before painting.
      expect(result.capped).toEqual(['warm ', 'winter']);
    });
  });

  it('keeps a small-caps fragment on its own font instead of inheriting the previous one', async () => {
    await withPage(async (page) => {
      const result = await page.evaluate(async () => {
        const module = await (0, eval)('import("/src/lib/text/text.ts")') as typeof import('./text');
        const probe = document.createElement('canvas').getContext('2d')!;
        probe.font = 'normal 400 48px Arial';
        probe.font = module.fragmentFontShorthand({
          baselineShift: 0, bold: false, caps: 'small', color: '#fff', fontFamily: 'Arial',
          fontSize: 12, fontStretch: 100, fontWeight: 400, italic: false, letterSpacing: 0,
          strikethrough: false, underline: false,
        });
        const width = 360; const height = 140;
        // A 48px fragment followed by a 12px small-caps one. If the small-caps
        // shorthand were rejected, canvas would silently keep the 48px font and
        // paint the tail four times too big while every layout number stayed
        // plausible — which is precisely what the readback fallback exists to
        // stop, in whichever of the two branches this engine takes.
        const text: TextContent = {
          content: 'HH tail', fontFamily: 'Arial', fontSize: 48, color: '#ffffff', align: 'left',
          bold: false, italic: false, letterSpacing: 0, lineHeight: 1.25, x: 8, y: 8,
          runs: [{ start: 3, end: 7, style: { caps: 'small', fontSize: 12 } }],
        };
        const canvas = document.createElement('canvas').getContext('2d')!;
        const layout = module.resolveTextEditingLayout(text, canvas, (style) => { canvas.font = module.fragmentFontShorthand(style); });
        const line = layout.editingLines[0]!;
        const tail = line.fragments.find((fragment) => fragment.start === 3)!;
        const pixels = module.renderTextToPixels(text, width, height);
        const left = Math.ceil(line.left + tail.x) + 1;
        let top = -1; let bottom = -1;
        for (let y = 0; y < height; y += 1) {
          for (let x = left; x < width; x += 1) {
            if (pixels[(y * width + x) * 4 + 3]! > 0) { if (top < 0) top = y; bottom = y; break; }
          }
        }
        return { bottom, small: probe.font.includes('small-caps'), tailWidth: tail.width, top };
      });

      // Recorded rather than asserted either way: this is which branch a real
      // engine takes, and the fallback has to be correct in both.
      expect(typeof result.small).toBe('boolean');
      // Ink for the 12px tail cannot be anywhere near 48px tall. A stale font
      // would put the whole 48px cap height in this column range.
      expect(result.top).toBeGreaterThanOrEqual(0);
      expect(result.bottom - result.top).toBeLessThan(20);
      expect(result.tailWidth).toBeGreaterThan(0);
      expect(result.tailWidth).toBeLessThan(60);
    });
  });
});
