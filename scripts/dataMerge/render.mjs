/** Exact local font rasterization; one codepoint per draw prevents implicit ligature substitution. */
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import { requireThat, sha } from './core.mjs';

export async function createRenderer(fontBytes) {
  const browser = await chromium.launch({ args: ['--disable-background-networking', '--disable-component-update', '--disable-default-apps'] });
  try {
    const context = await browser.newContext({ offline: true, serviceWorkers: 'block' });
    await context.route('**/*', route => route.abort());
    const page = await context.newPage();
    const family = `Merge${sha(fontBytes)}`;
    await page.evaluate(async ({ base64, family }) => {
      const data = Uint8Array.from(atob(base64), ch => ch.charCodeAt(0));
      const face = new FontFace(family, data.buffer, { style: 'normal', weight: '400', stretch: 'normal' });
      await face.load(); document.fonts.add(face); await document.fonts.ready;
      if (face.status !== 'loaded' || !document.fonts.check(`16px ${family}`, 'Ag$')) throw new Error('Exact font is not ready');
    }, { base64: fontBytes.toString('base64'), family });
    return {
      version: browser.version(),
      async field(text, slot) {
        const value = await page.evaluate(({ text, slot, family }) => {
          const fail = message => { throw new Error(message); };
          const canvas = document.createElement('canvas'); let ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) fail('Text raster unavailable');
          const setup = () => { ctx.font = `${slot.fontSize}px ${family}`; ctx.fontKerning = 'none'; ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left'; ctx.direction = 'ltr'; ctx.fillStyle = '#000000'; };
          setup();
          let advance = 0, left = 0, right = 0, ascent = 0, descent = 0, inkAscent = 0, inkDescent = 0;
          const glyphs = [];
          for (const ch of text) {
            const m = ctx.measureText(ch);
            const values = [m.width, m.actualBoundingBoxLeft, m.actualBoundingBoxRight, m.actualBoundingBoxAscent, m.actualBoundingBoxDescent, m.fontBoundingBoxAscent, m.fontBoundingBoxDescent];
            if (!values.every(Number.isFinite) || m.width <= 0) fail('Unsupported glyph metrics');
            if (ch !== ' ' && (m.actualBoundingBoxLeft + m.actualBoundingBoxRight <= 0 || m.actualBoundingBoxAscent + m.actualBoundingBoxDescent <= 0)) fail('Glyph has no visible ink');
            left = Math.min(left, advance - m.actualBoundingBoxLeft); right = Math.max(right, advance + m.actualBoundingBoxRight);
            ascent = Math.max(ascent, m.fontBoundingBoxAscent); descent = Math.max(descent, m.fontBoundingBoxDescent);
            inkAscent = Math.max(inkAscent, m.actualBoundingBoxAscent); inkDescent = Math.max(inkDescent, m.actualBoundingBoxDescent);
            glyphs.push({ ch, x: advance }); advance += m.width;
          }
          // Raster antialiasing can extend beyond outline metrics; reserve it before fitting.
          const minX = Math.floor(left) - 2, maxX = Math.ceil(Math.max(advance, right)) + 2;
          const top = Math.ceil(Math.max(ascent, inkAscent)) + 2, bottom = Math.ceil(Math.max(descent, inkDescent)) + 2;
          const margin = 8, width = maxX - minX + margin * 2, height = top + bottom + margin * 2;
          if (width > 8192 || height > 512 || width * height > 2_000_000) fail('Text scratch limit exceeded');
          if (maxX - minX > slot.width - slot.padding * 2 || top + bottom > slot.height - slot.padding * 2) fail('overflow: full advance/ink/line bounds exceed slot');
          canvas.width = width; canvas.height = height; ctx = canvas.getContext('2d', { willReadFrequently: true }); setup();
          for (const g of glyphs) ctx.fillText(g.ch, margin - minX + g.x, margin + top);
          const data = ctx.getImageData(0, 0, width, height).data;
          let x0 = width, y0 = height, x1 = -1, y1 = -1;
          for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (data[(y * width + x) * 4 + 3]) {
            x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
          }
          if (x1 < 0 || x0 <= 1 || y0 <= 1 || x1 >= width - 2 || y1 >= height - 2) fail('Empty or clipped glyph ink');
          if (x0 < margin || y0 < margin || x1 >= width - margin || y1 >= height - margin) fail('Ink exceeds measured bounds');
          const x = slot.x + slot.padding - margin, y = slot.y + slot.padding - margin;
          return { png: canvas.toDataURL('image/png').split(',')[1], x, y, width, height, text, advance, line: { ascent: top, descent: bottom }, ink: { x: x + x0, y: y + y0, width: x1 - x0 + 1, height: y1 - y0 + 1 } };
        }, { text, slot, family });
        const mask = PNG.sync.read(Buffer.from(value.png, 'base64'), { checkCRC: true });
        requireThat(mask.width === value.width && mask.height === value.height && value.text === text, 'Raster binding mismatch');
        const { png: _png, ...proof } = value;
        return { mask, proof };
      },
      close: () => browser.close(),
    };
  } catch (error) { await browser.close(); throw error; }
}
export function composeField(output, width, height, slot, mask, proof) {
  const rgb = [1,3,5].map(i => parseInt(slot.color.slice(i, i + 2), 16));
  let count = 0;
  for (let y = 0; y < mask.height; y++) for (let x = 0; x < mask.width; x++) {
    const alpha = mask.data[(y * mask.width + x) * 4 + 3]; if (!alpha) continue;
    const dx = proof.x + x, dy = proof.y + y;
    requireThat(dx >= slot.x + slot.padding && dx < slot.x + slot.width - slot.padding && dy >= slot.y + slot.padding && dy < slot.y + slot.height - slot.padding && dx >= 0 && dx < width && dy >= 0 && dy < height, `${slot.field}: ink outside padded slot`);
    const p = (dy * width + dx) * 4;
    for (let c = 0; c < 3; c++) output[p + c] = Math.round((rgb[c] * alpha + output[p + c] * (255 - alpha)) / 255);
    count++;
  }
  requireThat(count > 0, `${slot.field}: no ink`);
}
export function verifyPixels(decoded, expected, background, template) {
  requireThat(decoded.width === template.width && decoded.height === template.height && decoded.data.equals(expected), 'Emitted output differs from intended text raster');
  const { width, height, slots } = template;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (slots.some(s => x >= s.x && x < s.x + s.width && y >= s.y && y < s.y + s.height)) continue;
    const p = (y * width + x) * 4;
    for (let c = 0; c < 4; c++) requireThat(decoded.data[p + c] === background[p + c], 'Protected background changed');
  }
}
