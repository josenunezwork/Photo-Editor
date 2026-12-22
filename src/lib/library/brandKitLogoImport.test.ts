// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { inspectPlainPngBytes } from '@/lib/image/plainPng';
import { BRAND_LOGO_FILE_LIMITS, importBrandLogoFile, sizedSvgText } from './brandKitLogoImport';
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

describe('sizedSvgText', () => {
  const svg = (attributes: string) => `<svg xmlns="http://www.w3.org/2000/svg" ${attributes}><path d="M0 0h1v1z"/></svg>`;
  const root = (text: string | null) => new DOMParser().parseFromString(text ?? '', 'image/svg+xml').documentElement;

  it('writes the longest edge out, whatever size the file asked for', () => {
    const boxed = root(sizedSvgText(svg('viewBox="0 0 40 10" width="100%"'), 2_048));
    expect([boxed.getAttribute('width'), boxed.getAttribute('height')]).toEqual(['2048', '512']);
    const plain = root(sizedSvgText(svg('width="20px" height="40"'), 2_048));
    expect([plain.getAttribute('width'), plain.getAttribute('height'), plain.getAttribute('viewBox')]).toEqual(['1024', '2048', '0 0 20 40']);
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
