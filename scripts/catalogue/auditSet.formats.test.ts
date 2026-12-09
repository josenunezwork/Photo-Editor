import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import type { BrowserColorDecoder } from '../marketplaceBatch/decode';

const browser = vi.hoisted(() => ({ starts: 0, closes: 0, formats: [] as string[] }));
vi.mock('../marketplaceBatch/decode', async importOriginal => ({
  ...(await importOriginal<typeof import('../marketplaceBatch/decode')>()),
  // Stands in for Chromium: the real `decodeSourceSrgb` still decides which bytes go to it.
  startBrowserColorDecoder: async (): Promise<BrowserColorDecoder> => {
    browser.starts += 1;
    return {
      decodeToSrgb: async (_bytes, format) => {
        browser.formats.push(format);
        const rgba = flat(64, [0xf4, 0xf2, 0xee]);
        return { ok: true, source: { format, width: 64, height: 64, rgba, orientation: 1, alphaInput: false } };
      },
      close: async () => { browser.closes += 1; },
    };
  },
}));

const { auditCatalogueSet, parseAuditSetArgs } = await import('./auditSet');

function flat(size: number, rgb: readonly [number, number, number]) {
  const data = new Uint8Array(size * size * 4);
  for (let p = 0; p < data.length; p += 4) { data[p] = rgb[0]; data[p + 1] = rgb[1]; data[p + 2] = rgb[2]; data[p + 3] = 255; }
  return data;
}
const png = (size: number) => encodeRgba8Png({ width: size, height: size, data: flat(size, [0xf4, 0xf2, 0xee]) });
/** A WebP container header with a 64x64 lossless (VP8L) size; the pixels come from the stand-in decoder. */
function webpHeader(): Uint8Array {
  const bytes = new Uint8Array(30);
  bytes.set([...'RIFF'].map(c => c.charCodeAt(0)), 0);
  new DataView(bytes.buffer).setUint32(4, 22, true);
  bytes.set([...'WEBPVP8L'].map(c => c.charCodeAt(0)), 8);
  new DataView(bytes.buffer).setUint32(16, 10, true);
  bytes[20] = 0x2f;
  // 14-bit width-1 and height-1, little-endian bit packed.
  new DataView(bytes.buffer).setUint32(21, (63) | (63 << 14), true);
  return bytes;
}

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
async function folder(files: Record<string, Uint8Array | string>) {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/audit-formats-test-')); roots.push(root);
  const input = join(root, 'input');
  for (const [name, bytes] of Object.entries(files)) {
    await mkdir(join(input, name, '..'), { recursive: true });
    await writeFile(join(input, name), bytes);
  }
  return input;
}

describe('audit-set formats and recursion', () => {
  it('measures WebP through the browser colour decoder, started once and closed', async () => {
    browser.starts = 0; browser.closes = 0; browser.formats = [];
    const input = await folder({ 'a.png': png(64), 'b.jpe': 'not decodable', 'c.webp': webpHeader(), 'd.WEBP': webpHeader(), 'e.heic': 'h' });
    const audit = await auditCatalogueSet({ input });
    expect(audit.count).toBe(4);
    expect(audit.measured).toBe(3);
    expect(browser).toEqual({ starts: 1, closes: 1, formats: ['webp', 'webp'] });
    expect(audit.unreadable.map(item => item.source)).toEqual(['b.jpe', 'e.heic']);
    expect(audit.unreadable.find(item => item.source === 'e.heic')?.reason).toBe('unsupported-format');
  });

  it('starts no browser for a PNG/JPEG-only folder', async () => {
    browser.starts = 0; browser.closes = 0; browser.formats = [];
    await auditCatalogueSet({ input: await folder({ 'a.png': png(64), 'b.png': png(64), 'c.png': png(64) }) });
    expect(browser.starts).toBe(0);
  });

  it('--recursive audits subfolders as one set, named by relative path', async () => {
    const input = await folder({ 'a.png': png(64), 'sub/b.png': png(64), 'sub/deep/c.png': png(64), 'sub/d.tif': 't' });
    const flat = await auditCatalogueSet({ input });
    expect(flat.count).toBe(1);
    expect(flat.unreadable).toEqual([{ source: 'sub/', reason: 'subfolder-not-read' }]);
    const tree = await auditCatalogueSet({ input, recursive: true });
    expect(tree.count).toBe(3);
    expect(tree.setSummary.rows.map(row => row.photoId)).toEqual(['a.png', 'sub/b.png', 'sub/deep/c.png']);
    expect(tree.unreadable).toEqual([{ source: 'sub/d.tif', reason: 'unsupported-format' }]);
    expect(parseAuditSetArgs(['--in', input, '--recursive'])).toEqual({ input, recursive: true });
    expect(() => parseAuditSetArgs(['--in', input, '--recursive', '--recursive'])).toThrow(/twice/u);
  });
});
