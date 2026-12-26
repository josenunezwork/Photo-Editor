// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { createSvgExport } from '@/lib/project/svgExport';
import { inspectPlainPngBytes } from '@/lib/image/plainPng';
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

describe('sizedSvgText', () => {
  const svg = (attributes: string) => `<svg xmlns="http://www.w3.org/2000/svg" ${attributes}><path d="M0 0h1v1z"/></svg>`;
  const root = (text: string | null) => new DOMParser().parseFromString(text ?? '', 'image/svg+xml').documentElement;

  it('writes the longest edge out, whatever size the file asked for', () => {
    const boxed = root(sizedSvgText(svg('viewBox="0 0 40 10" width="100%"'), 2_048));
    expect([boxed.getAttribute('width'), boxed.getAttribute('height')]).toEqual(['2048', '512']);
    const plain = root(sizedSvgText(svg('width="20px" height="40"'), 2_048));
    expect([plain.getAttribute('width'), plain.getAttribute('height'), plain.getAttribute('viewBox')]).toEqual(['1024', '2048', '0 0 20 40']);
  });

  it('refuses a drawing with no size and text that is no SVG, unless allowUnsized infers a viewport', () => {
    expect(sizedSvgText(svg(''), 2_048)).toBeNull();
    expect(sizedSvgText('<p>hello</p>', 2_048)).toBeNull();
    expect(sizedSvgText('<svg', 2_048)).toBeNull();

    const inferred = root(sizedSvgText(
      '<svg xmlns="http://www.w3.org/2000/svg"><rect x="0" y="0" width="140" height="60"/><text x="16" y="40">Hi</text></svg>',
      2_048,
      { allowUnsized: true },
    ));
    expect([inferred.getAttribute('width'), inferred.getAttribute('height'), inferred.getAttribute('viewBox')])
      .toEqual(['2048', '878', '0 0 140 60']);

    const fallback = root(sizedSvgText(
      '<svg xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%"/></svg>',
      1_000,
      { allowUnsized: true },
    ));
    expect([fallback.getAttribute('width'), fallback.getAttribute('height'), fallback.getAttribute('viewBox')])
      .toEqual(['1000', '500', '0 0 300 150']);

    // Skips non-rendered `<defs><pattern>` shapes so they do not shrink the real artwork.
    const withDefs = root(sizedSvgText(
      '<svg xmlns="http://www.w3.org/2000/svg"><defs><pattern id="p"><rect width="5000" height="5000"/></pattern></defs><rect x="10" y="20" width="80" height="40"/></svg>',
      800,
      { allowUnsized: true },
    ));
    expect([withDefs.getAttribute('width'), withDefs.getAttribute('height'), withDefs.getAttribute('viewBox')])
      .toEqual(['800', '400', '10 20 80 40']);

    // Applies ancestor `transform` so translated groups are not cropped blank.
    const translated = root(sizedSvgText(
      '<svg xmlns="http://www.w3.org/2000/svg"><g transform="translate(200,100)"><rect width="80" height="40"/><text x="10" y="28">Hi</text></g></svg>',
      800,
      { allowUnsized: true },
    ));
    expect([translated.getAttribute('width'), translated.getAttribute('height'), translated.getAttribute('viewBox')])
      .toEqual(['800', '400', '200 100 80 40']);

    // Measures `<path d="...">` bounds alongside `<text>` so the path is not cropped off.
    const pathAndText = root(sizedSvgText(
      '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0 H200 V100 H0 Z"/><text x="10" y="30">Hi</text></svg>',
      1_000,
      { allowUnsized: true },
    ));
    expect([pathAndText.getAttribute('width'), pathAndText.getAttribute('height'), pathAndText.getAttribute('viewBox')])
      .toEqual(['1000', '500', '0 0 200 100']);

    // Honors `text-anchor="middle"` and inherited/CSS `font-size`.
    const centeredText = root(sizedSvgText(
      '<svg xmlns="http://www.w3.org/2000/svg"><g style="font-size: 40px"><text x="100" y="50" text-anchor="middle">HELLO</text></g></svg>',
      1_000,
      { allowUnsized: true },
    ));
    const centeredBox = (centeredText.getAttribute('viewBox') ?? '').split(' ').map(Number);
    expect(centeredBox[0]!).toBeLessThan(100);
    expect(centeredBox[0]! + centeredBox[2]!).toBeGreaterThan(100);
    expect(centeredBox[2]!).toBeGreaterThanOrEqual(120);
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
