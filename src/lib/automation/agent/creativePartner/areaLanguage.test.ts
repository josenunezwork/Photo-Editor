import { describe, expect, it } from 'vitest';
import type { CreativeAssignmentAttemptV1, CreativeAssignmentOperationValueV1, CreativeAssignmentRegionV1, CreativeAssignmentScopeV1, CreativeAssignmentSourceV1 } from './assignmentTypes';
import { interpretCreativeAssignmentLocallyV1, readsCreativeAssignmentAreaHideV1, readsCreativeAssignmentAreaPixelateV1 } from './intentCompiler';
import { mapCreativeAssignmentTreatmentV1 } from './treatmentMapping';
import { readMarkRemovalRequest } from './markRemovalRequest';
import { issueSubjectBackgroundCapabilityV1 } from './regions/subjectBackgroundCapability';
import { readSubjectBackgroundRequest } from './regions/subjectBackgroundRequest';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1, describeCreativeAssignmentDraftReplyV1, describeCreativeAssignmentFallbackHintV1, describeCreativeAssignmentHintV1 } from './replyLine';
import { CREATIVE_ASSIGNMENT_WORKING_EXAMPLES_V1 } from './workingExamples';

// A 1500 × 1000 photo with a drawn area. Every reading below goes through the real on-device interpreter and the
// real readers the canvas host consults for a marked area; nothing under test is stubbed.
const WIDTH = 1500, HEIGHT = 1000, DIGEST = 'b'.repeat(64);
const source: CreativeAssignmentSourceV1 = { documentId: 'area-photo', revision: 0, replacementEpoch: 0, historyEpoch: 0, resourceGeneration: 1,
  rendererGeneration: 1, width: WIDTH, height: HEIGHT, sourceDigest: DIGEST, sourceDigestAlgorithm: 'sha256-native-source-v1', sourceTier: 'S0' };
const region: CreativeAssignmentRegionV1 = { regionId: 'area', acceptanceId: 'area-acceptance', source, referenceBranchId: 'branch', referenceFrameId: 'frame',
  width: WIDTH, height: HEIGHT, mapping: 'identity-v1', maskGeneration: 0, maskDigest: `a8:${WIDTH}x${HEIGHT}:${WIDTH * HEIGHT}:1:255`, provenance: 'drawn', polarity: 'edit-inside' };
const attempt: CreativeAssignmentAttemptV1 = { sessionId: 'session', assignmentId: 'assignment', intentRevision: 1, workEpoch: 1, attemptId: 'attempt',
  source, parentBranchId: null, origin: 'local' };

function interpret(text: string, inArea = true) {
  const scope: CreativeAssignmentScopeV1 = inArea ? { kind: 'region', regionId: region.regionId } : { kind: 'whole-photo' };
  const result = interpretCreativeAssignmentLocallyV1({
    attempt, currentDraft: null, scope, text,
    brief: { version: 'creative-assignment-v1', assignmentId: 'assignment', originalText: text, intentRevision: 1, involvement: 'collaborate', context: null, clauses: [] },
    graph: { version: 'creative-assignment-graph-v1', sourceDigest: DIGEST, operations: [], regions: inArea ? [region] : [], protection: null },
    // The host passes the mark's bounding box with “crop to this”; here a box in the middle of the photo.
    ...(inArea ? { hasMarkedTarget: true, markedAreaBounds: { x: 300, y: 200, width: 600, height: 450 }, subjectBackgroundCapability: issueSubjectBackgroundCapabilityV1(attempt, [region]) ?? undefined } : {}),
  });
  if (result.code !== 'interpreted') throw new Error(`${text}: ${result.reason}`);
  return result;
}

/** The operation values a request drafts in the marked area, without instance ids and scopes. */
function drafted(text: string, inArea = true): readonly CreativeAssignmentOperationValueV1[] | null {
  const result = interpret(text, inArea);
  if (result.brief.clauses.length === 0 || result.brief.clauses.some(clause => clause.support !== 'executable')) return null;
  return result.graph.operations.map(({ instanceId: _id, scope: _scope, ...value }) => value as CreativeAssignmentOperationValueV1);
}

/**
 * How Ask serves a request with an area marked, read the way the canvas host reads it: a recolour or a background
 * request that names the marked subject, an on-device repair inside the mark, or the interpreter's own regional draft.
 */
function areaRoute(text: string): 'recolor' | 'background' | 'repair' | 'draft' | null {
  const targets = readSubjectBackgroundRequest(text, 'local', source);
  if (targets?.some(target => target.recolor)) return 'recolor';
  if (targets?.some(target => target.target === 'background') && /\bbackground\b/iu.test(text)) return 'background';
  if (readMarkRemovalRequest(text, { markedArea: true })?.supported) return 'repair';
  return drafted(text) ? 'draft' : null;
}

const exposure = (exposureMilliEv: number) => ({ kind: 'exposure', exposureMilliEv });
const blur = (stdDevMilliPixels: number) => ({ kind: 'gaussian-blur', stdDevMilliPixels });

describe('requests that already worked in a marked area keep drafting the same operations', () => {
  // fx-area truth table rows 4–11, 13, 21, 27, 28 and 30 (the 13 that work on device), then every phrasing this lane added.
  it.each([
    ['make this brighter', [exposure(350)]],
    ['make this part darker', [exposure(-350)]],
    ['make this warmer', [{ kind: 'temperature', temperaturePermille: 480, tintPermille: 0 }]],
    ['sharpen this', [{ kind: 'sharpen', stdDevMilliPixels: 800, scalePermille: 900, thresholdPermille: 10 }]],
    ['make this more colourful', [{ kind: 'vibrance', vibrancePermille: 300, saturationPermille: 120 }]],
    ['make this black and white', [{ kind: 'vibrance', vibrancePermille: 0, saturationPermille: -1000 }]],
    ['fix the glare here', [{ kind: 'shadows-highlights', shadowsPermille: 0, highlightsPermille: -350 }]],
    ['lift the shadows here', [{ kind: 'shadows-highlights', shadowsPermille: 350, highlightsPermille: 0 }]],
    ['more contrast here', [{ kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: 150 }]],
    // Blur is sized to the photo now (6 px on a 1000 px short edge; the 24 px ceiling to hide a face) instead of 1.5 px.
    ['blur this', [blur(6000)]],
    ['blur the face', [blur(24000)]],
    // Added by this lane.
    ['blur this a lot', [blur(12000)]],
    ['blur this a bit', [blur(3000)]],
    ['blur the plate', [blur(24000)]],
    ['more colourful here', [{ kind: 'vibrance', vibrancePermille: 300, saturationPermille: 120 }]],
    ['in this area, make it brighter', [exposure(350)]],
    ['make the marked area warmer', [{ kind: 'temperature', temperaturePermille: 480, tintPermille: 0 }]],
  ])('%s', (text, operations) => {
    expect(drafted(text)).toEqual(operations.map(operation => expect.objectContaining(operation)));
  });

  it('reads "make the sky bluer" as the blues of the area', () => {
    expect(drafted('make the sky bluer')).toEqual([expect.objectContaining({ kind: 'color-range', bluesSaturationPermille: 250 })]);
  });

  it.each([
    ['change its colour to red', 'red'],
    // Added by this lane: “this” and “that” point at the marked area, so they need no noun.
    ['make this red', 'red'],
    ['make this blue', 'blue'],
    ['recolor this to blue', 'blue'],
    ['change the colour to green', 'green'],
    ['change the colour of this to green', 'green'],
    ['turn that navy', 'navy'],
  ])('%s reaches the recolour of the marked subject', (text, colour) => {
    expect(readSubjectBackgroundRequest(text, 'local', source)).toEqual([expect.objectContaining({
      target: 'subject', recolor: expect.objectContaining({ destinationText: colour }) })]);
  });

  it.each([
    ['whiten the background behind it', ['exposure', 'vibrance']],
    ['brighten the background behind this', ['exposure']],
    ['blur the background behind it', ['gaussian-blur']],
  ])('%s is the background behind the marked subject', (text, kinds) => {
    const targets = readSubjectBackgroundRequest(text, 'local', source);
    expect(targets?.map(target => target.target)).toEqual(['background']);
    expect(targets?.[0]!.operations.map(operation => operation.kind)).toEqual(kinds);
  });

  it.each(['remove this', 'erase the sticker', 'remove the dust', 'remove the scratch', 'get rid of the smudge here', 'erase the specks'])(
    '%s runs the on-device repair inside the mark', text => {
      expect(readMarkRemovalRequest(text, { markedArea: true })).toMatchObject({ target: 'mark', supported: true });
      // Without a mark the same words never pick a repair target on their own.
      if (!/\b(?:sticker)\b/u.test(text)) expect(readMarkRemovalRequest(text)?.supported ?? false).toBe(false);
    });
});

describe('the whole photo reads as before', () => {
  it.each([
    ['make it warmer', [{ kind: 'temperature', temperaturePermille: 480, tintPermille: 0 }]],
    ['blur', [blur(1500)]],
    ['more contrast', [{ kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: 150 }]],
  ])('%s', (text, operations) => {
    expect(drafted(text, false)).toEqual(operations.map(operation => expect.objectContaining(operation)));
  });

  it('keeps "here" a question when no area is marked', () => {
    expect(interpret('make it darker here', false).brief.clauses.map(clause => clause.support)).not.toEqual(['executable']);
  });

  it('keeps "make it blue" a cooler photo, not a recolour', () => {
    expect(readSubjectBackgroundRequest('make it blue', 'local', source)).toBeNull();
  });
});

describe('refusals name what works where the request was asked', () => {
  it.each(Object.entries(CREATIVE_ASSIGNMENT_WORKING_EXAMPLES_V1))('every %s example drafts in its scope', (scope, examples) => {
    for (const example of examples) expect(drafted(example.text, scope === 'area'), example.text).not.toBeNull();
  });

  it('says the area examples inside a marked area and the whole-photo examples outside it', () => {
    const area = interpret('replace this with a plant').brief.clauses;
    const whole = interpret('teleport it', false).brief.clauses;
    const unserved = (clauses: typeof area) => clauses.map(clause => ({ wording: clause.wording, support: clause.support, operation: clause.operation, scope: clause.scope }));
    const inArea = describeCreativeAssignmentFallbackHintV1(unserved(interpret('teleport it').brief.clauses));
    expect(inArea).toEqual({ kind: 'hint', reason: 'not-understood', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.notUnderstoodInArea });
    expect(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.notUnderstoodInArea).toBe(
      'I can’t make that change in this area yet; here I can do “Make it brighter”, “Blur it” or “Make it black and white”.');
    expect(describeCreativeAssignmentFallbackHintV1(unserved(whole))).toEqual({ kind: 'hint', reason: 'not-understood', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.notUnderstood });
    expect(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.notUnderstood).toBe('I can’t make that change here yet; try “Make it warmer” or “More contrast”.');
    expect(describeCreativeAssignmentHintV1({ conversation: null, unserved: unserved(interpret('teleport it').brief.clauses) })?.text)
      .toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.notUnderstoodInArea);
    expect(area.every(clause => clause.scope.kind === 'region')).toBe(true);
  });
});

// The fx-area truth table's 30 requests, each read in a marked area. "Works on device" = the reading above gives Ask
// an on-device route (a regional draft, a recolour or background edit of the marked subject, or the repair inside the
// mark, which may still refuse a busy backdrop). Read by this layer alone, before this lane: 11 of 30 (rows 1, 2, 4,
// 6–11, 21, 27; rows 5, 13, 28 and 30 worked in the app only because the UI stripped “here” first). After a-asklang: 18 of 30;
// with “crop to this” reading the mark's bounding box (lane askarea3): 19 of 30; with a new layer from the area
// (“duplicate this”, “cut this out to its own layer”, lane arealayer): 21 of 30.
const TRUTH_TABLE = [
  'remove this', 'erase the sticker', 'replace this with a plant', 'make this brighter', 'make this part darker', 'make this warmer',
  'sharpen this', 'blur this', 'change its colour to red', 'make this more colourful', 'make this black and white',
  'whiten the background behind it', 'fix the glare here', 'remove the dust', 'remove the scratch', 'straighten this',
  'make this bigger', 'move this to the left', 'duplicate this', 'add a shadow under it', 'blur the face',
  'change the text on the label to NEW', 'fill this gap', 'extend the background here', 'match this colour to the other one',
  'cut this out to its own layer', 'make the sky bluer', 'lift the shadows here', 'crop to this', 'more contrast here',
] as const;

it('counts the truth-table requests Ask serves on device inside a marked area', () => {
  const served = TRUTH_TABLE.filter(text => areaRoute(text) !== null);
  expect(served).toEqual([
    'remove this', 'erase the sticker', 'make this brighter', 'make this part darker', 'make this warmer', 'sharpen this', 'blur this',
    'change its colour to red', 'make this more colourful', 'make this black and white', 'whiten the background behind it',
    'fix the glare here', 'remove the dust', 'remove the scratch', 'duplicate this', 'blur the face', 'cut this out to its own layer',
    'make the sky bluer', 'lift the shadows here', 'crop to this', 'more contrast here',
  ]);
});

describe('crop to the marked area', () => {
  const bounds = { x: 300, y: 200, width: 600, height: 450 };
  function cropOf(text: string, input: Readonly<{ inArea?: boolean; withBounds?: boolean }> = {}) {
    const inArea = input.inArea ?? true;
    const scope: CreativeAssignmentScopeV1 = inArea ? { kind: 'region', regionId: region.regionId } : { kind: 'whole-photo' };
    const result = interpretCreativeAssignmentLocallyV1({
      attempt, currentDraft: null, scope, text,
      brief: { version: 'creative-assignment-v1', assignmentId: 'assignment', originalText: text, intentRevision: 1, involvement: 'collaborate', context: null, clauses: [] },
      graph: { version: 'creative-assignment-graph-v1', sourceDigest: DIGEST, operations: [], regions: inArea ? [region] : [], protection: null },
      ...(inArea ? { hasMarkedTarget: true } : {}),
      ...(input.withBounds ?? inArea ? { markedAreaBounds: bounds } : {}),
    });
    if (result.code !== 'interpreted') throw new Error(`${text}: ${result.reason}`);
    return { supports: result.brief.clauses.map(clause => clause.support), operations: result.graph.operations };
  }
  const toArea = { kind: 'crop', leftPixels: 300, topPixels: 200, rightPixels: 600, bottomPixels: 350, aspectWidth: 4, aspectHeight: 3 };

  it.each([
    'crop to this', 'crop to the selection', 'crop to selection', 'crop to this area', 'crop to the marked area',
    'crop it to this', 'crop the photo to the selection', 'crop to my selection', 'crop around this', 'crop down to this part',
    'Crop to this.', 'crop to the selected area', 'crop', 'crop it',
  ])('“%s” with an area marked crops to its bounding box, on the whole photo', text => {
    const read = cropOf(text);
    expect(read.supports).toEqual(['executable']);
    expect(read.operations).toEqual([expect.objectContaining({ ...toArea, scope: { kind: 'whole-photo' } })]);
  });

  it.each(['crop to this', 'crop to the selection'])('“%s” without a marked area asks for one instead of guessing', text => {
    expect(cropOf(text, { inArea: false, withBounds: false }).supports).toEqual(['needs-target']);
  });

  it('a bare “crop” without a marked area is not read as a crop to an area', () => {
    expect(cropOf('crop', { inArea: false, withBounds: false }).operations.some(operation => operation.kind === 'crop'
      && operation.leftPixels === 300)).toBe(false);
  });

  // Lane areafix: “crop to this” replied “Cropped to 282:341.”, a ratio nobody says.
  function cropReply(text: string, crop: Readonly<{ leftPixels: number; topPixels: number; rightPixels: number; bottomPixels: number; aspectWidth: number; aspectHeight: number }>) {
    const graph = (operations: CreativeAssignmentOperationValueV1[]) => ({ version: 'creative-assignment-graph-v1' as const, sourceDigest: DIGEST,
      operations: operations.map(operation => ({ ...operation, instanceId: 'crop', scope: { kind: 'whole-photo' as const } })), regions: [], protection: null });
    return describeCreativeAssignmentDraftReplyV1({ text, before: graph([]), after: graph([{ kind: 'crop', ...crop }]) })?.text;
  }
  const oddArea = { leftPixels: 300, topPixels: 200, rightPixels: 918, bottomPixels: 459, aspectWidth: 282, aspectHeight: 341 };
  it.each(['crop to this', 'crop to the selection', 'Crop to this.'])('“%s” says it cropped to the marked area, not a ratio', text => {
    expect(cropReply(text, oddArea)).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.croppedToArea);
    expect(cropReply(text, { ...toArea })).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.croppedToArea);
  });
  it('a named ratio still reads as one, and an odd one never does', () => {
    expect(cropReply('crop to 4:5', { leftPixels: 350, topPixels: 0, rightPixels: 350, bottomPixels: 0, aspectWidth: 4, aspectHeight: 5 })).toBe('Cropped to 4:5');
    expect(cropReply('crop to 4:5', oddArea)).not.toMatch(/\d:\d/u);
  });

  it.each([
    ['crop to square', { aspectWidth: 1, aspectHeight: 1 }],
    ['crop to 4:5', { aspectWidth: 4, aspectHeight: 5 }],
  ])('whole-photo “%s” is unchanged by the marked-area bounds', (text, aspect) => {
    const without = cropOf(text, { inArea: false, withBounds: false });
    expect(without.operations).toEqual([expect.objectContaining({ kind: 'crop', ...aspect })]);
    expect(cropOf(text, { inArea: false, withBounds: true }).operations).toEqual(without.operations);
  });
});

describe('privacy words in a marked area draft a real pixelation sized to the mark', () => {
  // The mark is 600 × 450: blocks of a sixth of its short edge (75 px) leave about six blocks across it.
  it.each([
    'hide the face', 'censor the plate', 'pixelate this', 'Pixelate it.', 'pixelize this', 'mosaic the face', 'make the name unreadable',
    'make this face unrecognisable', 'obscure the number', 'anonymise this person', 'redact the address',
  ])('%s', text => {
    expect(drafted(text)).toEqual([{ kind: 'pixelate', blockPixels: 75 }]);
  });
  it.each(['hide the logo', 'hide the sticker', 'hide the dust', 'hide the face and make it warmer'])('“%s” is not read as a pixelation', text => {
    expect(drafted(text)?.some(operation => operation.kind === 'pixelate') ?? false).toBe(false);
  });
  it('without a marked area the words are not rewritten, and “pixelate” asks for an area', () => {
    expect(drafted('hide the face', false)).toBeNull();
    expect(interpret('pixelate it', false).brief.clauses.map(clause => clause.support)).toEqual(['needs-target']);
  });
  it('“blur the face” stays the strongest blur', () => {
    expect(drafted('blur the face')).toEqual([blur(24000)]);
  });
  it('a small mark keeps blocks small enough to cover it, a huge one stops at the native 96 px block', () => {
    const blockFor = (bounds: Readonly<{ x: number; y: number; width: number; height: number }>) => {
      const result = interpretCreativeAssignmentLocallyV1({
        attempt, currentDraft: null, scope: { kind: 'region', regionId: region.regionId }, text: 'pixelate this',
        brief: { version: 'creative-assignment-v1', assignmentId: 'assignment', originalText: 'pixelate this', intentRevision: 1, involvement: 'collaborate', context: null, clauses: [] },
        graph: { version: 'creative-assignment-graph-v1', sourceDigest: DIGEST, operations: [], regions: [region], protection: null },
        hasMarkedTarget: true, markedAreaBounds: bounds,
      });
      if (result.code !== 'interpreted') throw new Error(result.reason);
      return result.graph.operations.map(operation => operation.kind === 'pixelate' ? operation.blockPixels : null);
    };
    expect(blockFor({ x: 10, y: 10, width: 60, height: 30 })).toEqual([5]);
    expect(blockFor({ x: 0, y: 0, width: 1500, height: 1000 })).toEqual([96]);
  });
  it('the reply says it pixelated the area, with the block size', () => {
    const graph = (blockPixels: number | null) => ({ version: 'creative-assignment-graph-v1' as const, sourceDigest: DIGEST,
      operations: blockPixels === null ? [] : [{ kind: 'pixelate' as const, blockPixels, instanceId: 'pixelate', scope: { kind: 'region' as const, regionId: region.regionId } }],
      regions: [region], protection: null });
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'pixelate this', before: graph(null), after: graph(75) })?.text).toBe('Pixelated, 75 px blocks');
  });
  it('the host measures the mark for exactly these words', () => {
    for (const text of ['pixelate this', 'Pixelate it.', 'censor the plate', 'hide the face', 'mosaic']) expect(readsCreativeAssignmentAreaPixelateV1(text), text).toBe(true);
    for (const text of ['blur the face', 'hide the logo', 'make it warmer', 'crop to this']) expect(readsCreativeAssignmentAreaPixelateV1(text), text).toBe(false);
    // A Point mark covers its whole extent only for words that should hide it: any pixelation or a privacy blur.
    for (const text of ['pixelate this', 'censor the plate', 'make the name unreadable', 'Blur the plate', 'blur it so it is unreadable', 'blur the face']) expect(readsCreativeAssignmentAreaHideV1(text), text).toBe(true);
    for (const text of ['blur this', 'blur the background behind the person', 'make it warmer', 'hide the logo', 'brighten the face']) expect(readsCreativeAssignmentAreaHideV1(text), text).toBe(false);
  });
  it('maps to the editor’s own Pixelize at the drafted block size', () => {
    expect(mapCreativeAssignmentTreatmentV1({ kind: 'pixelate', blockPixels: 75 }, 'effect-1')).toEqual({ id: 'effect-1', type: 'pixelize',
      params: { sizeX: 75, sizeY: 75, offsetX: 0, offsetY: 0, ratioX: 1, ratioY: 1 }, enabled: true, opacity: 1 });
    expect(mapCreativeAssignmentTreatmentV1({ kind: 'pixelate', blockPixels: 97 }, 'effect-1')).toBeNull();
  });
});
