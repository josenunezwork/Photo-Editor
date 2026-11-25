import { describe, expect, it } from 'vitest';
import {
  GENERAL_IMAGE_OPERATION_COVERAGE_FAMILY,
  GENERAL_IMAGE_OPERATIONS,
  GENERAL_IMAGE_TYPED_FAMILY_ALLOWLIST,
  generalImageAdmissibleOperationKinds,
  generalImageGoalTypedCoverageFamilies,
  generalImageOperationAllowedForGoal,
  generalImageOperationPlanSchema,
  generalImageOperationReplyAllowed,
  generalImageSceneAllowlist,
  generalImageTypedPlanCandidate,
  parseGeneralImageOperationScene,
  parseGeneralImageTypedFamilyList,
  resolveGeneralImageTypedFamilyAllowlist,
  type GeneralImageOperationKind,
  type GeneralImageOperationScene,
  type GeneralImageTypedFamilyAllowlist,
} from './operationRegistry';

const fullScene: GeneralImageOperationScene = {
  native: { width: 1000, height: 1000 },
  working: { width: 1000, height: 1000 },
  backdrop: 'plain',
  subject: { x: 100, y: 100, width: 800, height: 800 },
  tilt: 3,
  corners: ['bottom-right'],
  logoReference: false,
  upscale: true,
  markRemoval: true,
  localSkills: 'evaluation',
  localSkillSegmentation: true,
};

const allEnabled: GeneralImageTypedFamilyAllowlist = Object.freeze({
  framing: true,
  'mark-removal': true,
  catalogue: true,
  upscale: true,
  'overlay-text': true,
  'color-variant': true,
  'old-badge': true,
  'compound-corner-framing': true,
  composite: true,
  cutout: true,
  'masked-exposure': true,
});

describe('per-family typed coverage allowlist', () => {
  it('enables only proven non-inferior families by default and covers every registered operation', () => {
    expect(GENERAL_IMAGE_TYPED_FAMILY_ALLOWLIST).toEqual({
      framing: true,
      'mark-removal': true,
      catalogue: true,
      upscale: true,
      'overlay-text': true,
      'color-variant': false,
      'old-badge': false,
      'compound-corner-framing': false,
      composite: false,
      cutout: false,
      'masked-exposure': false,
    });
    for (const kind of Object.keys(GENERAL_IMAGE_OPERATIONS) as GeneralImageOperationKind[]) {
      expect(Object.hasOwn(GENERAL_IMAGE_TYPED_FAMILY_ALLOWLIST, GENERAL_IMAGE_OPERATION_COVERAGE_FAMILY[kind])).toBe(true);
    }
  });

  it.each([
    ['Frame the product square with 10% margins.', ['framing'], true, ['frame', 'straighten']],
    ['Upscale this photo to 2000 × 2000 px.', ['upscale'], true, ['upscale']],
    ['Remove the yellow price tag from the door.', ['mark-removal'], true, ['remove-mark']],
    ['Remove the red sticker from the margin. Leave the sample and the logo alone.', ['mark-removal'], true, ['remove-mark']],
    ['Take the orange stock sticker off the locker doors.', ['mark-removal'], true, ['remove-mark']],
    ['Get rid of the orange parts sticker on the cylinder.', ['mark-removal'], true, ['remove-mark']],
    ['Remove the see-through red SALE text from the lockers.', ['mark-removal'], true, ['remove-mark']],
    ['Please remove the blue translucent SALE lettering across the mailboxes.', ['mark-removal'], true, ['remove-mark']],
    ['Remove the old logo badge. Keep the locker as it is.', ['old-badge'], false, []],
    ['Remove the logo printed in the bottom-right corner.', ['old-badge'], false, []],
    ['Remove the red promotional text. Keep the mailbox unchanged.', ['overlay-text'], true, ['remove-mark']],
    ['Remove just the top red word “Custom” across the doors.', ['overlay-text'], true, ['remove-mark']],
    ['Remove the example engraving “234” from the green door panel.', ['overlay-text'], true, ['remove-mark']],
    ['Remove only the upper-left caption “displayed with optional side panel”.', ['overlay-text'], true, ['remove-mark']],
    ['Make this locker dark blue. Keep everything else the same.', ['color-variant'], false, []],
    ['Make the tan locker paint read as slate blue #52677B with the original shading. Leave the recessed silver handles, white background and logo alone.', ['color-variant'], false, []],
    ['Turn the gray metal cover into matte charcoal #3A424A.', ['color-variant'], false, []],
    ['Make the dark blue locker brighter. Leave the background unchanged.', [], false, []],
    ['Ground the locker base with a subtle contact shadow on the concrete.', ['composite'], false, []],
    ['Isolate the locker bank on pure white.', ['cutout'], false, []],
    ['Brighten only the product. Leave the background unchanged.', ['masked-exposure'], false, []],
    ['Remove the old corner brand badge and frame the product 1000 × 1000 on pure white.', ['framing', 'old-badge'], false, []],
    ['Make the objects in all the locker windows look like they are behind real glass.', [], false, []],
  ] as const)('classifies %s as %j (typedCandidate=%s)', (goal, expectedFamilies, expectedCandidate, expectedKinds) => {
    expect(generalImageGoalTypedCoverageFamilies(goal)).toEqual(expectedFamilies);
    expect(generalImageTypedPlanCandidate(fullScene, goal)).toBe(expectedCandidate);
    expect(generalImageAdmissibleOperationKinds(fullScene, goal)).toEqual(expectedKinds);
  });

  it('requires opt-in and a detected detached corner mark for compound badge + framing while keeping standalone old-badge gated off', () => {
    const compoundGoal = 'Remove the old corner brand badge and frame the product 1000 × 1000 on pure white.';
    const compoundScene: GeneralImageOperationScene = { ...fullScene, enabledTypedFamilies: ['compound-corner-framing'] };
    const noCornersScene: GeneralImageOperationScene = { ...compoundScene, corners: [] };
    expect(generalImageTypedPlanCandidate(fullScene, compoundGoal)).toBe(false);
    expect(generalImageTypedPlanCandidate(compoundScene, compoundGoal)).toBe(true);
    expect(generalImageAdmissibleOperationKinds(compoundScene, compoundGoal)).toEqual(['frame', 'straighten', 'remove-corner-mark']);
    expect(generalImageTypedPlanCandidate(noCornersScene, compoundGoal)).toBe(false);
    expect(generalImageAdmissibleOperationKinds(noCornersScene, compoundGoal)).toEqual([]);
    expect(generalImageOperationAllowedForGoal('remove-mark', compoundScene, compoundGoal)).toBe(false);
    expect(generalImageOperationAllowedForGoal('remove-corner-mark', compoundScene, compoundGoal)).toBe(true);
    expect(generalImageOperationAllowedForGoal('remove-corner-mark', compoundScene, 'Remove the old logo badge.')).toBe(false);
    const compoundPlan = {
      kind: 'operation-plan' as const,
      operations: [
        { kind: 'remove-corner-mark' as const, parameters: { corner: 'bottom-right' as const } },
        { kind: 'frame' as const, parameters: { width: 1000, height: 1000, square: true, margin: 0.08, marginPixels: 0 } },
      ],
    };
    expect(generalImageOperationReplyAllowed(compoundPlan, fullScene, compoundGoal)).toBe(false);
    expect(generalImageOperationReplyAllowed(compoundPlan, compoundScene, compoundGoal)).toBe(true);
    expect(generalImageOperationReplyAllowed(compoundPlan, noCornersScene, compoundGoal)).toBe(false);
  });

  it('excludes gated-off operations from schema and reply admission while keeping their code intact behind the table', () => {
    const cornerReply = { kind: 'operation-plan', operations: [{ kind: 'remove-corner-mark', parameters: { corner: 'bottom-right' } }] };
    const badgeGoal = 'Remove the old logo badge.';
    expect(generalImageOperationAllowedForGoal('remove-corner-mark', fullScene, badgeGoal)).toBe(false);
    expect(generalImageOperationReplyAllowed(cornerReply, fullScene, badgeGoal)).toBe(false);
    expect(JSON.stringify(generalImageOperationPlanSchema(fullScene, badgeGoal))).not.toContain('remove-corner-mark');
    expect(generalImageOperationReplyAllowed(cornerReply, fullScene, badgeGoal, allEnabled)).toBe(true);

    const markReply = { kind: 'operation-plan', operations: [{ kind: 'remove-mark', parameters: { left: 1000, top: 1000, right: 2000, bottom: 2000 } }] };
    expect(generalImageOperationAllowedForGoal('remove-mark', fullScene, badgeGoal)).toBe(false);
    expect(generalImageOperationReplyAllowed(markReply, fullScene, badgeGoal)).toBe(false);
    expect(generalImageOperationAllowedForGoal('remove-mark', fullScene, 'Remove the red promotional text.')).toBe(true);
    expect(generalImageOperationReplyAllowed(markReply, fullScene, 'Remove the red promotional text.')).toBe(true);
    expect(generalImageOperationReplyAllowed(markReply, fullScene, 'Remove the yellow price tag from the door.')).toBe(true);
  });

  it('opts old-badge and color-variant in through scene enabledTypedFamilies while allowing overlay-text multi-mark by default', () => {
    expect(parseGeneralImageTypedFamilyList(undefined)).toEqual([]);
    expect(parseGeneralImageTypedFamilyList('')).toEqual([]);
    expect(parseGeneralImageTypedFamilyList('old-badge, overlay-text')).toEqual(['overlay-text', 'old-badge']);
    expect(parseGeneralImageTypedFamilyList('color-variant')).toEqual(['color-variant']);
    expect(parseGeneralImageTypedFamilyList('old-badge,old-badge')).toBeNull();
    expect(parseGeneralImageTypedFamilyList('color-variant,color-variant')).toBeNull();
    expect(parseGeneralImageTypedFamilyList('not-a-family')).toBeNull();

    const optedInScene: GeneralImageOperationScene = { ...fullScene, enabledTypedFamilies: ['old-badge'] };
    expect(parseGeneralImageOperationScene(optedInScene)).toEqual(optedInScene);
    expect(parseGeneralImageOperationScene({ ...fullScene, enabledTypedFamilies: [] })).toBeNull();
    expect(parseGeneralImageOperationScene({ ...fullScene, enabledTypedFamilies: ['bogus'] })).toBeNull();
    expect(resolveGeneralImageTypedFamilyAllowlist(['old-badge'])).toEqual({
      ...GENERAL_IMAGE_TYPED_FAMILY_ALLOWLIST,
      'old-badge': true,
    });
    expect(generalImageSceneAllowlist(optedInScene)).toEqual(resolveGeneralImageTypedFamilyAllowlist(['old-badge']));

    const overlayGoal = 'Remove the red promotional text. Keep the mailbox unchanged.';
    const badgeGoal = 'Remove the old logo badge. Keep the locker as it is.';
    expect(generalImageTypedPlanCandidate(fullScene, overlayGoal)).toBe(true);
    expect(generalImageAdmissibleOperationKinds(fullScene, overlayGoal)).toEqual(['remove-mark']);
    expect(generalImageTypedPlanCandidate(optedInScene, badgeGoal)).toBe(true);
    expect(generalImageAdmissibleOperationKinds(optedInScene, badgeGoal)).toEqual(['remove-corner-mark', 'remove-mark']);
    expect(generalImageTypedPlanCandidate(optedInScene, 'Make this locker dark blue.')).toBe(false);

    const colorEnabled = resolveGeneralImageTypedFamilyAllowlist(['color-variant']);
    expect(colorEnabled['color-variant']).toBe(true);
    expect(GENERAL_IMAGE_TYPED_FAMILY_ALLOWLIST['color-variant']).toBe(false);
    const recolorGoal = 'Recolor the entire painted product to #2B4568 while keeping natural lighting and shading. Leave metal hardware, the silhouette, the white backdrop and branding as they are.';
    expect(generalImageTypedPlanCandidate(fullScene, recolorGoal)).toBe(false);
    expect(generalImageTypedPlanCandidate(fullScene, recolorGoal, colorEnabled)).toBe(true);
    expect(generalImageAdmissibleOperationKinds(fullScene, recolorGoal, colorEnabled)).toEqual(['recolor-surface']);
    expect(parseGeneralImageOperationScene({ ...fullScene, enabledTypedFamilies: ['color-variant'] })?.enabledTypedFamilies).toEqual(['color-variant']);

    const twoDisjointMarks = {
      kind: 'operation-plan' as const,
      operations: [
        { kind: 'remove-mark' as const, parameters: { left: 200, top: 200, right: 1600, bottom: 900 } },
        { kind: 'remove-mark' as const, parameters: { left: 7800, top: 8200, right: 9500, bottom: 9200 } },
      ],
    };
    const overlappingMarks = {
      kind: 'operation-plan' as const,
      operations: [
        { kind: 'remove-mark' as const, parameters: { left: 1000, top: 1000, right: 2600, bottom: 2600 } },
        { kind: 'remove-mark' as const, parameters: { left: 2000, top: 2000, right: 3400, bottom: 3400 } },
      ],
    };
    expect(generalImageOperationReplyAllowed(twoDisjointMarks, fullScene, overlayGoal)).toBe(true);
    expect(generalImageOperationReplyAllowed(overlappingMarks, fullScene, overlayGoal)).toBe(false);
    const mixedReply = {
      kind: 'operation-plan' as const,
      operations: [
        { kind: 'remove-mark' as const, parameters: { left: 200, top: 200, right: 1600, bottom: 900 } },
        { kind: 'frame' as const, parameters: { width: 1000, height: 1000, square: true, margin: 0.1, marginPixels: 0 } },
      ],
    };
    expect(generalImageOperationReplyAllowed(mixedReply, fullScene, overlayGoal)).toBe(false);
  });
});
