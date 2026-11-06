import { chromium } from 'playwright';
import { sha256 } from '../../graphicsPack/contract';
import { CAPS, PAGE, PHOTO, SheetHold, requireThat, type SheetContext, type SheetPromotion, type SheetResult } from './contract';
import { copy } from './copy';

interface FontTools {
  inspectFont(bytes: Buffer): { coverage(text: string): number[] };
}
interface TextRenderer {
  field(text: string, slot: { x: number; y: number; width: number; height: number; padding: number; fontSize: number }): Promise<unknown>;
  close(): Promise<void>;
}
interface RenderTools { createRenderer(bytes: Buffer): Promise<TextRenderer> }
interface CoreTools { DataHold: new (message: string) => Error }
interface FieldProof { id: string; rowId: string | null; text: string; lines: string[]; size: number; width: number; height: number }

const STYLE = `
@page { size: 8.5in 11in; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; color: #172b31; background: white; }
body { font-weight: 400; font-style: normal; font-synthesis: none; font-kerning: normal; font-variant-ligatures: normal; }
.page { position: relative; width: 816px; height: 1056px; break-after: page; overflow: visible; }
.page:last-child { break-after: auto; }
.rule { position: absolute; left: 44px; top: 38px; width: 46px; height: 5px; }
.brand { position: absolute; left: 44px; top: 53px; width: 728px; height: 39px; font-size: 28px; line-height: 37px; }
.heading { position: absolute; left: 44px; top: 99px; width: 540px; height: 23px; font-size: 13px; line-height: 21px; color: #526469; }
.range { position: absolute; left: 594px; top: 99px; width: 178px; height: 23px; text-align: right; font-size: 12px; line-height: 21px; color: #526469; }
.grid { position: absolute; left: 44px; top: 140px; width: 728px; display: grid; grid-template-columns: 350px 350px; grid-auto-rows: 264px; column-gap: 28px; row-gap: 14px; }
.card { position: relative; border-top: 1px solid #ccd5d7; }
.photo { position: absolute; left: 0; top: 9px; width: 350px; height: 136px; }
.photo img { display: block; width: 350px; height: 136px; }
.product { position: absolute; left: 0; top: 153px; width: 350px; height: 43px; font-size: 16px; line-height: 20px; }
.sku { position: absolute; left: 0; top: 198px; width: 350px; height: 20px; font-size: 12px; line-height: 18px; color: #526469; }
.label { position: absolute; left: 0; top: 221px; width: 350px; height: 17px; font-size: 11px; line-height: 15px; color: #526469; }
.price { position: absolute; left: 0; top: 238px; width: 350px; height: 26px; font-size: 22px; line-height: 26px; }
.footer-rule { position: absolute; top: 995px; left: 44px; width: 728px; height: 1px; background: #ccd5d7; }
.footer { position: absolute; top: 1005px; left: 44px; width: 728px; height: 22px; text-align: right; font-size: 12px; line-height: 20px; color: #526469; }
.field { white-space: pre; padding: 0 3px; }
.line { display: block; }
`;

export async function openSheetBrowser(context: SheetContext) {
  // Dynamic imports preserve the checked upstream API without adding declarations to its pinned files.
  const fontPath = '../../dataMerge/font.mjs', renderPath = '../../dataMerge/render.mjs', corePath = '../../dataMerge/core.mjs';
  const fontTools = await import(fontPath) as FontTools;
  const renderTools = await import(renderPath) as RenderTools;
  const { DataHold } = await import(corePath) as CoreTools;
  const font = fontTools.inspectFont(context.font), family = `Sheet${sha256(context.font)}`;
  for (const text of [context.brand.name, context.brand.priceLabel, copy.title, copy.page(200, 200), copy.range(1, 200, 200)]) {
    try { font.coverage(text); } catch (error) {
      if (error instanceof DataHold) throw new Error('sheet-brand-or-label-font-unsupported');
      throw error;
    }
  }
  const validator = await renderTools.createRenderer(context.font);
  let browser;
  try { browser = await chromium.launch({ timeout: CAPS.operationMs,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-default-apps'] }); }
  catch (error) { await validator.close(); throw error; }
  const start = Date.now();
  const checked = async <T>(operation: () => Promise<T>): Promise<T> => {
    requireThat(browser.isConnected(), 'sheet-browser-disconnected');
    const remaining = CAPS.totalMs - (Date.now() - start);
    requireThat(remaining > 0, 'sheet-total-time-budget');
    let timer: ReturnType<typeof setTimeout> | undefined;
    let disconnected: () => void = () => {};
    const stopped = new Promise<never>((_, reject) => {
      disconnected = () => reject(new Error('sheet-browser-disconnected'));
      browser.once('disconnected', disconnected);
      timer = setTimeout(() => reject(new Error('sheet-operation-time-budget')), Math.min(CAPS.operationMs, remaining));
    });
    try { return await Promise.race([operation(), stopped]); }
    finally { clearTimeout(timer); browser.off('disconnected', disconnected); }
  };
  const close = async (): Promise<void> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([Promise.all([validator.close(), browser.close()]), new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('sheet-close-time-budget')), 5000);
      })]);
    } finally { clearTimeout(timer); }
  };
  try {
    const session = await checked(() => browser.newContext({ offline: true, serviceWorkers: 'block', viewport: PAGE }));
    await session.route('**/*', route => route.abort());
    const page = await session.newPage();
    page.setDefaultTimeout(CAPS.operationMs);
    await checked(() => page.emulateMedia({ media: 'print' }));
    await checked(() => page.setContent('<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Product Collection</title></head><body></body></html>'));
    await page.addStyleTag({ content: STYLE });
    await checked(() => page.evaluate(async ({ family, base64 }) => {
      const bytes = Uint8Array.from(atob(base64), ch => ch.charCodeAt(0));
      const face = new FontFace(family, bytes.buffer, { style: 'normal', weight: '400', stretch: 'normal' });
      await face.load(); document.fonts.add(face); await document.fonts.ready;
      if (face.status !== 'loaded') throw new Error('sheet-font-not-loaded');
      document.body.style.fontFamily = family;
    }, { family, base64: context.font.toString('base64') }));
    const cdp = await checked(() => session.newCDPSession(page));
    await checked(() => cdp.send('DOM.enable')); await checked(() => cdp.send('CSS.enable'));
    const proofs = new Map<string, FieldProof[]>();
    const verifiedLines = new Set<string>();
    const verifyField = async (field: FieldProof): Promise<void> => {
      for (const line of field.lines) {
        font.coverage(line);
        const key = JSON.stringify([line, field.size, field.width]);
        if (!verifiedLines.has(key)) {
          await checked(() => validator.field(line, { x: 0, y: 0, width: field.width, height: 120, padding: 3, fontSize: field.size }));
          verifiedLines.add(key);
        }
      }
      const { root } = await checked(() => cdp.send('DOM.getDocument'));
      const { nodeId } = await checked(() => cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: `#${field.id}` }));
      const { fonts } = await checked(() => cdp.send('CSS.getPlatformFontsForNode', { nodeId }));
      requireThat(fonts.length === 1 && fonts[0]!.isCustomFont && fonts[0]!.glyphCount > 0, 'sheet-pdf-font-fallback');
    };
    return {
      checked, close,
      begin: async (rows: readonly SheetPromotion[], pages: SheetResult['pages']): Promise<void> => {
        const duplicates = new Set(rows.filter((p, i) => rows.some((other, j) => j !== i && p.sku === other.sku)).map(p => p.sku));
        const data = rows.map(p => ({ ...p, skuText: duplicates.has(p.sku) ? `${copy.sku(p.sku)} / ${copy.offer(p.id)}` : copy.sku(p.sku) }));
        const result = await checked(() => page.evaluate(({ data, pages, brand, copyText }) => {
          const fields: FieldProof[] = [], held: string[] = [];
          let serial = 0;
          function field(parent: HTMLElement, className: string, text: string, rowId: string | null, sizes: number[], wrap = false) {
            const node = document.createElement('div'); node.className = `field ${className}`; node.id = `fact-${serial++}`;
            parent.append(node);
            const width = node.getBoundingClientRect().width, height = node.getBoundingClientRect().height;
            const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
            if (!ctx) throw new Error('sheet-text-measurement-unavailable');
            let chosen: { size: number; lines: string[] } | undefined;
            for (const size of sizes) {
              node.style.fontSize = `${size}px`;
              const style = getComputedStyle(node); ctx.font = `${size}px ${style.fontFamily}`;
              ctx.fontKerning = 'normal'; ctx.direction = 'ltr';
              const lineHeight = parseFloat(style.lineHeight), lines: string[] = [];
              if (!wrap) lines.push(text);
              else {
                // Keep every literal space with its source word; no ellipsis or character slicing.
                const words = text.match(/\S+\s*|\s+/gu) ?? [];
                let line = '';
                for (const word of words) {
                  if (line && ctx.measureText(line + word).width > width - 8) { lines.push(line); line = word; }
                  else line += word;
                }
                if (line) lines.push(line);
              }
              if (lines.join('') !== text || lines.length * lineHeight > height) continue;
              if (lines.some(line => {
                const m = ctx.measureText(line);
                return Math.max(m.width, m.actualBoundingBoxRight) + Math.max(0, m.actualBoundingBoxLeft) > width - 8
                  || m.actualBoundingBoxAscent + m.actualBoundingBoxDescent > lineHeight;
              })) continue;
              chosen = { size, lines }; break;
            }
            if (!chosen) { if (rowId) { held.push(rowId); return; } throw new Error('sheet-brand-or-page-text-does-not-fit'); }
            for (const line of chosen.lines) {
              const span = document.createElement('span'); span.className = 'line'; span.textContent = line; node.append(span);
            }
            fields.push({ id: node.id, rowId, text, lines: chosen.lines, size: chosen.size, width, height });
          }
          for (const pagination of pages) {
            const container = document.createElement('section'); container.className = 'page'; document.body.append(container);
            const rule = document.createElement('div'); rule.className = 'rule'; rule.style.backgroundColor = brand.accent; container.append(rule);
            field(container, 'brand', brand.name, null, [28, 25, 22, 20]);
            field(container, 'heading', copyText.title, null, [13]);
            field(container, 'range', copyText.ranges[pagination.page - 1]!, null, [12]);
            const grid = document.createElement('div'); grid.className = 'grid'; container.append(grid);
            for (const rowId of pagination.rowIds) {
              const p = data.find(p => p.id === rowId)!;
              const card = document.createElement('article'); card.className = 'card'; card.dataset.rowId = rowId; grid.append(card);
              const photo = document.createElement('div'); photo.className = 'photo'; card.append(photo);
              field(card, 'product', p.product, rowId, [16, 15, 14], true);
              field(card, 'sku', p.skuText, rowId, [12]);
              field(card, 'label', brand.priceLabel, null, [11]);
              field(card, 'price', p.price, rowId, [22, 20, 18, 16]);
            }
            const footerRule = document.createElement('div'); footerRule.className = 'footer-rule'; container.append(footerRule);
            field(container, 'footer', copyText.footers[pagination.page - 1]!, null, [12]);
          }
          return { fields, held };
        }, { data, pages, brand: context.brand, copyText: { title: copy.title,
          ranges: pages.map(p => copy.range((p.page - 1) * 6 + 1, (p.page - 1) * 6 + p.rowIds.length, rows.length)),
          footers: pages.map(p => copy.page(p.page, pages.length)) } }));
        if (result.held.length) throw new SheetHold('sheet-facts-do-not-fit-at-readable-size', result.held);
        for (const field of result.fields) {
          if (field.rowId === null) {
            try { await verifyField(field); } catch (error) {
              if (error instanceof DataHold) throw new Error('sheet-brand-or-page-font-unreadable');
              throw error;
            }
          } else {
            const existing = proofs.get(field.rowId) ?? []; existing.push(field); proofs.set(field.rowId, existing);
          }
        }
      },
      checkRow: async (p: SheetPromotion): Promise<void> => {
        requireThat(proofs.has(p.id), 'sheet-row-facts-missing');
        try { for (const field of proofs.get(p.id)!) await verifyField(field); }
        catch (error) {
          if (error instanceof DataHold) throw new SheetHold('sheet-row-font-unreadable', [p.id]);
          throw error;
        }
      },
      addPhoto: async (rowId: string, png: Buffer): Promise<void> => {
        await checked(() => page.evaluate(async ({ rowId, png, width, height }) => {
          const card = [...document.querySelectorAll<HTMLElement>('.card')].find(c => c.dataset.rowId === rowId);
          if (!card) throw new Error('sheet-photo-row-binding-missing');
          const image = document.createElement('img'); image.alt = ''; image.src = `data:image/png;base64,${png}`;
          await image.decode();
          if (image.naturalWidth !== width || image.naturalHeight !== height) throw new Error('sheet-photo-dimensions-changed');
          card.querySelector('.photo')!.append(image);
        }, { rowId, png: png.toString('base64'), width: PHOTO.width, height: PHOTO.height }));
      },
      finish: async (): Promise<Buffer> => {
        const geometry = await checked(() => page.evaluate(() => {
          const held: string[] = [];
          for (const node of document.querySelectorAll<HTMLElement>('.field')) {
            const box = node.getBoundingClientRect();
            const range = document.createRange(); range.selectNodeContents(node);
            const clipped = [...range.getClientRects()].some(r => r.width > 0 && (r.left < box.left - 0.1 || r.right > box.right + 0.1
              || r.top < box.top - 0.1 || r.bottom > box.bottom + 0.1));
            if (clipped || node.scrollWidth > node.clientWidth || node.scrollHeight > node.clientHeight) {
              const rowId = node.closest<HTMLElement>('.card')?.dataset.rowId;
              if (!rowId) throw new Error('sheet-page-text-clipped');
              held.push(rowId);
            }
          }
          for (const card of document.querySelectorAll<HTMLElement>('.card')) {
            const image = card.querySelector('img');
            if (!image || !image.complete || image.naturalWidth !== 700 || image.naturalHeight !== 272) throw new Error('sheet-photo-missing');
            const box = card.getBoundingClientRect(), parent = card.closest('.page')!.getBoundingClientRect();
            if (box.bottom > parent.top + 990 || box.left < parent.left + 44 || box.right > parent.right - 44) throw new Error('sheet-card-outside-page');
          }
          if (document.documentElement.scrollWidth !== 816) throw new Error('sheet-page-width-overflow');
          return held;
        }));
        if (geometry.length) throw new SheetHold('sheet-row-text-clipped', geometry);
        return checked(() => page.pdf({ width: '8.5in', height: '11in', preferCSSPageSize: true, printBackground: true,
          displayHeaderFooter: false, tagged: true, outline: false, margin: { top: 0, right: 0, bottom: 0, left: 0 } }));
      },
    };
  } catch (error) { await close().catch(() => {}); throw error; }
}
