// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { createSvgExport } from '@/lib/project/svgExport';
import { inspectPlainPngBytes } from '@/lib/image/plainPng';
import { withPageAroundDrawing } from '@/lib/image/svgPage';
import { sizedSvgText } from '@/lib/image/svgPicture';
import { placedSvgShapes, readSvgDrawing } from '@/lib/vector/svgShapes';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { VectorContent } from '@/model/VectorContent';

import { BRAND_LOGO_FILE_LIMITS, importBrandLogoFile } from './brandKitLogoImport';
import { BRAND_KIT_LIMITS } from './brandKitStore';

vi.mock('@/lib/export/resize', async original => ({
  ...await original<typeof import('@/lib/export/resize')>(),
  preloadExportResizeWasm: async () => false,
}));

const drawn = vi.hoisted(() => ({ box: null as readonly [number, number, number, number] | null }));
vi.mock('@/lib/image/svgPicture', async original => ({
  ...await original<typeof import('@/lib/image/svgPicture')>(),
  /** Paints `drawn.box` where a browser would, on the page the file asks for. */
  drawSvgPicture: async (text: string, edge: number) => {
    const [x, y, w, h] = /viewBox="([^"]+)"/.exec(text)![1]!.split(' ').map(Number) as [number, number, number, number];
    const scale = edge / Math.max(w, h), width = Math.round(w * scale), height = Math.round(h * scale);
    const data = new Uint8ClampedArray(width * height * 4);
    const [left, top, across, down] = drawn.box ?? [x, y, 0, 0];
    for (let row = 0; row < height; row += 1) for (let column = 0; column < width; column += 1) {
      const covered = (at: number, from: number, size: number) => at / scale < from + size && (at + 1) / scale > from;
      if (covered(column, left - x, across) && covered(row, top - y, down)) data[(row * width + column) * 4 + 3] = 255;
    }
    return { width, height, data };
  },
}));

const file = (bytes: Uint8Array, name = 'logo.png', type = 'image/png') => {
  const made = new File([bytes as Uint8Array<ArrayBuffer>], name, { type });
  Object.defineProperty(made, 'arrayBuffer', { value: async () => bytes.slice().buffer });
  return made;
};
const image = (width: number, height: number, fill = 180) => encodeRgba8Png({ width, height, data: new Uint8Array(width * height * 4).fill(fill) });

describe('importBrandLogoFile', () => {
  it('keeps a small logo at its own size and shrinks a large one to the longest edge', async () => {
    const small = await importBrandLogoFile(file(image(30, 12)));
    expect(small).toMatchObject({ ok: true, width: 30, height: 12 });
    const large = await importBrandLogoFile(file(image(4_096, 64)));
    expect(large).toMatchObject({ ok: true, width: BRAND_KIT_LIMITS.maxLogoDimension, height: 32 });
    expect(large.ok && inspectPlainPngBytes(large.png, { maxBytes: BRAND_KIT_LIMITS.maxLogoBytes, maxDimension: 2_048 })).not.toBeNull();
  });

  it('refuses a logo still over the byte limit at the smallest size a kit tries', async () => {
    const data = new Uint8Array(1_200 * 1_200 * 4);
    let seed = 7;
    for (let index = 0; index < data.length; index += 1) {
      seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
      data[index] = seed & 255;
    }
    expect(await importBrandLogoFile(file(encodeRgba8Png({ width: 1_200, height: 1_200, data }, { level: 1 }))))
      .toEqual({ ok: false, error: 'too-detailed' });
  });

  it('refuses a clear image, a file that is no image, and one too large to open', async () => {
    expect(await importBrandLogoFile(file(image(4, 4, 0)))).toEqual({ ok: false, error: 'blank' });
    expect(await importBrandLogoFile(file(new Uint8Array(40)))).toEqual({ ok: false, error: 'unsupported' });
    expect(await importBrandLogoFile(file(image(BRAND_LOGO_FILE_LIMITS.maxSourceDimension + 1, 1)))).toEqual({ ok: false, error: 'too-large' });
    const heavy = file(image(4, 4));
    Object.defineProperty(heavy, 'size', { value: BRAND_LOGO_FILE_LIMITS.maxBytes + 1 });
    expect(await importBrandLogoFile(heavy)).toEqual({ ok: false, error: 'too-large' });
  });
});

describe('readSvgDrawing', () => {
  const drawing = (inside: string) => readSvgDrawing(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20">${inside}</svg>`);

  it('refuses scripts and outside files, however they are written', () => {
    const box = '<path d="M0 0h9v9z"/>';
    for (const inside of ['<script>1</script>', '<g onload="x()"/>', '<foreignObject/>', '<a href="javascript:x()"/>']) {
      expect(drawing(inside + box), inside).toMatchObject({ kind: 'refused', reason: 'script' });
    }
    for (const inside of ['<image href="https://a.test/a.png"/>', '<use href="b.svg#a"/>', '<style>@import "https://a.test/a.css";</style>', '<path d="M0 0h9v9z" fill="url(https://a.test/p.svg#a)"/>', '<path style="fill:u\\72l(//a.test/p#a)" d="M0 0h9v9z"/>']) {
      expect(drawing(inside + box), inside).toMatchObject({ kind: 'refused', reason: 'outside-file' });
    }
  });

  it('comes back from an export as the shape that went in', async () => {
    const read = drawing('<path fill="#e4572e" stroke="#17324d" stroke-width="2" d="M5 5h20v10H5z"/>');
    if (read.kind !== 'shapes') throw new Error(read.kind);
    const layer = { ...createRasterLayer({ name: 'Logo', width: 80, height: 40 }), vector: placedSvgShapes(read, { x: 0, y: 0 }, 80) };
    const { blob, warnings } = await createSvgExport({ document: { ...createDocument({ name: 'Logo', width: 80, height: 40 }), layers: [layer] } });
    expect(warnings).toEqual([]);
    const again = readSvgDrawing(await new Promise<string>((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.readAsText(blob); }));
    if (again.kind !== 'shapes') throw new Error(again.kind);
    const drawn = ({ shapes }: VectorContent) => shapes.map(({ fill, stroke, path }) => ({ fill, stroke, path }));
    expect(drawn(placedSvgShapes(again, { x: 0, y: 0 }, 80))).toEqual(drawn(layer.vector));
  });
});

describe('withPageAroundDrawing', () => {
  it('finds a page around all that a file without a size draws, wherever it is', async () => {
    const page = async (box: typeof drawn.box) => {
      drawn.box = box;
      return (await withPageAroundDrawing('<svg xmlns="http://www.w3.org/2000/svg"/>'))?.size;
    };
    expect(await page([0, 0, 120, 40])).toEqual({ w: 120, h: 40 });
    expect(await page([52_000, -300, 900, 20])).toEqual({ w: 900, h: 20 });
    expect(await page(null)).toBeUndefined();
    // One that fills any page gets the one a browser would give it.
    expect(await page([-1e9, -1e9, 2e9, 2e9])).toEqual({ w: 300, h: 150 });
  });
});

describe('sizedSvgText', () => {
  const svg = (attributes: string) => `<svg xmlns="http://www.w3.org/2000/svg" ${attributes}><path d="M0 0h1v1z"/></svg>`;
  const root = (text: string | null) => new DOMParser().parseFromString(text ?? '', 'image/svg+xml').documentElement;

  it('writes the longest edge out, whatever size the file asked for', () => {
    const boxed = root(sizedSvgText(svg('viewBox="0 0 40 10" width="100%"'), 2_048));
    expect([boxed.getAttribute('width'), boxed.getAttribute('height')]).toEqual(['2048', '512']);
    const plain = root(sizedSvgText(svg('width="20px" height="40"'), 2_048));
    expect([plain.getAttribute('width'), plain.getAttribute('height'), plain.getAttribute('viewBox')]).toEqual(['1024', '2048', '0 0 20 40']);
    expect(root(sizedSvgText(svg('width="2in" height="1in"'), 2_048)).getAttribute('viewBox')).toBe('0 0 192 96');
  });

  it('refuses a drawing with no size and text that is no SVG', () => {
    expect(sizedSvgText(svg(''), 2_048)).toBeNull();
    expect(sizedSvgText('<p>hello</p>', 2_048)).toBeNull();
    expect(sizedSvgText('<svg', 2_048)).toBeNull();
  });

  it('holds its size against the file\'s own CSS, and refuses a drawing that expands without limit', () => {
    const styled = root(sizedSvgText(svg('viewBox="0 0 4 2" style="width:90000px;height:90000px"'), 2_048)) as unknown as SVGSVGElement;
    expect([styled.style.width, styled.style.getPropertyPriority('width'), styled.style.height]).toEqual(['2048px', 'important', '1024px']);

    const levels = Array.from({ length: 9 }, (_, level) => `<g id="u${level + 1}">${`<use href="#u${level}"/>`.repeat(10)}</g>`).join('');
    const open = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1">';
    expect(sizedSvgText(`${open}<path id="u0" d="M0 0h1v1z"/>${levels}</svg>`, 2_048)).toBeNull();
    expect(sizedSvgText(`${open}<path id="u0" d="M0 0h1v1z"/><use href="#u0"/></svg>`, 2_048)).not.toBeNull();
    expect(sizedSvgText(`<!DOCTYPE svg [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;">]>${open}<text>&b;</text></svg>`, 2_048)).toBeNull();
    expect(sizedSvgText(`<!DOCTYPE svg [<!ENTITY ns_svg "http://www.w3.org/2000/svg">]>${open}<path d="M0 0h1v1z"/></svg>`, 2_048)).not.toBeNull();
  });
});
