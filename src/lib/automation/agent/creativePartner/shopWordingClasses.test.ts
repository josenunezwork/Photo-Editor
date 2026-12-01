import { describe, expect, it } from 'vitest';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1, creativeAssignmentGraphFixtureV1 } from './assignmentFixtures';
import { readCreativeAssignmentCompoundStepsV1 } from './compoundSteps';
import { readCropIntentV1 } from './geometryAndNoise';
import { interpretCreativeAssignmentLocallyV1 } from './intentCompiler';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1, describeCreativeAssignmentDraftReplyV1 } from './replyLine';
import { readSubjectBackgroundRequest } from './regions/subjectBackgroundRequest';
import { readLocalFrameRequest } from '@/lib/automation/generalImage/localFrameRequest';
import { readPerspectiveStraightenRequest } from '@/lib/automation/generalImage/perspectiveStraightenRequest';

describe('shop wording reaches the existing on-device operation', () => {
  it.each([
    ['Cut out the mailbox', 'Remove the background'],
    ['Cut out the locker', 'Remove the background'],
    ['Cut out my blue bicycle', 'Remove the background'],
    ['Put the lockers on a white background', 'Put it on a white background'],
    ['Put the mailbox on a white background', 'Put it on a white background'],
    ['Add a soft drop shadow under the mailbox', 'Add a soft drop shadow'],
    ['Add a soft drop shadow beneath the dress form', 'Add a soft drop shadow'],
  ])('%s uses the operation for %s', (words, control) => {
    const targets = readSubjectBackgroundRequest(control, 'local');
    expect(targets).not.toBeNull();
    expect(readSubjectBackgroundRequest(words, 'local')).toEqual(targets);
    expect(readLocalFrameRequest(words)).toEqual(readLocalFrameRequest(control));
  });

  it.each([
    'Cut out the watermark',
    'Cut out the logo',
    'Cut out the price tag',
    'Cut out the face',
    'Cut out the locker door',
    'Cut out the person in the background',
    'Cut out the second locker',
    'Cut out the center locker',
    'Cut out the locker and remove its label',
    'Put the lockers on the floor',
    'Put the logo on a white background',
    'Put the rear locker on a white background',
    'Add a soft drop shadow under the locker without touching the label',
  ])('leaves a different target or edit unclaimed by the shop routes for %s', words => {
    expect(readSubjectBackgroundRequest(words, 'local')).toBeNull();
    expect(readLocalFrameRequest(words)).toBeNull();
  });

  it.each([
    ['Crop it to a square for my Amazon listing', 'Crop it to a square'],
    ['Crop it to 4:5 portrait for my Etsy listing', 'Crop it to 4:5'],
    ['Crop it to 3:2 landscape for our catalogue', 'Crop it to 3:2'],
    ['Make it square instead', 'Make it square'],
  ])('%s uses the crop for %s', (words, control) => {
    expect(readCropIntentV1(control)).not.toBeNull();
    expect(readCropIntentV1(words)).toEqual(readCropIntentV1(control));
    expect(readCreativeAssignmentCompoundStepsV1(words)).toEqual({ steps: [words], unboundProtection: null });
  });

  it.each([
    'Crop it to a square for my Amazon listing, keep the lockers centered',
    'Crop it to a square, keeping the bicycle centred',
    'Make it square instead, keep the subject centered',
  ])('keeps the centering instruction with %s', words => {
    expect(readCropIntentV1(words)).toEqual({ kind: 'aspect', aspectWidth: 1, aspectHeight: 1, centerSubject: true });
    expect(readCreativeAssignmentCompoundStepsV1(words)).toEqual({ steps: [words], unboundProtection: null });
  });

  it.each([
    'Crop it to a square, keep the label unchanged',
    'Crop it to a square and keep the original background',
  ])('keeps a genuine protection for %s', words => {
    expect(readCropIntentV1(words)).toBeNull();
    expect(readCreativeAssignmentCompoundStepsV1(words).unboundProtection).not.toBeNull();
  });

  it('uses the subject bounds for an explicit centering clause and revises the current crop', () => {
    const base = { ...creativeAssignmentGraphFixtureV1(), operations: [], regions: [] };
    const initial = {
      attempt: creativeAssignmentAttemptFixtureV1(),
      brief: { ...creativeAssignmentBriefFixtureV1(), clauses: [] },
      graph: base,
      currentDraft: null,
      scope: { kind: 'whole-photo' },
      subjectBounds: { x: 5, y: 1, width: 2, height: 3 },
    } as const;
    const portrait = interpretCreativeAssignmentLocallyV1({ ...initial, text: 'Crop it to 4:5' });
    expect(portrait.code).toBe('interpreted');
    if (portrait.code !== 'interpreted') return;
    const square = interpretCreativeAssignmentLocallyV1({
      ...initial, graph: portrait.graph, brief: { ...portrait.brief, intentRevision: 2 },
      attempt: { ...initial.attempt, intentRevision: 2 },
      text: 'Make it square instead, keep the subject centered',
    });
    expect(square.code).toBe('interpreted');
    if (square.code === 'interpreted') {
      expect(square.graph.operations).toEqual([
        expect.objectContaining({ kind: 'crop', aspectWidth: 1, aspectHeight: 1, leftPixels: 4, rightPixels: 0 }),
      ]);
    }
  });

  it.each(['Crop it to 4:5 landscape', 'Crop it to a square for my listing and brighten the photo'])(
    'does not silently change or skip an edit in %s', words => expect(readCropIntentV1(words)).toBeNull(),
  );

  it.each([
    'Straighten the perspective, the walls and lockers are leaning',
    'Fix the perspective because the shelves lean inward',
  ])('recognizes the reason for %s', words => {
    expect(readPerspectiveStraightenRequest(words)).toBe('crop');
  });

  it.each([
    'Fix the perspective, then remove the sign',
    'Straighten the perspective, without cropping',
    'Fix the perspective, keep the label unchanged',
    'Fix the perspective, the walls are leaning and remove the sign',
    'Fix the perspective, rotate the frame if the shelves look tilted',
  ])('retains the scope refusal for %s', words => {
    expect(readPerspectiveStraightenRequest(words)).toBe('unsupported-scope');
  });

  it.each([
    [undefined, 'Make the shadow softer', 1350],
    [undefined, 'Softer shadow', 1350],
    [1000, 'Soften the contact shadow a bit', 1150],
  ] as const)('softens a draft shadow with initial softness %s for %s', (softnessPermille, text, expected) => {
    const attempt = { ...creativeAssignmentAttemptFixtureV1(), intentRevision: 2 };
    const graph = { ...creativeAssignmentGraphFixtureV1(), regions: [],
      operations: [{ kind: 'floor-shadow', strengthPermille: 500, ...(softnessPermille === undefined ? {} : { softnessPermille }),
        scope: { kind: 'whole-photo' }, instanceId: 'existing-shadow' }] as const,
    };
    const result = interpretCreativeAssignmentLocallyV1({
      attempt, graph, brief: { ...creativeAssignmentBriefFixtureV1(), intentRevision: 2, clauses: [] },
      currentDraft: null, scope: { kind: 'whole-photo' }, text,
    });
    expect(result.code).toBe('interpreted');
    if (result.code === 'interpreted') {
      expect(result.graph.operations).toEqual([{
        ...graph.operations[0], softnessPermille: expected,
      }]);
      expect(describeCreativeAssignmentDraftReplyV1({ text, before: graph, after: result.graph })?.text)
        .toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.contactShadowSofter);
    }
  });
});
