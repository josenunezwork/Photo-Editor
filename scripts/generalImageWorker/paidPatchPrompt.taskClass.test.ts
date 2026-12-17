import { describe, expect, it } from 'vitest';
import { detectPaidPatchKind, paidPatchPrompt } from './paidPatchPrompt';

const SIZE = { width: 1024, height: 1024 } as const;
const MAILBOX_WORDS = /\b(?:locks?|labels?|hardware|rails|bevels|lettering|panel)\b/iu;

describe('task-class paid prompts', () => {
  it.each([
    ['remove-mark', { target: 'sticker', surface: 'cardboard lid', preserve: 'the lid seam' }],
    ['remove-object', { target: 'cable', surface: 'wood grain', preserve: 'the bowl beside it' }],
    ['remove-text', { target: 'printed caption', surface: 'painted metal', preserve: 'the door edge' }],
    ['repair-damage', { target: 'torn corner', surface: 'leather', preserve: 'the stitching' }],
    ['clean-plate', { target: 'marking', surface: 'matte enamel', preserve: 'the screw heads' }],
  ] as const)('%s builds a short positive prompt from its fields', (taskClass, fields) => {
    const prompt = paidPatchPrompt({ taskClass, ...fields, ...SIZE });
    expect(prompt).toMatchSnapshot();
    expect(prompt.length).toBeLessThanOrEqual(480);
    expect(prompt).toContain(fields.target);
    expect(prompt).toContain(fields.surface);
    expect(prompt).toContain(fields.preserve);
    expect(prompt).toMatch(taskClass === 'clean-plate' ? /everything else identical, leaving the reconstructed surface blank\.$/u : /everything else identical\.$/u);
    expect(prompt).not.toMatch(MAILBOX_WORDS);
    // The compiled brief survives the carrier re-framing the worker applies.
    expect(paidPatchPrompt(prompt, { width: 1152, height: 928 })).toBe(paidPatchPrompt({ taskClass, ...fields, width: 1152, height: 928 }));
    expect(detectPaidPatchKind(prompt)).toBe(taskClass === 'clean-plate' ? 'clean-plate' : taskClass === 'repair-damage' ? 'surgical-repair' : 'remove');
  });

  it('carries no mailbox vocabulary by default for a bare remove', () => {
    expect(paidPatchPrompt({ kind: 'remove', ...SIZE })).not.toMatch(MAILBOX_WORDS);
  });

  it.each([
    'surrounding surface texture with no trace of Dark, blotchy inpainting residue remains on the cardboard',
    'Patched cable area is filled with a flat dark-brown stippled texture that does not match the wood grain',
    'Continue the wood grain. LaMa left a smear along the seam.',
    'surrounding surface texture with no trace of the LaMa smear',
  ])('never lets draft-defect prose reach the prompt: %s', note => {
    for (const prompt of [
      paidPatchPrompt(note, { kind: 'remove', ...SIZE }),
      paidPatchPrompt({ taskClass: 'remove-object', target: 'cable', surface: note, ...SIZE }),
      paidPatchPrompt({ taskClass: 'remove-object', target: note, surface: 'wood', ...SIZE }),
    ]) {
      expect(prompt).not.toMatch(/residue|smear|lama|inpaint|stippl|blotch|patched|no trace/iu);
    }
  });

  // Live check 10: the flow's removal detail names the grounded target only inside "no trace of ...". Stripping that clause
  // as draft prose left "remove what is marked"; mask-free, the image model then kept the cable on 3 of 3 calls.
  it.each([
    ['surrounding surface texture with no trace of the white charging cable and plugs', 'the white charging cable and plugs'],
    ['surrounding surface texture with no trace of the red SALE sticker', 'the red SALE sticker'],
  ])('keeps the named target of a removal detail, worded positively: %s', (detail, target) => {
    const prompt = paidPatchPrompt(detail, { kind: 'remove', ...SIZE });
    expect(prompt).toContain(`remove ${target}, together with any shadow. Fill the space with the surface already visible around it,`);
    expect(prompt).not.toMatch(/no trace/iu);
    expect(paidPatchPrompt(prompt, { width: 1152, height: 928 })).toBe(paidPatchPrompt(detail, { kind: 'remove', width: 1152, height: 928 }));
  });

  it('drops a finding sentence in the target slot rather than pasting it as a noun', () => {
    const prompt = paidPatchPrompt('surrounding surface texture with no trace of The white cable is still visible near the bowl', { kind: 'remove', ...SIZE });
    expect(prompt).not.toMatch(/cable|still|near the bowl|no trace/iu);
  });
});
