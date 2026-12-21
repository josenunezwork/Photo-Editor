import { describe, expect, it, vi } from 'vitest';

import type { TextContent } from '@/model/Layer';

import { textLayerClipboardPayload, textLayerCss, textLayerCssClassName, textLayerCssSelector, textLayerHandoffDetail, textLayerHtml, textLayerHtmlCss, textLayerPlainText, textLayerSvg } from './textCss';

const text: TextContent = {
  align: 'center',
  bold: true,
  color: '#aabbcc',
  content: 'Launch\nReady',
  fontFamily: 'Inter, system-ui, sans-serif',
  fontSize: 48.25,
  italic: true,
  letterSpacing: 1.5,
  lineHeight: 1.15,
  x: 12.345,
  y: 67.891,
};

describe('textLayerCss', () => {
  it('retains percentage metadata while measuring without invalid canvas stretch assignments', () => {
    const assignments = vi.fn();
    const context = { font: '', set fontStretch(value: string) { assignments(value); },
      measureText: (value: string) => ({ width: value.length * 8, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }) };
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) });
    try {
      const variable = { ...text, fontStretch: 82 };
      expect(textLayerSvg(variable, 'Title', 200, 100)).toContain('font-stretch="82%"');
      expect(textLayerCss(variable, '.title')).toContain('font-stretch: 82%;');
      expect(assignments).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });
  it('builds reusable CSS selectors from layer names', () => {
    expect(textLayerCssSelector('Editable headline text')).toBe('.editable-headline-text');
    expect(textLayerCssClassName('Editable headline text')).toBe('editable-headline-text');
    expect(textLayerCssSelector('  Hero/Card 01! ')).toBe('.hero-card-01');
    expect(textLayerCssSelector('***')).toBe('.gimpshop-text');
  });

  it('never starts a selector with a digit, which CSS would reject', () => {
    // `.2024-sale` is not a valid class selector, so a pasted rule would match nothing.
    expect(textLayerCssSelector('2024 Sale')).toBe('.gimpshop-text-2024-sale');
    expect(textLayerCssClassName('2024 Sale')).toBe('gimpshop-text-2024-sale');
    expect(textLayerCssSelector('-- 9 lives')).toBe('.gimpshop-text-9-lives');
  });

  it('labels text handoff previews by format', () => {
    expect(textLayerHandoffDetail('text', 'Editable headline text')).toBe('literal content');
    expect(textLayerHandoffDetail('html-css', 'Editable headline text')).toBe('.editable-headline-text');
  });

  it('formats editable text content as escaped HTML', () => {
    expect(textLayerHtml({ ...text, content: 'Launch <Ready> & Go' }, 'Editable headline text')).toBe('<div class="editable-headline-text">Launch &lt;Ready&gt; &amp; Go</div>');
  });

  it('formats editable text content as literal plain text', () => {
    expect(textLayerPlainText({ ...text, content: 'Launch <Ready> & Go' })).toBe('Launch <Ready> & Go');
  });

  it('formats a paste-ready HTML and CSS handoff snippet', () => {
    expect(textLayerHtmlCss({ ...text, content: 'Launch <Ready>' }, 'Editable headline text')).toContain([
      '<style>',
      '.editable-headline-text {',
      '  position: absolute;',
    ].join('\n'));
    expect(textLayerHtmlCss({ ...text, content: 'Launch <Ready>' }, 'Editable headline text')).toContain([
      '</style>',
      '',
      '<div class="editable-headline-text">Launch &lt;Ready&gt;</div>',
    ].join('\n'));
  });

  it('formats editable text as multiline SVG text', () => {
    expect(textLayerSvg(text, 'Editable headline text', 1600, 1000)).toBe([
      '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000" viewBox="0 0 1600 1000">',
      '  <text class="editable-headline-text" x="12.35" y="67.89" dominant-baseline="text-before-edge" fill="#aabbcc" font-family="Inter, system-ui, sans-serif" font-size="48.25" font-weight="700" font-stretch="100%" font-style="italic" letter-spacing="1.5" text-anchor="middle" xml:space="preserve">',
      '    <tspan x="12.35" dy="0">Launch</tspan>',
      '    <tspan x="12.35" dy="55.49px">Ready</tspan>',
      '  </text>',
      '</svg>',
    ].join('\n'));
  });

  it('escapes SVG text and font attributes', () => {
    expect(textLayerSvg({ ...text, content: '<Go & win>', fontFamily: 'A "quoted" font', italic: false }, 'Hero', 100, 50)).toContain('font-family="A &quot;quoted&quot; font"');
    expect(textLayerSvg({ ...text, content: '<Go & win>', fontFamily: 'A "quoted" font', italic: false }, 'Hero', 100, 50)).toContain('&lt;Go &amp; win&gt;');
  });

  it('formats editable text typography as a CSS rule', () => {
    expect(textLayerCss(text, '.hero-title')).toBe([
      '.hero-title {',
      '  position: absolute;',
      '  left: 12.35px;',
      '  top: 67.89px;',
      '  color: #aabbcc;',
      '  font-family: Inter, system-ui, sans-serif;',
      '  font-size: 48.25px;',
      '  line-height: 1.15;',
      '  letter-spacing: 1.5px;',
      '  font-weight: 700;',
      '  font-stretch: 100%;',
      '  font-style: italic;',
      '  text-align: center;',
      '  transform: translateX(-50%);',
      '  white-space: pre-wrap;',
      '}',
    ].join('\n'));
  });

  it('falls back to a reusable selector and normal style values', () => {
    expect(textLayerCss({ ...text, bold: false, italic: false, x: Number.NaN }, '  ')).toContain([
      '.gimpshop-text {',
      '  position: absolute;',
      '  left: 0px;',
    ].join('\n'));
    expect(textLayerCss({ ...text, bold: false, italic: false }, '.caption')).toContain('  font-weight: 400;\n  font-stretch: 100%;\n  font-style: normal;');
  });

  it('keeps point-text center and right anchors aligned with raster semantics', () => {
    expect(textLayerCss({ ...text, align: 'center' }, '.point')).toContain('  transform: translateX(-50%);');
    expect(textLayerCss({ ...text, align: 'right' }, '.point')).toContain('  transform: translateX(-100%);');
  });

  it('hands off numeric variable-font weight and width axes', () => {
    const variable = { ...text, fontWeight: 537, fontStretch: 82 };
    expect(textLayerCss(variable, '.variable')).toContain('  font-weight: 537;\n  font-stretch: 82%;');
    expect(textLayerSvg(variable, 'Variable', 100, 50)).toContain('font-weight="537" font-stretch="82%"');
  });

  it('uses the bounded layout anchor and auto-fit result in CSS and SVG handoff', () => {
    const bounded = { ...text, content: 'A title that wraps', x: 10, y: 8, align: 'right' as const, boxWidth: 40, boxHeight: 14, overflow: 'auto-fit' as const };
    expect(textLayerCss(bounded, '.bounded')).toContain('  width: 40px;');
    const svg = textLayerSvg(bounded, 'Bounded', 100, 50);
    expect(svg).toContain(' x="50" y="8"');
    expect(svg).toContain('dominant-baseline="text-before-edge"');
    expect(svg).toContain('xml:space="preserve"');
    expect(svg).toContain('<clipPath id="bounded-clip">');
    expect(svg).toContain('<tspan');
    expect(textLayerCss(bounded, '.bounded')).toContain('  overflow: hidden;');
  });

  it('emits per-run spans and tspans only where a line is genuinely mixed', () => {
    const mixed: TextContent = { ...text, content: 'Launch Ready', runs: [{ start: 0, end: 6, style: { fontSize: 24, color: '#ff0000' } }] };
    expect(textLayerHtml(mixed, 'Hero')).toBe('<div class="hero"><span style="font-size: 24px; color: #ff0000;">Launch</span> Ready</div>');
    expect(textLayerSvg(mixed, 'Hero', 400, 200)).toContain('<tspan x="12.35" dy="0"><tspan font-size="24px" fill="#ff0000">Launch</tspan> Ready</tspan>');
    // The base rule still carries the layer default; runs only state deltas.
    expect(textLayerCss(mixed, '.hero')).toContain('  font-size: 48.25px;');
  });

  it('steps each SVG line by its measured height when runs mix font sizes across lines', () => {
    const mixed: TextContent = { ...text, align: 'left', content: 'BIG\nsmall', fontSize: 24, lineHeight: 1.25, runs: [{ start: 0, end: 3, style: { fontSize: 96 } }] };
    const svg = textLayerSvg(mixed, 'Title', 400, 200);
    const steps = [...svg.matchAll(/<tspan x="[^"]*" dy="([^"]*)"/g)].map((match) => match[1]);
    // Line 1 is 96 x 1.25 = 120px tall; line 2 starts below it, not 30px down.
    expect(steps).toEqual(['0', '120px']);

    // A colour-only run keeps every line at the layer height: same steps as no runs.
    const stepsOf = (value: TextContent) => [...textLayerSvg(value, 'Title', 400, 200).matchAll(/<tspan x="[^"]*" dy="([^"]*)"/g)].map((match) => match[1]);
    const coloured: TextContent = { ...text, runs: [{ start: 0, end: 3, style: { color: '#ff0000' } }] };
    expect(stepsOf(coloured)).toEqual(stepsOf(text));
  });

  it('leaves a run that restates the layer default byte-identical to no runs at all', () => {
    const restated: TextContent = { ...text, runs: [{ start: 0, end: text.content.length, style: { fontSize: text.fontSize, color: text.color, letterSpacing: text.letterSpacing } }] };
    expect(textLayerSvg(restated, 'Editable headline text', 1600, 1000)).toBe(textLayerSvg(text, 'Editable headline text', 1600, 1000));
    expect(textLayerHtml(restated, 'Editable headline text')).toBe(textLayerHtml(text, 'Editable headline text'));
    expect(textLayerCss(restated, '.hero-title')).toBe(textLayerCss(text, '.hero-title'));
  });

  it('emits layer-level decoration and caps on SVG text while preserving source characters', () => {
    const allCapsUnderlined = textLayerSvg({ ...text, content: 'sale', caps: 'all', underline: true }, 'Hero', 400, 100);
    expect(allCapsUnderlined).toContain('text-decoration="underline"');
    expect(allCapsUnderlined).toContain('style="text-transform: uppercase"');
    expect(allCapsUnderlined).toContain('>sale</tspan>');
    expect(allCapsUnderlined).not.toContain('font-variant');

    const struckSmallCaps = textLayerSvg({ ...text, content: 'sale', caps: 'small', strikethrough: true }, 'Hero', 400, 100);
    expect(struckSmallCaps).toContain('text-decoration="line-through"');
    expect(struckSmallCaps).toContain('font-variant="small-caps"');
    expect(struckSmallCaps).toContain('>sale</tspan>');
    expect(struckSmallCaps).not.toContain('text-transform');

    const bothDecorations = textLayerSvg({ ...text, content: 'sale', underline: true, strikethrough: true }, 'Hero', 400, 100);
    expect(bothDecorations).toContain('text-decoration="underline line-through"');
    expect(bothDecorations).not.toContain(' style="');
    expect(bothDecorations).not.toContain('font-variant');

    // Explicit default values emit nothing extra, staying byte-identical to a plain layer.
    expect(textLayerSvg({ ...text, caps: 'none', underline: false, strikethrough: false }, 'Editable headline text', 1600, 1000))
      .toBe(textLayerSvg(text, 'Editable headline text', 1600, 1000));

    // A whole-string run restating layer caps and decoration stays byte-identical to no runs.
    const restatedDecorated: TextContent = {
      ...text,
      content: 'sale',
      caps: 'all',
      underline: true,
      runs: [{ start: 0, end: 4, style: { caps: 'all', underline: true } }],
    };
    expect(textLayerSvg(restatedDecorated, 'Hero', 400, 100)).toBe(allCapsUnderlined);
  });

  it('emits SVG-valid caps overrides on mixed-run tspans', () => {
    const mixedOff: TextContent = {
      ...text,
      content: 'big sale',
      caps: 'all',
      underline: true,
      runs: [{ start: 4, end: 8, style: { caps: 'none', underline: false } }],
    };
    const svgOff = textLayerSvg(mixedOff, 'Hero', 400, 100);
    expect(svgOff).toContain('text-decoration="underline" style="text-transform: uppercase"');
    expect(svgOff).toContain('<tspan text-decoration="none" font-variant="normal" style="text-transform: none">sale</tspan>');
    expect(svgOff).not.toContain(' text-transform="');
    expect(svgOff).not.toContain(' font-variant-caps="');

    const mixedSmall: TextContent = {
      ...text,
      content: 'big sale',
      runs: [{ start: 4, end: 8, style: { caps: 'small' } }],
    };
    const svgSmall = textLayerSvg(mixedSmall, 'Hero', 400, 100);
    expect(svgSmall).toContain('<tspan font-variant="small-caps" style="text-transform: none">sale</tspan>');
    expect(svgSmall).not.toContain(' font-variant-caps="');
  });

  it('builds clipboard payloads for menu and palette copy actions', () => {
    expect(textLayerClipboardPayload('css', text, 'Editable headline text', 1600, 1000)).toMatchObject({
      successMessage: 'Copied text CSS',
      text: textLayerCss(text, '.editable-headline-text'),
    });
    expect(textLayerClipboardPayload('html', text, 'Editable headline text', 1600, 1000).text).toBe(textLayerHtml(text, 'Editable headline text'));
    expect(textLayerClipboardPayload('html-css', text, 'Editable headline text', 1600, 1000).text).toBe(textLayerHtmlCss(text, 'Editable headline text'));
    expect(textLayerClipboardPayload('svg', text, 'Editable headline text', 1600, 1000).text).toBe(textLayerSvg(text, 'Editable headline text', 1600, 1000));
    expect(textLayerClipboardPayload('text', text, 'Editable headline text', 1600, 1000)).toMatchObject({
      successMessage: 'Copied text content',
      text: text.content,
    });
  });

  it('blocks </style> breakout and CSS property injection across CSS, HTML, and HTML+CSS handoff', () => {
    const hostileLayer: TextContent = {
      ...text,
      align: 'left; background:url(https://evil.example)' as TextContent['align'],
      content: 'Launch Ready',
      color: 'red; background:url(https://evil.example)',
      fontFamily: '</style><script>alert(1)</script>',
      runs: [
        {
          start: 0,
          end: 6,
          style: {
            color: '#ff0000; background-image: url(https://evil.example)',
            fontFamily: 'Inter; background: url(https://evil.example)',
          },
        },
      ],
    };

    const css = textLayerCss(hostileLayer, '.hero');
    expect(css).toContain('  color: #ffffff;');
    expect(css).toContain('  font-family: "\\3c /style>\\3c script>alert(1)\\3c /script>";');
    expect(css).toContain('  text-align: left;');
    expect(css).not.toContain('transform: translateX');
    expect(css).not.toContain('</style>');
    expect(css).not.toContain('<script>');
    expect(css).not.toContain('background:url');

    const htmlCss = textLayerHtmlCss(hostileLayer, 'Hero');
    expect(htmlCss.match(/<\/style>/gi)).toHaveLength(1);
    expect(htmlCss).not.toContain('<script>');
    expect(htmlCss).toContain('  color: #ffffff;');

    const html = textLayerHtml(hostileLayer, 'Hero');
    expect(html).not.toContain('background-image');
    expect(html).toContain('font-family: &quot;Inter; background: url(https://evil.example)&quot;;');
    // Unquoted `; background:` outside double-quoted strings must never appear in inline styles.
    const styleAttr = /style="([^"]+)"/.exec(html)?.[1] ?? '';
    const decodedStyle = styleAttr.replace(/&quot;/g, '"');
    expect(decodedStyle.replace(/"(?:\\.|[^"\\])*"/g, '""')).not.toContain('background');

    const svg = textLayerSvg(hostileLayer, 'Hero', 400, 200);
    expect(svg).toContain('fill="#ffffff"');
    expect(svg).not.toContain('background:url');
  });

  it('preserves real-world font stacks and CSS colors byte-identically', () => {
    const stacks = [
      '"Helvetica Neue", Arial, sans-serif',
      '"Times New Roman", serif',
      'Inter, system-ui, sans-serif',
      'Georgia, "Times New Roman", serif',
      '"JetBrains Mono", ui-monospace, monospace',
      '游ゴシック, sans-serif',
      'हिन्दी, sans-serif',
      '"ヒラギノ角ゴ ProN", sans-serif',
    ];
    const colors = ['#aabbcc', '#fff', 'rgba(12, 34, 56, 0.5)', 'hsl(210, 50%, 40%)', 'rebeccapurple'];

    for (const fontFamily of stacks) {
      for (const color of colors) {
        const css = textLayerCss({ ...text, fontFamily, color }, '.card');
        expect(css).toContain(`  color: ${color};`);
        expect(css).toContain(`  font-family: ${fontFamily};`);
      }
    }
  });
});
