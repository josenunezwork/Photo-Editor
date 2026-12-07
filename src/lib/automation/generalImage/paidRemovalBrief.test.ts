import { describe, expect, it } from 'vitest';
import type { LayerProgramWirePart } from './layerProgramContract';
import { paidPatchPrompt } from './paidPatchPrompt';
import { PAID_REMOVAL_BRIEF_MAX_CHARS, paidRemovalBrief, paidRemovalBriefFields } from './paidRemovalBrief';

const working = { width: 1536, height: 1024 };
const box = (x0: number, y0: number, x1: number, y1: number) => ({
  left: Math.round(x0 / working.width * 10_000), top: Math.round(y0 / working.height * 10_000),
  right: Math.round(x1 / working.width * 10_000), bottom: Math.round(y1 / working.height * 10_000),
});
const part = (id: string, kind: string, label: string, b: ReturnType<typeof box>, reliable = true): LayerProgramWirePart =>
  ({ id, kind, label, box: b, reliable });
const parts = [
  part('cable', 'custom', 'White charging cable', box(630, 0, 1505, 690)),
  part('watch', 'product', 'the wristwatch', box(400, 300, 760, 1024)),
  part('bowl', 'custom', 'ceramic bowl!', box(1150, 0, 1536, 160)),
  part('lamp', 'custom', 'lamp', box(0, 0, 60, 60)),
  part('ghost', 'custom', 'unsure thing', box(700, 200, 900, 400), false),
  part('sticker', 'mark', 'red sticker', box(900, 300, 950, 350)),
  part('whole-photo', 'backdrop', 'Whole photo', box(0, 0, 1536, 1024)),
];
const roi = { x: 600, y: 0, width: 936, height: 720 };

describe('paid removal brief', () => {
  it('names the target and the reliable neighbours the crop shows, never the reviewer sentence', () => {
    const fields = paidRemovalBriefFields({ where: { part: 'cable' }, parts, roi, working });
    expect(fields).toEqual({ target: 'white charging cable', keep: ['wristwatch', 'ceramic bowl'] });
    // A keep-list that does not fit the slot budget is dropped whole, never cut mid-phrase.
    expect(paidRemovalBrief(fields)).toBe('the surface continuing unbroken where the white charging cable was, and the wristwatch left intact');
    expect(paidRemovalBrief({ target: 'cable', keep: ['watch', 'bowl'] })).toBe('the surface continuing unbroken where the cable was, and the watch and the bowl left intact');
    expect(paidRemovalBrief({ target: 'cable', keep: ['watch', 'bowl', 'long wooden dresser drawer'] })).toBe('the surface continuing unbroken where the cable was, and the watch and the bowl left intact');
  });

  it('is the same words on every run for the same scene and zone', () => {
    const once = paidRemovalBrief(paidRemovalBriefFields({ where: { union: [{ part: 'cable' }] }, parts, roi, working }));
    const again = paidRemovalBrief(paidRemovalBriefFields({ where: { minus: [{ part: 'cable' }, { part: 'bowl' }] }, parts: [...parts].reverse(), roi, working }));
    expect(again).toBe(once);
    expect(paidRemovalBrief({ target: 'marked object', keep: [] })).toBe('the surface continuing unbroken where the marked object was');
  });

  it('falls back to a generic target and caps the keep-list at three', () => {
    const many = [1, 2, 3, 4].map(n => part(`p${String(n)}`, 'product', `item ${String(n)}`, box(600 + n, 0, 700 + n * 10, 100)));
    const fields = paidRemovalBriefFields({ where: { part: 'missing' }, parts: many, roi, working });
    expect(fields.target).toBe('marked object');
    expect(fields.keep).toHaveLength(3);
  });

  it('reaches the provider brief whole, as one clause of the remove template, even with every frame edge named', () => {
    const detail = paidRemovalBrief(paidRemovalBriefFields({ where: { part: 'cable' }, parts, roi, working }));
    const longest = 'x'.repeat(PAID_REMOVAL_BRIEF_MAX_CHARS);
    for (const text of [detail, longest]) {
      const prompt = paidPatchPrompt(text, { kind: 'remove', width: 1024, height: 1024, frameEdges: ['top', 'right'] });
      expect(prompt).toContain(`continue the surrounding surface, with ${text}. Match`);
    }
    expect(paidPatchPrompt(longest, { kind: 'remove', width: 1024, height: 1024, frameEdges: ['top', 'right', 'bottom', 'left'] })).toContain(longest);
    expect(paidRemovalBrief({ target: 'y'.repeat(60), keep: [] })).toBe('the surface continuing unbroken where the marked object was');
  });
});
