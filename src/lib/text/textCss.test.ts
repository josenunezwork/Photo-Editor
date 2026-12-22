import { describe, expect, it } from 'vitest';

import type { TextContent } from '@/model/Layer';

import { textLayerHtml, textLayerHtmlCss, textLayerSvg } from './textCss';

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
  });
});
