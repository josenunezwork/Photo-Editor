import { describe, expect, it } from 'vitest';
import { creativeAssignmentBriefFixtureV1, creativeAssignmentGraphFixtureV1, creativeAssignmentRegionFixtureV1 } from './assignmentFixtures';
import { resolveAskBackReferenceV1 } from './backReference';
import { NO_JPEG_SQUARES_COPY, withMeasuredJpegRepair } from './photoJpegCheck';
import { describeAlreadySatisfiedReplyV1, describeCreativeAssignmentDraftReplyV1 } from './replyLine';

type Case = readonly [text: string, earlier: readonly string[], expected: string];

const CASES: readonly Case[] = [
  // Resolved
  ['again', ['make it warmer'], 'make it warmer'],
  ['the other side', ['darken the left side'], 'only the right side'],
  ['less blur', ['blur the background'], 'less'],
  ['a bit less blurry', ['blur the background'], 'a bit less'],
  ['a touch less blur', ['blur the background'], 'a touch less'],
  ['way more blur', ['blur the background'], 'way more'],
  ['much less blur', ['less', 'blur the background'], 'much less'],
  ['a lot more blur', ['a bit less', 'soften the background'], 'a lot more'],
  ['now the same for the right side', ['darken the left side'], 'darken the right side'],
  ['now the same for the lower half', ['darken the upper half'], 'darken the lower half'],
  ['and do the same thing on the top half too', ['brighter on the bottom'], 'brighter on the top'],
  ['then the same to the bottom part', ['darken the left side'], 'darken the bottom side'],
  ['and the right side too', ['darken the left side'], 'darken the right side'],
  ['now the same for the right side', ['only the left side', 'make it warmer'], 'make it warmer on the right side'],
  ['now the same for the left side', ['only the right side', 'darken the left side'], 'darken the left side'],
  ['the other side too', ['only the right side', 'darken the left side'], 'darken the left side'],
  ['now the same for the right side', ['undo that and darken the left side'], 'darken the right side'],
  ['undo that but keep the crop', ['warmer and crop it square'], 'undo that and crop it square'],
  ['undo that and keep the crop', ['warmer and crop it square'], 'undo that and crop it square'],
  ['undo that but keep the square crop', ['warmer and crop it square'], 'undo that and crop it square'],
  ['undo everything but keep the cropping', ['warmer and crop it square'], 'undo that and crop it square'],
  ['only the warm part', ['warmer and crop it square'], 'undo that and warmer'],
  ['undo that but keep the warmth', ['warmer and crop it square'], 'undo that and warmer'],
  ['only the cooler part', ['cooler, and a bit more contrast'], 'undo that and cooler'],
  ['only the cool part', ['cooler, and a bit more contrast'], 'undo that and cooler'],
  ['just the contrast part', ['cooler, and a bit more contrast'], 'undo that and a bit more contrast'],
  ['keep only the cropped part', ['warmer and crop it square'], 'undo that and crop it square'],
  ['only the black and white part', ['black and white and crop it square'], 'undo that and black and white'],
  // Unchanged
  ['less blur', ['make it warmer'], 'less blur'],
  ['less blur', ['make it warmer', 'blur the background'], 'less blur'],
  ['less blur', [], 'less blur'],
  ['now the same for the right side', ['make it warmer'], 'now the same for the right side'],
  ['now the same for the right side', [], 'now the same for the right side'],
  ['now the same for the top', ['darken the left side and brighten the right side'], 'now the same for the top'],
  ['the other side', ['darken the left side and brighten the right side'], 'the other side'],
  ['and the right side too', ['make it warmer'], 'and the right side too'],
  ['only the left side', ['make it warmer'], 'only the left side'],
  ['only the left part', ['darken the left side and make it warmer'], 'only the left part'],
  ['keep only the product', ['brighten the product and make it warmer'], 'keep only the product'],
  ['keep only the mug', ['brighten the mug and make it warmer'], 'keep only the mug'],
  ['crop the right side', ['darken the left side'], 'crop the right side'],
  ['darken the right side too', ['darken the left side'], 'darken the right side too'],
  ['undo that but keep the crop', ['crop it square'], 'undo that but keep the crop'],
  ['only the more part', ['more contrast and more vibrance'], 'only the more part'],
  ['only the crop part', ['undo that and crop it square'], 'only the crop part'],
  ['only the warmer part', ['warmer and more contrast, but keep the label'], 'undo that and warmer'],
  ['only the warmer part', ['warmer and more contrast, not the background'], 'only the warmer part'],
];

describe('resolveAskBackReferenceV1', () => {
  it.each(CASES)('%s', (text, earlier, expected) => {
    expect(resolveAskBackReferenceV1(text, earlier)).toBe(expected);
  });

  it('leaves keep-part follow-ups unchanged after Keep (unkeptCount === 0)', () => {
    expect(resolveAskBackReferenceV1('only the cooler part', ['cooler, and a bit more contrast'], { unkeptCount: 0 }))
      .toBe('only the cooler part');
    expect(resolveAskBackReferenceV1('undo that but keep the cooler', ['cooler, and a bit more contrast'], { unkeptCount: 0 }))
      .toBe('undo that but keep the cooler');
  });

  it('keeps single-intent shadow-guard helpers out of the reply for "undo that and cooler"', () => {
    const base = { ...creativeAssignmentGraphFixtureV1(), regions: [] };
    const before = {
      ...base,
      operations: [
        { kind: 'brightness-contrast' as const, instanceId: 'bc-1', scope: { kind: 'whole-photo' as const }, brightnessPermille: 0, contrastPermille: 30 },
        { kind: 'temperature' as const, instanceId: 't-1', scope: { kind: 'whole-photo' as const }, temperaturePermille: -200, tintPermille: 0 },
      ],
    };
    const after = {
      ...base,
      operations: [
        { kind: 'brightness-contrast' as const, instanceId: 'bc-1', scope: { kind: 'whole-photo' as const }, brightnessPermille: -8, contrastPermille: -12 },
        { kind: 'temperature' as const, instanceId: 't-1', scope: { kind: 'whole-photo' as const }, temperaturePermille: -400, tintPermille: 0 },
      ],
    };
    const reply = describeCreativeAssignmentDraftReplyV1({ text: 'undo that and cooler', before, after });
    expect(reply?.text).toBe('Cooler, −40%');
  });

  it('names the smaller px cleanly when reducing background blur', () => {
    const region = { ...creativeAssignmentRegionFixtureV1(), regionId: 'bg-1', provenance: 'local-match' as const };
    const base = { ...creativeAssignmentGraphFixtureV1(), regions: [region] };
    const before = {
      ...base,
      operations: [{ kind: 'gaussian-blur' as const, instanceId: 'b-1', scope: { kind: 'region' as const, regionId: 'bg-1' }, stdDevMilliPixels: 9600 }],
    };
    const after = {
      ...base,
      operations: [{ kind: 'gaussian-blur' as const, instanceId: 'b-1', scope: { kind: 'region' as const, regionId: 'bg-1' }, stdDevMilliPixels: 6400 }],
    };
    const targetForRegion = () => 'background' as const;
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'less', before, after, targetForRegion })?.text)
      .toBe('Less blur on the background (6.4 px).');
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'a touch less', before, after, targetForRegion })?.text)
      .toBe('A little less blur on the background (6.4 px).');
  });

  it('describes JPEG square repair cleanly across blocks wording, clean photos, compound requests, and follow-ups', () => {
    const base = { ...creativeAssignmentGraphFixtureV1(), regions: [], operations: [] };
    const denoise500 = {
      ...base,
      operations: [{ kind: 'denoise' as const, instanceId: 'd-1', scope: { kind: 'whole-photo' as const }, denoisePermille: 500 }],
    };
    const denoise750 = {
      ...base,
      operations: [{ kind: 'denoise' as const, instanceId: 'd-1', scope: { kind: 'whole-photo' as const }, denoisePermille: 750 }],
    };
    const denoise375 = {
      ...base,
      operations: [{ kind: 'denoise' as const, instanceId: 'd-1', scope: { kind: 'whole-photo' as const }, denoisePermille: 375 }],
    };
    const compound = {
      ...base,
      operations: [
        { kind: 'exposure' as const, instanceId: 'e-1', scope: { kind: 'whole-photo' as const }, exposureMilliEv: 450 },
        { kind: 'denoise' as const, instanceId: 'd-1', scope: { kind: 'whole-photo' as const }, denoisePermille: 500 },
      ],
    };

    // "blocks" is never rewritten to "blacks".
    for (const phrase of ['remove the jpeg blocks', 'fix the jpeg blocks', 'compression blocks', 'jpeg blocks']) {
      expect(describeCreativeAssignmentDraftReplyV1({ text: phrase, before: base, after: denoise500, jpegGridDetected: true })?.text, phrase)
        .toBe('Cleaned up JPEG squares');
    }
    // Clean photo does not falsely claim JPEG squares were cleaned, and follow-ups do not repeat the notice.
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'remove the jpeg artifacts', before: base, after: denoise500, jpegGridDetected: false })?.text)
      .toBe('No JPEG squares found; reduced noise, 50%');
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'more', before: denoise500, after: denoise750, jpegRepairDraft: true, jpegGridDetected: false })?.text)
      .toBe('Reduced noise, 75%');
    // Compound request names JPEG cleanup alongside brightness.
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'remove the jpeg artifacts and make it brighter', before: base, after: compound, jpegGridDetected: true })?.text)
      .toBe('Brighter and cleaned up JPEG squares');
    // Follow-ups carry the JPEG cleanup wording across turns on the same draft.
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'more', before: denoise500, after: denoise750, jpegRepairDraft: true, jpegGridDetected: true })?.text)
      .toBe('Cleaned up JPEG squares, 75%');
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'a bit less', before: denoise500, after: denoise375, jpegRepairDraft: true, jpegGridDetected: true })?.text)
      .toBe('A little less JPEG cleanup');
  });

  it('leaves clean photos untouched with a plain reply when only JPEG cleanup was asked', async () => {
    const base = { ...creativeAssignmentGraphFixtureV1(), regions: [], operations: [] };
    const denoiseOp = { kind: 'denoise' as const, instanceId: 'd-1', scope: { kind: 'whole-photo' as const }, denoisePermille: 500 };
    const exposureOp = { kind: 'exposure' as const, instanceId: 'e-1', scope: { kind: 'whole-photo' as const }, exposureMilliEv: 450 };
    const makeClause = (clauseId: string, wording: string, operation: typeof denoiseOp | typeof exposureOp) => ({
      clauseId,
      wording,
      required: true,
      acceptanceMethod: 'mechanical' as const,
      operation: operation.kind === 'denoise'
        ? { kind: 'denoise' as const, denoisePermille: operation.denoisePermille }
        : { kind: 'exposure' as const, exposureMilliEv: operation.exposureMilliEv },
      scope: { kind: 'whole-photo' as const },
      support: 'executable' as const,
      assessment: 'unattempted' as const,
      dependsOn: [],
      conflictsWith: [],
    });

    const cleanRead = {
      graph: { ...base, operations: [denoiseOp] },
      brief: { ...creativeAssignmentBriefFixtureV1(), clauses: [makeClause('c-1', 'remove the jpeg artifacts', denoiseOp)] },
      submittedClauseIds: ['c-1'],
    };
    const cleanOut = await withMeasuredJpegRepair(cleanRead, base, 'remove the jpeg artifacts', async () => false);
    expect(cleanOut.interpreted.graph.operations).toEqual([]);
    expect(cleanOut.interpreted.brief.clauses[0]?.support).toBe('already-satisfied');
    expect(describeAlreadySatisfiedReplyV1('remove the jpeg artifacts')?.text).toBe(NO_JPEG_SQUARES_COPY);

    const compoundRead = {
      graph: { ...base, operations: [exposureOp, denoiseOp] },
      brief: {
        ...creativeAssignmentBriefFixtureV1(),
        clauses: [makeClause('c-1', 'remove the jpeg artifacts', denoiseOp), makeClause('c-2', 'make it brighter', exposureOp)],
      },
      submittedClauseIds: ['c-1', 'c-2'],
    };
    const compoundOut = await withMeasuredJpegRepair(compoundRead, base, 'remove the jpeg artifacts and make it brighter', async () => false);
    expect(compoundOut.interpreted.graph.operations).toEqual([exposureOp]);
    expect(compoundOut.skippedWordings).toEqual(['remove the jpeg artifacts']);

    const noiseRead = {
      graph: { ...base, operations: [denoiseOp] },
      brief: { ...creativeAssignmentBriefFixtureV1(), clauses: [makeClause('c-1', 'remove the noise', denoiseOp)] },
      submittedClauseIds: ['c-1'],
    };
    const noiseOut = await withMeasuredJpegRepair(noiseRead, base, 'remove the noise', async () => false);
    expect(noiseOut.interpreted.graph.operations).toEqual([denoiseOp]);
    expect(noiseOut.jpegMode).toBe(false);

    // Plain grain phrasing and compound JPEG + noise requests must clear JPEG-only mode so NLM denoise runs.
    const grainyRead = {
      graph: { ...base, operations: [denoiseOp] },
      brief: { ...creativeAssignmentBriefFixtureV1(), clauses: [makeClause('c-1', 'make it less grainy', denoiseOp)] },
      submittedClauseIds: ['c-1'],
    };
    expect((await withMeasuredJpegRepair(grainyRead, base, 'make it less grainy', async () => false)).jpegMode).toBe(false);

    const bothRead = {
      graph: { ...base, operations: [denoiseOp] },
      brief: {
        ...creativeAssignmentBriefFixtureV1(),
        clauses: [makeClause('c-1', 'remove the jpeg artifacts', denoiseOp), makeClause('c-2', 'remove the noise', denoiseOp)],
      },
      submittedClauseIds: ['c-1', 'c-2'],
    };
    expect((await withMeasuredJpegRepair(bothRead, base, 'remove the jpeg artifacts and remove the noise', async () => false)).jpegMode).toBe(false);

    // Follow-ups on an open JPEG draft preserve its mode (jpegMode: null).
    const moreOp = { ...denoiseOp, denoisePermille: 750 };
    const followRead = {
      graph: { ...base, operations: [moreOp] },
      brief: { ...creativeAssignmentBriefFixtureV1(), clauses: [makeClause('c-2', 'more', moreOp)] },
      submittedClauseIds: ['c-2'],
    };
    expect((await withMeasuredJpegRepair(followRead, { ...base, operations: [denoiseOp] }, 'more', async () => true)).jpegMode).toBeNull();
  });
});

describe('words that go back further than one step', () => {
  it.each(['start over', 'reset', 'undo everything', 'go back to the first one'])('leaves "%s" to Ask, which goes back to what is kept or to the first draft', words => {
    expect(resolveAskBackReferenceV1(words, ['brighter', 'Make it warmer'], { unkeptCount: 2 })).toBe(words);
  });
  it('still reads an everyday take-back as one step', () => {
    expect(resolveAskBackReferenceV1('no wait, change it back', ['brighter'], { unkeptCount: 1 })).toBe('undo that');
  });
});
