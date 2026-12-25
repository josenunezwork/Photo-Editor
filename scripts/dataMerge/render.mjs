/** Native Latin shaping with exact-face evidence; canvas supplies alpha only. See docs/BATCH_TOOLS.md. */
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import os from 'node:os';
import { requireThat, requireContent, DataHold, sha } from './core.mjs';
import { inspectFont } from './font.mjs';

export const RENDERER = 'native-latin-linear-v2';
const FLAGS = ['--disable-background-networking', '--disable-component-update', '--disable-default-apps'];
export async function createRenderer(fontBytes) {
  const font = inspectFont(fontBytes), family = `Merge${sha(fontBytes)}`;
  const browser = await chromium.launch({ args: FLAGS });
  const checked = async operation => {
    requireThat(browser.isConnected(), 'Renderer browser disconnected');
    let timer, disconnected;
    const stopped = new Promise((_, reject) => {
      disconnected = () => reject(new Error('Renderer browser disconnected'));
      browser.once('disconnected', disconnected);
      timer = setTimeout(() => reject(new Error('Renderer operation exceeded 15 seconds')), 15_000);
    });
    try { return await Promise.race([operation(), stopped]); }
    finally { clearTimeout(timer); browser.off('disconnected', disconnected); }
  };
  const close = async () => {
    if (!browser.isConnected()) return;
    let timer, disconnected;
    const stopped = new Promise((resolve, reject) => { disconnected = resolve; browser.once('disconnected', disconnected); timer = setTimeout(() => reject(new Error('Renderer close exceeded 5 seconds')), 5000); });
    try { await Promise.race([browser.close(), stopped]); }
    finally { clearTimeout(timer); browser.off('disconnected', disconnected); }
  };
  try {
    const context = await browser.newContext({ offline: true, serviceWorkers: 'block' });
    await context.route('**/*', route => route.abort());
    const page = await context.newPage();
    await page.evaluate(async ({ base64, family }) => {
      const data = Uint8Array.from(atob(base64), ch => ch.charCodeAt(0));
      const face = new FontFace(family, data.buffer, { style: 'normal', weight: '400', stretch: 'normal' });
      await face.load(); document.fonts.add(face); await document.fonts.ready;
      if (face.status !== 'loaded') throw new Error('Exact font is not ready');
      document.documentElement.lang = 'en'; globalThis.mergeVisible = new Map();
      const probe = document.createElement('span'); probe.id = 'font-proof'; document.body.append(probe);
      Object.assign(probe.style, { fontFamily: family, fontWeight: '400', fontStyle: 'normal', fontStretch: 'normal', fontKerning: 'normal', fontVariantLigatures: 'normal', whiteSpace: 'pre', direction: 'ltr' });
    }, { base64: fontBytes.toString('base64'), family });
    const cdp = await context.newCDPSession(page); await cdp.send('DOM.enable'); await cdp.send('CSS.enable');
    const { root } = await cdp.send('DOM.getDocument');
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#font-proof' });
    const fontEvidence = async (text, size) => {
      await page.evaluate(({ text, size }) => { const node = document.getElementById('font-proof'); node.textContent = text; node.style.fontSize = `${size}px`; node.getBoundingClientRect(); }, { text, size });
      const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
      requireContent(fonts.length === 1 && fonts[0].isCustomFont && fonts[0].glyphCount > 0, 'Exact pinned face not used; font fallback or substitution');
      return fonts.map(({ familyName, postScriptName, isCustomFont, glyphCount }) => ({ familyName, postScriptName, isCustomFont, glyphCount }));
    };
    const characterEvidence = new Map();
    const field = (text, slot) => checked(async () => {
      font.coverage(text);
      const characters = [];
      for (const ch of new Set(text)) {
        if (ch === ' ') continue;
        const key = `${slot.fontSize}:${ch}`;
        if (!characterEvidence.has(key)) characterEvidence.set(key, await fontEvidence(ch, slot.fontSize));
        characters.push({ text: ch, fonts: characterEvidence.get(key) });
      }
      const fonts = await fontEvidence(text, slot.fontSize);
      const value = await page.evaluate(({ text, slot, family }) => {
        // Expected content failures are returned as data; JS, CDP and browser errors must abort the run.
        const canvas = document.createElement('canvas'); canvas.lang = 'en'; let ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('Text raster unavailable');
        const setup = () => { ctx.font = `${slot.fontSize}px ${family}`; ctx.fontKerning = 'normal'; ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left'; ctx.direction = 'ltr'; ctx.fillStyle = '#000000'; };
        setup();
        const m = ctx.measureText(text);
        const values = [m.width, m.actualBoundingBoxLeft, m.actualBoundingBoxRight, m.actualBoundingBoxAscent, m.actualBoundingBoxDescent, m.fontBoundingBoxAscent, m.fontBoundingBoxDescent];
        if (!values.every(Number.isFinite) || m.width <= 0) return { hold: 'Unsupported string metrics' };
        const minX = Math.floor(Math.min(0, -m.actualBoundingBoxLeft)) - 2, maxX = Math.ceil(Math.max(m.width, m.actualBoundingBoxRight)) + 2;
        const top = Math.ceil(Math.max(m.fontBoundingBoxAscent, m.actualBoundingBoxAscent)) + 2, bottom = Math.ceil(Math.max(m.fontBoundingBoxDescent, m.actualBoundingBoxDescent)) + 2;
        const margin = 8, width = maxX - minX + margin * 2, height = top + bottom + margin * 2;
        if (width > 8192 || height > 512 || width * height > 2_000_000) return { hold: 'Text scratch limit exceeded' };
        if (maxX - minX > slot.width - slot.padding * 2 || top + bottom > slot.height - slot.padding * 2) return { hold: 'overflow: full advance/ink/line bounds exceed slot' };
        // Probe actual raster ink, since glyf headers and nonzero metrics do not prove visible contours.
        const visible = [];
        for (const ch of new Set(text)) {
          if (ch === ' ') continue;
          const cacheKey = `${slot.fontSize}:${ch}`;
          if (globalThis.mergeVisible.has(cacheKey)) { visible.push(globalThis.mergeVisible.get(cacheKey)); continue; }
          canvas.width = 1024; canvas.height = 512; ctx = canvas.getContext('2d', { willReadFrequently: true }); setup();
          const cm = ctx.measureText(ch), pen = 16 + Math.ceil(Math.max(0, cm.actualBoundingBoxLeft)), baseline = 16 + Math.ceil(Math.max(cm.fontBoundingBoxAscent, cm.actualBoundingBoxAscent));
          ctx.fillText(ch, pen, baseline);
          const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data; let pixels = 0, edge = false;
          for (let p = 3; p < data.length; p += 4) if (data[p]) { const i = (p - 3) / 4, x = i % canvas.width, y = Math.floor(i / canvas.width); if (x < 2 || y < 2 || x >= canvas.width - 2 || y >= canvas.height - 2) edge = true; if (data[p] >= 128) pixels++; }
          if (!pixels || edge) return { hold: 'Glyph has no visible ink or exceeds probe bounds' };
          const entry = { text: ch, solidPixels: pixels }; globalThis.mergeVisible.set(cacheKey, entry); visible.push(entry);
        }
        canvas.width = width; canvas.height = height; ctx = canvas.getContext('2d', { willReadFrequently: true }); setup();
        ctx.fillText(text, margin - minX, margin + top);
        const data = ctx.getImageData(0, 0, width, height).data;
        let x0 = width, y0 = height, x1 = -1, y1 = -1;
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (data[(y * width + x) * 4 + 3]) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
        if (x1 < 0 || x0 <= 1 || y0 <= 1 || x1 >= width - 2 || y1 >= height - 2) return { hold: 'Empty or clipped glyph ink' };
        const x = slot.x + slot.padding - margin, y = slot.y + slot.padding - margin;
        if (x + x0 < slot.x + slot.padding || y + y0 < slot.y + slot.padding || x + x1 >= slot.x + slot.width - slot.padding || y + y1 >= slot.y + slot.height - slot.padding) return { hold: 'Ink outside padded slot' };
        return { png: canvas.toDataURL('image/png').split(',')[1], x, y, width, height, text, advance: m.width, origin: { x: x + margin - minX, y: y + margin + top }, line: { ascent: top, descent: bottom }, visible, ink: { x: x + x0, y: y + y0, width: x1 - x0 + 1, height: y1 - y0 + 1 } };
      }, { text, slot, family });
      if (value.hold) throw new DataHold(value.hold);
      const mask = PNG.sync.read(Buffer.from(value.png, 'base64'), { checkCRC: true });
      requireThat(mask.width === value.width && mask.height === value.height && value.text === text, 'Raster binding mismatch');
      const { png: _png, ...proof } = value;
      return { mask, proof: { ...proof, maskSha256: sha(mask.data), fonts, characters } };
    });
    const probeText = [...'A0$.Égj€'].find(ch => { try { font.coverage(ch); return true; } catch (error) { if (error instanceof DataHold) return false; throw error; } });
    requireThat(probeText, 'Font has no supported behavior probe glyph');
    const behavior = await field(probeText, { x: 0, y: 0, width: 2000, height: 200, padding: 8, fontSize: 48 });
    const identity = { renderer: RENDERER, browser: browser.version(), platform: process.platform, arch: process.arch, osRelease: os.release(), flags: FLAGS, behaviorSha256: sha(Buffer.from(JSON.stringify(behavior.proof))) };
    return { version: browser.version(), identity, field, close };
  } catch (error) { await close().catch(() => {}); throw error; }
}
// GIMP_ALGORITHMS.md canonical sRGB transfer functions; alpha remains linear coverage.
export const toLinear = c => c > 0.04045 ? ((c + 0.055) / 1.055) ** 2.4 : c / 12.92;
export const toSrgb = c => c > 0.003130804954 ? 1.055 * c ** (1 / 2.4) - 0.055 : 12.92 * c;
export function slotContrast(background, width, slot) {
  const p0 = (slot.y * width + slot.x) * 4, backing = [...background.subarray(p0, p0 + 3)];
  for (let y = slot.y; y < slot.y + slot.height; y++) for (let x = slot.x; x < slot.x + slot.width; x++) {
    const p = (y * width + x) * 4;
    requireContent(background[p] === backing[0] && background[p + 1] === backing[1] && background[p + 2] === backing[2] && background[p + 3] === 255, 'Variable slot background must be uniform and opaque');
  }
  const rgb = [1,3,5].map(i => parseInt(slot.color.slice(i, i + 2), 16));
  const luminance = color => color.reduce((sum, c, i) => sum + toLinear(c / 255) * [0.2126, 0.7152, 0.0722][i], 0);
  const fg = luminance(rgb), bg = luminance(backing), ratio = (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
  requireContent(ratio >= 4.5, 'Variable slot contrast must be at least 4.5:1');
  return { background: backing, ratio, minimum: 4.5, policy: 'uniform-slot-v1' };
}
export function composeField(output, width, height, slot, mask, proof) {
  const contrast = slotContrast(output, width, slot);
  const rgb = [1,3,5].map(i => toLinear(parseInt(slot.color.slice(i, i + 2), 16) / 255));
  let count = 0;
  for (let y = 0; y < mask.height; y++) for (let x = 0; x < mask.width; x++) {
    const alpha = mask.data[(y * mask.width + x) * 4 + 3]; if (!alpha) continue;
    const dx = proof.x + x, dy = proof.y + y;
    requireThat(dx >= slot.x + slot.padding && dx < slot.x + slot.width - slot.padding && dy >= slot.y + slot.padding && dy < slot.y + slot.height - slot.padding && dx >= 0 && dx < width && dy >= 0 && dy < height, `${slot.field}: ink outside padded slot`);
    const p = (dy * width + dx) * 4;
    for (let c = 0; c < 3; c++) output[p + c] = Math.round(255 * toSrgb(rgb[c] * alpha / 255 + toLinear(output[p + c] / 255) * (1 - alpha / 255)));
    count++;
  }
  requireThat(count > 0, `${slot.field}: no ink`);
  return contrast;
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
