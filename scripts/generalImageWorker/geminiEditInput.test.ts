import { describe, expect, it } from 'vitest';
import { paidPatchPrompt } from '@/lib/automation/generalImage/paidPatchPrompt';
import { geminiMaskFreeBrief } from './geminiEditInput';

const size = { width: 900, height: 900 };
const box = { x: 40, y: 380, width: 160, height: 140 };

describe('geminiMaskFreeBrief on a removal', () => {
  it('keeps the object named when the mask picture is dropped', () => {
    const brief = paidPatchPrompt('the surface continuing unbroken where the white ribbed cup was', { kind: 'remove', ...size });
    const sent = geminiMaskFreeBrief(brief, box, size.width, size.height)!;
    expect(sent).toContain('In the left part of Image 1, remove the white ribbed cup, together with any shadow. Fill the space');
    expect(sent).not.toMatch(/defect|mask|Image 2|marked/u);
  });

  it('still points at the place when no name is known', () => {
    const sent = geminiMaskFreeBrief(paidPatchPrompt('', { kind: 'remove', ...size }), box, size.width, size.height)!;
    expect(sent).toContain('On the single defect in the left part of Image 1, leaving every neighbouring object exactly as it is, remove that defect. Fill');
    expect(sent).not.toMatch(/mask|Image 2|marked/u);
  });
});
