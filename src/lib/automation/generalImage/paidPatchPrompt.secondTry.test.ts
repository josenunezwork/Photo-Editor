import { describe, expect, it } from 'vitest';
import { openAIPaidPatchPrompt, PAID_FRAME_EDGES, PAID_PATCH_PROMPT_LIMIT, PAID_SECOND_TRY_REASONS, paidPatchPrompt, type PaidFrameEdge, type PaidSecondTryReason } from './paidPatchPrompt';
import { paidRemovalBrief, secondTryLostNote, secondTryReasonOfLoss, secondTryReasonOfRefusal } from './paidRemovalBrief';

const SENTENCES: Readonly<Record<PaidSecondTryReason, string>> = {
  'still-there': ' An earlier try left it there; remove all of it.',
  'neighbour-changed': ' An earlier try changed other details; keep them.',
  'something-new': ' An earlier try drew something new; add nothing.',
  'tone-changed': ' An earlier try changed the tones; match them.',
  'shadow-left': ' An earlier try left a shadow; remove it too.',
};
/** What is left of each sentence where the whole of it does not fit. */
const SHORT: Readonly<Record<PaidSecondTryReason, string>> = {
  'still-there': ' Remove all of it.',
  'neighbour-changed': ' Keep all other details.',
  'something-new': ' Add nothing new.',
  'tone-changed': ' Match the tones.',
  'shadow-left': ' Remove its shadow too.',
};
/** The two phrases that only repeat what the rest of the request says; they give way first. */
const withoutFiller = (text: string) => text.replace(', together with any shadow', '').replace(' already visible around it', '');
const kept = (text: string) => /, leaving (.+?) untouched/u.exec(text)?.[1] ?? '';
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
      // Where all of it does not fit, only filler gives way: every name the first request said is still there.
      expect(withoutFiller(second.replace(SENTENCES[reason], ''))).toBe(withoutFiller(first));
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

  it('names every neighbour the first request named, beside a cut edge too', () => {
    const targets = ['white charging cable', 'red price sticker', 'plastic coffee cup', 'folded paper napkin'];
    const names = ['wristwatch', 'ceramic bowl', 'leather notebook', 'silver laptop', 'reading glasses', 'potted plant'];
    let cases = 0;
    for (const target of targets) for (let at = 0; at < names.length; at++) for (const count of [1, 2, 3]) for (const edges of [['bottom'], ['bottom', 'left']] as const) {
      const brief = paidRemovalBrief({ target, keep: Array.from({ length: count }, (_, i) => names[(at + i) % names.length]!) });
      const first = travel(brief, edges);
      cases++;
      for (const reason of PAID_SECOND_TRY_REASONS) {
        const second = travel(paidPatchPrompt(brief, { kind: 'remove', secondTry: reason }), edges);
        expect(kept(second), second).toBe(kept(first));
        expect(second.length).toBeLessThanOrEqual(PAID_PATCH_PROMPT_LIMIT);
        const said = [SENTENCES[reason], SHORT[reason]].filter(sentence => second.includes(sentence));
        expect(said, second).toHaveLength(1);
        expect(withoutFiller(second.replace(said[0]!, ''))).toBe(withoutFiller(first));
      }
    }
    expect(cases).toBe(144);
  });

  it('shortens the sentence, then drops it, before it touches what the first request said', () => {
    const seen = new Set<string>();
    for (let length = 1; length <= 120; length++) for (const reason of PAID_SECOND_TRY_REASONS) {
      // Nothing here is filler: the name is a shadow, and the surface says where it lies.
      const brief = `the cream panel around it continuing unbroken where the shadow on the wall was, and the ${'n'.repeat(length)} left intact`;
      const first = travel(brief, ['bottom']), second = travel(paidPatchPrompt(brief, { kind: 'remove', secondTry: reason }), ['bottom']);
      const form = second.includes(SENTENCES[reason]) ? SENTENCES[reason] : second.includes(SHORT[reason]) ? SHORT[reason] : '';
      seen.add(form === '' ? 'none' : form === SHORT[reason] ? 'short' : 'whole');
      expect(second.replace(form, '')).toBe(first);
      expect(second.length).toBeLessThanOrEqual(PAID_PATCH_PROMPT_LIMIT);
    }
    expect([...seen].sort()).toEqual(['none', 'short', 'whole']);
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
    for (const sentence of [...Object.values(SENTENCES), ...Object.values(SHORT)]) {
      expect(travel(`Remove the cable.${sentence}`)).not.toContain(sentence);
      expect(travel(`the surface continuing where the cable was${sentence}`)).not.toContain(sentence);
    }
  });
});

describe('the reason is the app’s own check result', () => {
  it('reads the service’s fixed refusal reasons', () => {
    expect(secondTryReasonOfRefusal('overlay-structure-changed', true, 'The result erased a neighbouring object in the marked area. [check collateral-object-erased: erased=1, kind=object]')).toBe('neighbour-changed');
    expect(secondTryReasonOfRefusal('overlay-structure-changed', true, 'Changed. [check hardware-inventory: unaudited=1, erased=2]')).toBe('neighbour-changed');
    expect(secondTryReasonOfRefusal('boundary-spill-rejected', true, 'This draft spilled across the area edge.')).toBe('neighbour-changed');
    expect(secondTryReasonOfRefusal('misaligned-candidate', false, 'The result could not match the surrounding tone. [check drift: driftSkipCode=2, limit=6]')).toBe('tone-changed');
    expect(secondTryReasonOfRefusal('protected-product-check-failed', true)).toBe('something-new');
    for (const unknown of [null, undefined, 'upstream-temporary', 'Remove the cable.']) expect(secondTryReasonOfRefusal(unknown, true)).toBeNull();
    // Where the service uses one reason for two faults, neither is claimed.
    for (const check of ['alignment-outside-mask', 'textured-residual', 'exterior-residual']) expect(secondTryReasonOfRefusal('misaligned-candidate', true, `Not in line. [check ${check}: residual=20]`)).toBeNull();
    expect(secondTryReasonOfRefusal('misaligned-candidate', true)).toBeNull();
    // Hardware the check could not read is no change it saw.
    expect(secondTryReasonOfRefusal('overlay-structure-changed', true, 'Changed. [check hardware-inventory: unaudited=3]')).toBeNull();
    // The engine's own colour refusal borrows the spill reason and gives no detail.
    expect(secondTryReasonOfRefusal('boundary-spill-rejected', true)).toBeNull();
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
    for (const [coverCheck, reason] of [['lettering-left', 'still-there'], ['covers-product', 'neighbour-changed'], ['detail-lost', 'neighbour-changed'], ['off-grid', null], ['seam', null]] as const) {
      expect(secondTryReasonOfLoss({ ...loss, coverCheck })).toBe(reason);
    }
  });

  it('tells the person what happened in different words for each reason, and that nothing more was sent', () => {
    const notes = [...PAID_SECOND_TRY_REASONS, null].map(reason => secondTryLostNote(reason));
    expect(new Set(notes).size).toBe(PAID_SECOND_TRY_REASONS.length + 1);
    for (const note of notes) expect(note).toMatch(/^The second paid try .+, so it was not used\. Nothing more was sent for this removal\.$/u);
    expect(secondTryLostNote('still-there', { charged: true })).toBe('The second paid try still showed what you asked to remove, so it was not used. It was charged. Nothing more was sent for this removal.');
    // A check's own plain line says more than "did not pass the checks".
    expect(secondTryLostNote(null, { charged: true, measured: 'The paid image left an edge, so it was not used.' })).toBe('The paid image left an edge, so it was not used. It was charged. That was the second try; nothing more was sent for this removal.');
  });
});
