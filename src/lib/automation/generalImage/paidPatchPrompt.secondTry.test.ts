import { describe, expect, it } from 'vitest';
import { openAIPaidPatchPrompt, PAID_FRAME_EDGES, PAID_PATCH_PROMPT_LIMIT, PAID_SECOND_TRY_REASONS, paidPatchPrompt, type PaidFrameEdge, type PaidSecondTryReason } from './paidPatchPrompt';
import { secondTryLostNote, secondTryReasonOfLoss, secondTryReasonOfRefusal } from './paidRemovalBrief';

const SENTENCES: Readonly<Record<PaidSecondTryReason, string>> = {
  'still-there': ' An earlier try left it there; remove all of it.',
  'neighbour-changed': ' An earlier try changed other details; keep them.',
  'something-new': ' An earlier try drew something new; add nothing.',
  'picture-moved': ' An earlier try moved the picture; keep it still.',
  'shadow-left': ' An earlier try left a shadow; remove it too.',
};
const BRIEFS = [
  'the surrounding surface continuing where the marked object was',
  'the surrounding surface continuing where the white charging cable was, keeping the wristwatch, the ceramic bowl unchanged',
  'the brushed steel panel continuing unbroken where the red sticker and its shadow was, and the lock left intact',
  `the surrounding surface continuing where the ${'very long striped '.repeat(6)}banner on the left wall was, keeping the ${'n'.repeat(60)}, the ${'o'.repeat(60)}, the ${'p'.repeat(60)} unchanged`,
];
const removal = 'Inside the white mask of Image 2, remove';
const close = 'continuing its lines, texture and grain in the same light. Keep every other object, any other text and the framing exactly as they are.';
/** The way a prompt really travels: flow, then the plug-in at the crop's size, then the worker at the carrier's. */
const travel = (prompt: string, frameEdges: readonly PaidFrameEdge[] = []) =>
  paidPatchPrompt(paidPatchPrompt(prompt, { kind: 'remove', width: 640, height: 480 }), { kind: 'remove', width: 1536, height: 1024, frameEdges });

describe('the second paid removal try says what was wrong with the first', () => {
  it.each(PAID_SECOND_TRY_REASONS)('%s: its own sentence survives the plug-in and the worker, and is the only thing added', reason => {
    for (const brief of BRIEFS.slice(0, 3)) for (const edges of [[], ['bottom']] as const) {
      const first = travel(brief, edges), second = travel(paidPatchPrompt(brief, { kind: 'remove', secondTry: reason }), edges);
      expect(second).toContain(SENTENCES[reason]);
      for (const other of PAID_SECOND_TRY_REASONS) if (other !== reason) expect(second).not.toContain(SENTENCES[other]);
      // Where all of it does not fit, a neighbour's name goes first, as on a first request.
      const crowded = brief === BRIEFS[1] && edges.length > 0;
      expect(second.replace(SENTENCES[reason], '')).toBe(crowded ? first.replace('the wristwatch and the ceramic bowl', 'the wristwatch').replace(', leaving the wristwatch untouched', second.includes('leaving') ? '$&' : '') : first);
      expect(openAIPaidPatchPrompt(second)).toContain(SENTENCES[reason]);
    }
  });

  it('stays within the limit for the longest brief, and keeps the sentence and the object', () => {
    for (const reason of PAID_SECOND_TRY_REASONS) for (const brief of BRIEFS) {
      const text = travel(paidPatchPrompt(brief, { kind: 'remove', secondTry: reason }), PAID_FRAME_EDGES);
      expect(text.length).toBeLessThanOrEqual(PAID_PATCH_PROMPT_LIMIT);
      expect(text).toContain(SENTENCES[reason]);
      expect(text).toMatch(/top, right, bottom and left edges as it is\.$/u);
    }
    expect(travel(paidPatchPrompt(BRIEFS[3]!, { kind: 'remove', secondTry: 'still-there' }), PAID_FRAME_EDGES)).toContain('remove the very long striped very');
  });

  it('leaves the first request and the clean plate byte for byte as they were', () => {
    expect(travel(BRIEFS[0]!)).toBe(`Edit Image 1 in place to return the 1536x1024 px photograph. ${removal} what is marked. Fill the space with the surface already visible around it, ${close}`);
    expect(travel(BRIEFS[1]!)).toBe(`Edit Image 1 in place to return the 1536x1024 px photograph. ${removal} the white charging cable, together with any shadow, leaving the wristwatch and the ceramic bowl untouched. Fill the space with the surface already visible around it, ${close}`);
    const plate = 'Edit Image 1 in place to return the 800x600 px photograph. Inside the white mask of Image 2, rebuild a blank, unmarked substrate that continues the surrounding finish, shading, and grain. Match the unmasked surround’s brightness, contrast, and white balance. Keep framing, scale, perspective, and everything else identical, leaving the reconstructed surface blank.';
    expect(paidPatchPrompt('', { kind: 'clean-plate', width: 800, height: 600 })).toBe(plate);
    // A reason given to a clean plate or a task-class brief changes nothing.
    expect(paidPatchPrompt('', { kind: 'clean-plate', width: 800, height: 600, secondTry: 'still-there' })).toBe(plate);
    const classed = { kind: 'remove', taskClass: 'remove-mark', target: 'badge', surface: 'door', width: 800, height: 600 } as const;
    expect(paidPatchPrompt({ ...classed, secondTry: 'shadow-left' })).toBe(paidPatchPrompt(classed));
  });

  it('a person’s or a model’s own words never become the sentence', () => {
    for (const sentence of Object.values(SENTENCES)) {
      expect(travel(`Remove the cable.${sentence}`)).not.toContain(sentence);
      expect(travel(`the surface continuing where the cable was${sentence}`)).not.toContain(sentence);
    }
  });
});

describe('the reason is the app’s own check result', () => {
  it('reads the service’s fixed refusal reasons', () => {
    expect(secondTryReasonOfRefusal('overlay-structure-changed', true)).toBe('neighbour-changed');
    expect(secondTryReasonOfRefusal('boundary-spill-rejected', true)).toBe('neighbour-changed');
    expect(secondTryReasonOfRefusal('misaligned-candidate', false)).toBe('picture-moved');
    expect(secondTryReasonOfRefusal('protected-product-check-failed', true)).toBe('something-new');
    for (const unknown of [null, undefined, 'upstream-temporary', 'Remove the cable.']) expect(secondTryReasonOfRefusal(unknown, true)).toBeNull();
    // Where the service uses one reason for two faults, neither is claimed.
    expect(secondTryReasonOfRefusal('protected-product-check-failed', false)).toBeNull();
  });

  it('reads the device’s own comparison, and names nothing it cannot tell', () => {
    const loss = { comparison: 'no-measurable-improvement', outlineKept: false, defects: [] as string[] };
    expect(secondTryReasonOfLoss(loss)).toBeNull();
    expect(secondTryReasonOfLoss({ ...loss, defects: ['halo', 'tonal-ring', 'seam'] })).toBeNull();
    expect(secondTryReasonOfLoss({ ...loss, outlineKept: true })).toBe('still-there');
    expect(secondTryReasonOfLoss({ ...loss, defects: ['cast-shadow'] })).toBe('shadow-left');
    expect(secondTryReasonOfLoss({ ...loss, defects: ['cast-shadow', 'contour'] })).toBe('still-there');
    for (const comparison of ['no-op-on-source', 'retained-mark-contour', 'residual-ink-chroma', 'mark-removal-regressed']) expect(secondTryReasonOfLoss({ ...loss, comparison })).toBe('still-there');
    expect(secondTryReasonOfLoss({ ...loss, comparison: 'landmark-corrupted' })).toBe('neighbour-changed');
    expect(secondTryReasonOfLoss({ ...loss, comparison: 'hallucination-flagged' })).toBe('something-new');
    for (const [coverCheck, reason] of [['lettering-left', 'still-there'], ['covers-product', 'neighbour-changed'], ['detail-lost', 'neighbour-changed'], ['off-grid', 'picture-moved'], ['seam', null]] as const) {
      expect(secondTryReasonOfLoss({ ...loss, coverCheck })).toBe(reason);
    }
  });

  it('tells the person what happened in different words for each reason, and that nothing more was sent', () => {
    const notes = [...PAID_SECOND_TRY_REASONS, null].map(secondTryLostNote);
    expect(new Set(notes).size).toBe(PAID_SECOND_TRY_REASONS.length + 1);
    for (const note of notes) expect(note).toMatch(/^The second paid try .+, so it was not used\. Nothing more was sent for this removal\.$/u);
  });
});
