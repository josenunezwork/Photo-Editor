import { describe, expect, it, vi } from 'vitest';
import { measureTextInkBounds } from '@/lib/text/text';
import { createTextContent } from '@/model/Layer';
import { inlineTextDraftBounds } from './inlineTextDraftBounds';

vi.mock('@/lib/text/text', () => ({ measureTextInkBounds: vi.fn() }));

describe('inline text action bounds', () => {
  const fallback = { x: 0, y: 0, w: 240, h: 55 };
  it('follows the current multiline and mixed-style draft without retaining placeholder bounds', () => {
    const text = { ...createTextContent(600, 400), content: 'Bold color\nTwo lines', runs: [{ start: 5, end: 10, style: { fontSize: 90 } }] };
    vi.mocked(measureTextInkBounds).mockReturnValue({ left: -2, top: 12, right: 332, bottom: 177 });
    expect(inlineTextDraftBounds(text, fallback)).toEqual({ x: -2, y: 12, w: 334, h: 165 });
    expect(measureTextInkBounds).toHaveBeenLastCalledWith(text);
  });
  it('keeps explicit box geometry and tolerates empty ink', () => {
    vi.mocked(measureTextInkBounds).mockReturnValue(null);
    const text = { ...createTextContent(600, 400), content: '' };
    expect(inlineTextDraftBounds(text, fallback)).toEqual(fallback);
    expect(inlineTextDraftBounds({ ...text, x: 10, y: 20, boxWidth: 300, boxHeight: 200 }, fallback))
      .toEqual({ x: 10, y: 20, w: 300, h: 200 });
  });
});
