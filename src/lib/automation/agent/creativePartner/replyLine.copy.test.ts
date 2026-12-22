import { expect, it } from 'vitest';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1 as COPY, describeCreativeAssignmentDraftReplyV1 } from './replyLine';
import { creativeAssignmentRegionFixtureV1 } from './assignmentFixtures';
import type { CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1 } from './assignmentTypes';

it.each([
  [COPY.scoped('subject', 'Brighter, +0.35 EV'), 'Made the subject brighter, +0.35 EV.'],
  [COPY.scoped('background', COPY.backgroundWhitened), 'Made the background cleaner and whiter.'],
  [COPY.scoped('sky', 'Darker'), 'Made the sky darker.'],
  [COPY.scoped('non-sky', 'Warmer'), 'Made everything except the sky warmer.'],
  [COPY.scoped('left', 'Cooler'), 'Made the left side cooler.'],
  [COPY.scoped('left', 'Less bright'), 'Made the left side less bright.'],
  [COPY.scoped('right', 'Sharper'), 'Made the right side sharper.'],
  [COPY.scoped('top', 'Softer'), 'Made the top half softer.'],
  [COPY.scoped('bottom', 'More vivid'), 'Made the bottom half more vivid.'],
  [COPY.scoped('subject', COPY.subjectStandOut), 'Brought out the subject with more contrast and color.'],
  [COPY.scoped('background', COPY.noChange), 'Left the background unchanged.'],
  [COPY.scoped('background', COPY.inverted), 'Inverted the colors on the background.'],
  [COPY.scoped('background', COPY.inversionRemoved), 'Removed the color inversion on the background.'],
  [COPY.scoped('subject', 'More contrast, +15%'), 'Added contrast on the subject, +15%.'],
  [COPY.scoped('subject', 'Less contrast'), 'Reduced contrast on the subject.'],
  [COPY.scoped('background', 'Blurred, 3.8 px'), 'Blurred the background (3.8 px).'],
  [COPY.scoped('sky', COPY.look('Matte Fade')), 'Applied the Matte Fade look on the sky.'],
  [COPY.scoped('sky', 'Cinematic feel'), 'Applied cinematic feel to the sky.'],
  [COPY.undone('the extra brightening', 'subject'), 'Undid the extra brightening on the subject.'],
  [COPY.undone('the warming'), 'Undid the warming.'],
  [COPY.whichQuality('more', ['warmth', 'contrast']), 'More of which: warmth or contrast?'],
  [COPY.whichQuality('less', ['warmth']), 'Less of which: warmth?'],
  [COPY.lookElsewhere('Lomo'), 'Choose Lomo in Looks; I can’t draft that look on the photo yet.'],
  [COPY.look('Matte Fade'), 'Applied the Matte Fade look.'],
  [COPY.inspected('warmer (+48%)'), 'Changed so far: warmer (+48%).'],
  [COPY.corrected('brighter +0.35 EV'), 'Balanced the light and color: brighter +0.35 EV'],
  [COPY.correctedLight('brighter +0.35 EV'), 'Balanced the light: brighter +0.35 EV'],
  [COPY.correctedColour('warmer +48%'), 'Balanced the color: warmer +48%'],
  [COPY.absentColor('red'), 'Not much red in this photo.'],
  [COPY.colorRange('red', 'richer', '+20%'), 'Adjusted all red in the photo: richer, +20%'],
  [COPY.colorRange('blue', 'darker', '−10%', true), 'Adjusted all blue in this area: darker, −10%'],
  [COPY.splitTone(false, '10%'), 'Warm highlights and cool shadows, 10%'],
  [COPY.splitTone(true, '10%'), 'Cool highlights and warm shadows, 10%'],
  [COPY.lessColor('yellow'), 'Less yellow'],
  [COPY.skipped(['add a border']), 'One part wasn’t applied here.'],
  [COPY.skipped(['add a border', 'remove a sign']), 'Some parts weren’t applied here.'],
  [COPY.skipped(['add a border']), 'One part wasn’t applied here.'],
  [COPY.atLimit(['warmth', 'contrast']), 'That’s as far as I can take warmth and contrast here.'],
  [COPY.filmInLooks('Black and White Film'), 'For grain and a vignette too, choose Black and White Film in Looks.'],
  [COPY.framedEvenMargin, 'Centered with an even margin.'],
  [COPY.framedEvenMarginReply, 'Centered with an even margin.'],
  [COPY.extendedSquare, 'Extended to 1:1'],
  [COPY.extendedSquareReply, 'Extended to 1:1 from the backdrop.'],
  [COPY.floorShadowAdded, 'Added a soft floor shadow'],
  [COPY.floorShadowAddedReply, 'Added a soft floor shadow.'],
  [COPY.keptUndoneAndDrafted('Warmer.'), 'Undid the kept edit and drafted Warmer.'],
])('uses plain copy: %s', (actual, expected) => expect(actual).toBe(expected));

const EMPTY: CreativeAssignmentGraphV1 = { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), operations: [], regions: [], protection: null };
const region = { ...creativeAssignmentRegionFixtureV1(), provenance: 'local-match' as const };
function graph(operation: CreativeAssignmentOperationValueV1): CreativeAssignmentGraphV1 {
  return { ...EMPTY, regions: [region], operations: [{ ...operation, instanceId: 'regional', scope: { kind: 'region', regionId: region.regionId } }] };
}
it.each([
  [{ kind: 'exposure', exposureMilliEv: 525 }, { kind: 'exposure', exposureMilliEv: 350 }, 'Undid the extra brightening on the subject.'],
  [{ kind: 'exposure', exposureMilliEv: -525 }, { kind: 'exposure', exposureMilliEv: -350 }, 'Undid the extra darkening on the subject.'],
  [{ kind: 'temperature', temperaturePermille: 720, tintPermille: 0 }, { kind: 'temperature', temperaturePermille: 480, tintPermille: 0 }, 'Undid the extra warming on the subject.'],
  [{ kind: 'temperature', temperaturePermille: 240, tintPermille: 0 }, { kind: 'temperature', temperaturePermille: 480, tintPermille: 0 }, 'Undid the reduction in warming on the subject.'],
  [{ kind: 'gaussian-blur', stdDevMilliPixels: 5600 }, { kind: 'gaussian-blur', stdDevMilliPixels: 3800 }, 'Undid the extra blur on the subject.'],
] satisfies readonly (readonly [CreativeAssignmentOperationValueV1, CreativeAssignmentOperationValueV1, string])[])('describes the graph instead of quoting a follow-up token: %s', (before, after, expected) => {
  expect(describeCreativeAssignmentDraftReplyV1({ text: 'more', before: graph(before), after: graph(after), undone: true, targetForRegion: () => 'subject' })?.text).toBe(expected);
});

it.each([true, false])('summarizes a group of undone adjustments without a slider inventory (extra: %s)', extra => {
  const state = (value: number): CreativeAssignmentGraphV1 => ({ ...EMPTY, operations: [
    { kind: 'exposure', exposureMilliEv: value, instanceId: 'light', scope: { kind: 'whole-photo' } },
    { kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: value, instanceId: 'contrast', scope: { kind: 'whole-photo' } },
    { kind: 'temperature', temperaturePermille: value, tintPermille: 0, instanceId: 'warmth', scope: { kind: 'whole-photo' } },
    { kind: 'vibrance', vibrancePermille: value, saturationPermille: 0, instanceId: 'colour', scope: { kind: 'whole-photo' } },
  ] });
  expect(describeCreativeAssignmentDraftReplyV1({ text: 'more', before: state(200), after: state(extra ? 100 : 0), undone: true })?.text)
    .toBe(extra ? 'Undid the extra adjustments.' : 'Undid the last set of adjustments.');
});
