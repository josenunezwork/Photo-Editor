import { describe, expect, it } from 'vitest';
import { createTextContent } from '@/model/Layer';
import { parseAgentTextContentUpdateV1, planAgentTextContentUpdateV1 } from './agentTextContentUpdate';

describe('content-only editable text proposals', () => {
  it('admits only exact observed handle and bounded replacement data', () => {
    expect(parseAgentTextContentUpdateV1({ layer: 'layer-1', content: 'New headline' })).toEqual({ layer: 'layer-1', content: 'New headline' });
    for (const extra of [{ fontSize: 20 }, { x: 1 }, { start: 0 }, { script: 'replace()' }]) {
      expect(parseAgentTextContentUpdateV1({ layer: 'layer-1', content: 'New headline', ...extra })).toBeNull();
    }
    expect(parseAgentTextContentUpdateV1({ layer: 'private-layer-id', content: 'New' })).toBeNull();
    expect(parseAgentTextContentUpdateV1({ layer: 'layer-1', content: 'x'.repeat(1025) })).toBeNull();
    expect(parseAgentTextContentUpdateV1({ layer: 'layer-1', content: ' \n ' })).toBeNull();
    let read = false;
    expect(parseAgentTextContentUpdateV1({ layer: 'layer-1', get content() { read = true; return 'New'; } })).toBeNull();
    expect(read).toBe(false);
  });

  it('keeps equivalent inherited and explicit effective typography and compatible paragraphs', () => {
    const base = createTextContent(600, 400);
    // The run restates the size the layer already inherits, so every character has one effective size.
    const text = { ...base, content: 'Old\nCopy', runs: [{ start: 0, end: 3, style: { fontSize: base.fontSize } }],
      paragraphs: [{ index: 1, style: { align: 'left' as const } }] };
    const planned = planAgentTextContentUpdateV1(text, 'New\nText');
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    expect(planned.text.content).toBe('New\nText');
    expect(planned.text.fontFamily).toBe(text.fontFamily);
    expect(planned.text.x).toBe(text.x);
    expect(text.content).toBe('Old\nCopy');
  });

  it('refuses mixed effective runs and incompatible paragraphs', () => {
    const text = { ...createTextContent(600, 400), content: 'Old copy', runs: [{ start: 0, end: 3, style: { color: '#000000' } }] };
    expect(planAgentTextContentUpdateV1(text, 'New copy')).toEqual({ ok: false, reason: 'ambiguous-formatting' });
    const paragraphs = { ...createTextContent(600, 400), content: 'Old\ncopy', paragraphs: [{ index: 1, style: { align: 'right' as const } }] };
    expect(planAgentTextContentUpdateV1(paragraphs, 'New\ncopy')).toEqual({ ok: false, reason: 'ambiguous-formatting' });
  });

  it('compares effective numeric weight instead of an overridden legacy bold flag', () => {
    const text = { ...createTextContent(600, 400), content: 'Old copy',
      runs: [{ start: 0, end: 3, style: { bold: false, fontWeight: 700 } }] };
    expect(planAgentTextContentUpdateV1(text, 'New copy').ok).toBe(true);
  });

  it('uses grapheme-safe canonical replacement and treats identical copy as no-op', () => {
    const text = { ...createTextContent(600, 400), content: 'A café 👩‍👩‍👦' };
    const planned = planAgentTextContentUpdateV1(text, 'A café 👩‍👩‍👧');
    expect(planned.ok && planned.text.content).toBe('A café 👩‍👩‍👧');
    expect(planAgentTextContentUpdateV1(text, text.content)).toEqual({ ok: true, text, unchanged: true });
  });
});
