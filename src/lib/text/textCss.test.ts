import { describe, expect, it } from 'vitest';

import type { TextContent } from '@/model/Layer';

import { textLayerCss, textLayerHtml, textLayerHtmlCss, textLayerSvg } from './textCss';

const text: TextContent = {
  align: 'center', bold: true, color: '#aabbcc', content: '<Go & win>', fontFamily: 'A "quoted" font', fontSize: 48.25,
  italic: false, letterSpacing: 1.5, lineHeight: 1.15, x: 12.345, y: 67.891,
};

// Text and font names can come from an opened project or PSD, and this markup is pasted into web pages.
describe('copied text markup', () => {
  it('escapes HTML text', () => {
    expect(textLayerHtml(text, 'Hero')).toBe('<div class="hero">&lt;Go &amp; win&gt;</div>');
    expect(textLayerHtmlCss(text, 'Hero')).toContain('<div class="hero">&lt;Go &amp; win&gt;</div>');
  });

  it('escapes SVG text and font attributes', () => {
    const svg = textLayerSvg(text, 'Hero', 100, 50);
    expect(svg).toContain('font-family="A &quot;quoted&quot; font"');
    expect(svg).toContain('&lt;Go &amp; win&gt;');
    expect(svg).not.toContain('direction="rtl"');
  });

  it('emits rtl direction and flipped text-anchor for right-to-left paragraphs without touching LTR output', () => {
    const rtlLeft: TextContent = { ...text, align: 'left', content: 'שלום, עולם!' };
    expect(textLayerCss(rtlLeft, '.hero')).toContain('  direction: rtl;');
    expect(textLayerCss(text, '.hero')).not.toContain('direction:');

    const leftSvg = textLayerSvg(rtlLeft, 'Hero', 300, 100);
    expect(leftSvg).toContain('direction="rtl" text-anchor="end"');
    expect(textLayerSvg({ ...rtlLeft, align: 'right' }, 'Hero', 300, 100)).toContain('direction="rtl" text-anchor="start"');
    expect(textLayerSvg({ ...rtlLeft, align: 'center' }, 'Hero', 300, 100)).toContain('direction="rtl" text-anchor="middle"');

    const mixedSvg = textLayerSvg({ ...text, align: 'left', content: 'Hello\nשלום, עולם!' }, 'Hero', 300, 120);
    expect(mixedSvg).not.toContain('<text class="hero" x="12.35" y="67.89" dominant-baseline="text-before-edge" fill="#aabbcc" font-family="A &quot;quoted&quot; font" font-size="48.25" font-weight="700" font-stretch="100%" font-style="normal" letter-spacing="1.5" direction="rtl"');
    expect(mixedSvg).toContain('direction="rtl" unicode-bidi="isolate" text-anchor="end">שלום, עולם!</tspan>');

    // Wrapped RTL SVG lines drop the trailing wrap separator (uniform and mixed-style) so left/center lines stay flush.
    const wrappedRtl: TextContent = { ...text, align: 'left', boxWidth: 180, fontSize: 20, letterSpacing: 0, x: 20, y: 10, content: 'מבצע 20% הנחה (היום בלבד).' };
    expect(textLayerSvg(wrappedRtl, 'Hero', 300, 120)).not.toContain(' </tspan>');
    const wrappedMixedRtl: TextContent = { ...wrappedRtl, runs: [{ start: 0, end: 4, style: { bold: true } }] };
    expect(textLayerSvg(wrappedMixedRtl, 'Hero', 300, 120)).not.toContain(' </tspan>');

    // Justified RTL anchors to the right edge of the box (`start` under `direction="rtl"`).
    const justifiedRtlSvg = textLayerSvg({ ...wrappedRtl, align: 'justify', boxWidth: 400 }, 'Hero', 440, 120);
    expect(justifiedRtlSvg).toContain('x="420"');
    expect(justifiedRtlSvg).toContain('direction="rtl" text-anchor="start"');

    // Blank lines inside RTL SVG handoff accumulate dy into the next non-empty line rather than collapsing.
    const blankLineRtlSvg = textLayerSvg({ ...rtlLeft, fontSize: 20, lineHeight: 1.25, letterSpacing: 0, x: 20, y: 10, content: 'שלום, עולם!\n\nעוד שורה!' }, 'Hero', 300, 140);
    expect(blankLineRtlSvg).toContain('<tspan x="20" dy="0">שלום, עולם!</tspan><tspan x="20" dy="50px">עוד שורה!</tspan>');
    expect(blankLineRtlSvg).not.toContain('></tspan>');

    // Mixed-direction paragraphs emit `<p>` elements with per-paragraph `direction`; uniform RTL stays a flat `<div>`.
    expect(textLayerHtml(rtlLeft, 'Hero')).toBe('<div class="hero">שלום, עולם!</div>');
    expect(textLayerHtml({ ...text, align: 'left', content: 'Summer sale! 20%\nשלום, עולם!' }, 'Hero'))
      .toBe('<div class="hero"><p>Summer sale! 20%</p>\n<p style="direction: rtl;">שלום, עולם!</p></div>');
    expect(textLayerHtml({ ...text, align: 'left', content: 'שלום, עולם!\nSummer sale! 20%' }, 'Hero'))
      .toBe('<div class="hero"><p>שלום, עולם!</p>\n<p style="direction: ltr;">Summer sale! 20%</p></div>');
  });
});
