import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTextContent, resolveRunStyle } from '@/model/Layer';
import { applyTextCanvasFont } from '@/lib/text/text';
import { agentTextContentFitsV1 } from './agentTextContentUpdateExecution';

function canvas(rejectSmallCaps: boolean) {
  let acceptedFont = '10px sans-serif';
  const requests: string[] = [];
  const context = {
    get font() { return acceptedFont; },
    set font(value: string) {
      requests.push(value);
      if (!rejectSmallCaps || !value.includes('small-caps')) acceptedFont = value;
    },
    textAlign: 'left', textBaseline: 'alphabetic',
    measureText(value: string) {
      const size = Number(/([0-9]+)px/u.exec(acceptedFont)?.[1] ?? 10);
      return { width: value.length * size, actualBoundingBoxLeft: 0, actualBoundingBoxRight: value.length * size,
        actualBoundingBoxAscent: size * 0.8, actualBoundingBoxDescent: size * 0.2,
        fontBoundingBoxAscent: size * 0.8, fontBoundingBoxDescent: size * 0.2 };
    },
  };
  const check = vi.fn(() => true);
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }), fonts: { status: 'loaded', check } });
  return { context, requests, check };
}

afterEach(() => vi.unstubAllGlobals());

describe('existing text fit uses native renderer font fallback', () => {
  it('refuses overflow under the full-size fallback instead of measuring the previous font', () => {
    const native = canvas(true);
    const text = { ...createTextContent(80, 200), x: 0, y: 0, content: 'Wide', fontSize: 40, caps: 'small' as const };
    expect(agentTextContentFitsV1(text, 80, 200)).toBe('text-does-not-fit');
    expect(native.requests.some(font => font.includes('small-caps'))).toBe(true);
    expect(native.context.font).toContain('40px');
    expect(native.context.font).not.toContain('small-caps');
    expect(native.check).toHaveBeenCalledWith(native.context.font, text.content);
    expect(text.fontSize).toBe(40);
  });

  it('admits the same plain fallback when the unchanged geometry fits', () => {
    canvas(true);
    const text = { ...createTextContent(300, 200), x: 10, y: 10, content: 'Wide', fontSize: 40, caps: 'small' as const };
    expect(agentTextContentFitsV1(text, 300, 200)).toBe('fits');
    expect(text.caps).toBe('small');
  });

  it('retains small-caps when Canvas accepts the shorthand', () => {
    const native = canvas(false);
    const text = { ...createTextContent(300, 200), caps: 'small' as const };
    applyTextCanvasFont(native.context, resolveRunStyle(text, undefined));
    expect(native.context.font).toContain('small-caps');
  });
});
