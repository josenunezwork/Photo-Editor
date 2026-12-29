import { describe, expect, it } from 'vitest';
import { applyCropIntentV1, readCropIntentV1 } from './geometryAndNoise';
import { interpretCreativeAssignmentLocallyV1 } from './intentCompiler';
import { describeCreativeAssignmentDraftReplyV1 } from './replyLine';
import type { CreativeAssignmentGraphV1, CreativeAssignmentSourceV1 } from './assignmentTypes';

const SOURCE = { width: 1000, height: 800 } as const;
const DIGEST = '0'.repeat(64);
const FULL_SOURCE: CreativeAssignmentSourceV1 = {
  documentId: 'doc-1', revision: 1, replacementEpoch: 0, historyEpoch: 0,
  resourceGeneration: 1, rendererGeneration: 1, width: 1000, height: 800,
  sourceDigest: DIGEST, sourceDigestAlgorithm: 'sha256-native-source-v1', sourceTier: 'S0',
};
const EMPTY_GRAPH: CreativeAssignmentGraphV1 = {
  version: 'creative-assignment-graph-v1', sourceDigest: DIGEST, operations: [], regions: [], protection: null,
};

function interpret(text: string, size: Readonly<{ width: number; height: number }> = SOURCE) {
  const source = { ...FULL_SOURCE, width: size.width, height: size.height };
  return interpretCreativeAssignmentLocallyV1({
    attempt: { sessionId: 's1', assignmentId: 'a1', intentRevision: 1, workEpoch: 1, attemptId: 'att1', source, parentBranchId: null, origin: 'local' },
    brief: { version: 'creative-assignment-v1', assignmentId: 'a1', originalText: text, intentRevision: 1, involvement: 'collaborate', context: null, clauses: [] },
    graph: EMPTY_GRAPH, currentDraft: null, scope: { kind: 'whole-photo' },
    text, conversation: null, photoStatistics: null,
  });
}

describe('side-crop reading and application', () => {
  it.each([
    ['crop out the carpet at the bottom', { kind: 'sides', left: false, top: false, right: false, bottom: true, scale: 'normal' }],
    ['crop some of the empty space at the top and bottom', { kind: 'sides', left: false, top: true, right: false, bottom: true, scale: 'small' }],
    ['crop a little off the left side', { kind: 'sides', left: true, top: false, right: false, bottom: false, scale: 'small' }],
    ['crop the bottom so the tags are more centered', { kind: 'sides', left: false, top: false, right: false, bottom: true, scale: 'normal' }],
    ['crop out some of the empty white on the right side', { kind: 'sides', left: false, top: false, right: true, bottom: false, scale: 'small' }],
    ['crop the bottom', { kind: 'sides', left: false, top: false, right: false, bottom: true, scale: 'normal' }],
    ['crop the top right', { kind: 'sides', left: false, top: true, right: true, bottom: false, scale: 'normal' }],
    ['crop the bottom to get rid of the carpet', { kind: 'sides', left: false, top: false, right: false, bottom: true, scale: 'normal' }],
    ['take some off the top', { kind: 'sides', left: false, top: true, right: false, bottom: false, scale: 'small' }],
    ['take off the top', { kind: 'sides', left: false, top: true, right: false, bottom: false, scale: 'normal' }],
    ['take the bottom off', { kind: 'sides', left: false, top: false, right: false, bottom: true, scale: 'normal' }],
    ['less empty space on the right', { kind: 'sides', left: false, top: false, right: true, bottom: false, scale: 'normal' }],
    ['cut the bottom off', { kind: 'sides', left: false, top: false, right: false, bottom: true, scale: 'normal' }],
    ['cut off bottom', { kind: 'sides', left: false, top: false, right: false, bottom: true, scale: 'normal' }],
    ['a tighter crop on the left side', { kind: 'sides', left: true, top: false, right: false, bottom: false, scale: 'normal' }],
    ['trim the edges', { kind: 'sides', left: true, top: true, right: true, bottom: true, scale: 'small' }],
    ['trim the edges of the photo', { kind: 'sides', left: true, top: true, right: true, bottom: true, scale: 'small' }],
    ['crop top and bottom', { kind: 'sides', left: false, top: true, right: false, bottom: true, scale: 'normal' }],
    ['crop left side', { kind: 'sides', left: true, top: false, right: false, bottom: false, scale: 'normal' }],
    ['crop bottom', { kind: 'sides', left: false, top: false, right: false, bottom: true, scale: 'normal' }],
    ['trim left and right', { kind: 'sides', left: true, top: false, right: true, bottom: false, scale: 'normal' }],
    ['crop a little off left', { kind: 'sides', left: true, top: false, right: false, bottom: false, scale: 'small' }],
    ['crop the left, right and bottom', { kind: 'sides', left: true, top: false, right: true, bottom: true, scale: 'normal' }],
    ['crop some off the left, right, and top', { kind: 'sides', left: true, top: true, right: true, bottom: false, scale: 'small' }],
    ['crop the photo on the left', { kind: 'sides', left: true, top: false, right: false, bottom: false, scale: 'normal' }],
    ['crop the left side a bit more', { kind: 'sides', left: true, top: false, right: false, bottom: false, scale: 'small' }],
    ['crop it tighter', { kind: 'tighter', scale: 'normal' }],
  ] as const)('reads "%s"', (phrase, expected) => {
    expect(readCropIntentV1(phrase)).toEqual(expected);
  });

  it.each([
    'crop out the person on the left',
    'crop in on the left',
    'crop it in on the top right',
    'crop in on the bottom',
    'crop more room on the left',
    'cut out the background on the left',
    'remove the carpet at the bottom',
    'erase the wall on the left',
    'delete the empty space on the right',
    'more room on the left',
    'crop 10 percent off the top',
    'cut off the empty border',
    "don't crop the bottom",
    'crop the bottom and make it brighter',
    'crop the bottom so the tags are more centered and make it brighter',
    'crop the bottom so the tags are more centered. make it brighter',
    'crop the bottom so the tags are centered but make it brighter',
    'crop the bottom so the tags are centered plus brighten it',
    'crop the bottom so the tags are centered and pop the colors',
    'crop the bottom so it is square',
    'crop the bottom so it is black and white',
    'crop the bottom so the tags are centered\nmake it brighter',
  ])('leaves "%s" unread as a single crop', phrase => {
    expect(readCropIntentV1(phrase)).toBeNull();
  });

  it('crops only the named side(s), respects a 4% subject margin, and guides when blocked', () => {
    const leftSmall = applyCropIntentV1(readCropIntentV1('crop a little off the left side')!, SOURCE, null, null);
    expect(leftSmall.support).toBe('executable');
    expect(leftSmall.operation).toMatchObject({ leftPixels: 80, topPixels: 0, rightPixels: 0, bottomPixels: 0, aspectWidth: 0, aspectHeight: 0 });

    const trim = applyCropIntentV1(readCropIntentV1('trim the edges')!, SOURCE, null, null);
    expect(trim.operation).toMatchObject({ leftPixels: 80, topPixels: 64, rightPixels: 80, bottomPixels: 64, aspectWidth: 0, aspectHeight: 0 });

    const stopped = applyCropIntentV1(readCropIntentV1('crop the bottom')!, SOURCE, null, { x: 200, y: 100, width: 600, height: 620 });
    expect(stopped.support).toBe('executable');
    expect(stopped.operation).toMatchObject({ leftPixels: 0, topPixels: 0, rightPixels: 0, bottomPixels: 55 });

    const blocked = applyCropIntentV1(readCropIntentV1('crop a little off the left side')!, SOURCE, null, { x: 10, y: 100, width: 500, height: 500 });
    expect(blocked).toEqual({ operation: null, support: 'guided' });

    // Follow-up "more" / "less" after a side crop moves only the cropped side(s), while aspect crops stay locked.
    const moreLeft = applyCropIntentV1({ kind: 'tighter', scale: 'normal' }, SOURCE, leftSmall.operation, null);
    expect(moreLeft.operation).toMatchObject({ leftPixels: 218, topPixels: 0, rightPixels: 0, bottomPixels: 0, aspectWidth: 0, aspectHeight: 0 });
    const topRight = applyCropIntentV1(readCropIntentV1('crop the top right')!, SOURCE, null, null);
    const lessTopRight = applyCropIntentV1({ kind: 'wider', scale: 'normal' }, SOURCE, topRight.operation, null);
    expect(lessTopRight.operation).toMatchObject({ leftPixels: 0, topPixels: 60, rightPixels: 75, bottomPixels: 0, aspectWidth: 0, aspectHeight: 0 });
    expect(lessTopRight.remove).toBeUndefined();
    const moreTopRight = applyCropIntentV1({ kind: 'tighter', scale: 'small' }, SOURCE, lessTopRight.operation, null);
    expect(moreTopRight.operation).toMatchObject({ leftPixels: 0, topPixels: 119, rightPixels: 149, bottomPixels: 0, aspectWidth: 0, aspectHeight: 0 });
    const aspectCrop = applyCropIntentV1(readCropIntentV1('crop to 4:5')!, SOURCE, null, null);
    const tighterAspect = applyCropIntentV1({ kind: 'tighter', scale: 'normal' }, SOURCE, aspectCrop.operation, null);
    expect(tighterAspect.operation).toMatchObject({ aspectWidth: 4, aspectHeight: 5 });
    expect(tighterAspect.operation!.topPixels).toBeGreaterThan(0);
    expect(tighterAspect.operation!.bottomPixels).toBeGreaterThan(0);
  });

  it('keeps compound side-crop wishes in one draft and replies plain Cropped on standard photo sizes', () => {
    for (const phrase of [
      'crop the bottom and make it brighter',
      'crop the bottom so the tags are centered and pop the colors',
      'crop the bottom so the tags are centered but make it brighter',
    ]) {
      const result = interpret(phrase);
      expect(result.code, phrase).toBe('interpreted');
      if (result.code === 'interpreted') {
        expect(result.brief.clauses.every(c => c.support === 'executable'), phrase).toBe(true);
        expect(result.graph.operations.some(op => op.kind === 'crop' && op.bottomPixels === 120), phrase).toBe(true);
        expect(result.graph.operations.length, phrase).toBeGreaterThanOrEqual(2);
      }
    }

    for (const [phrase, size] of [
      ['crop the bottom', { width: 6000, height: 4000 }],
      ['trim the edges', { width: 6000, height: 4000 }],
      ['crop a lot off the left', { width: 4000, height: 3000 }],
      ['crop the top right', { width: 1024, height: 1024 }],
    ] as const) {
      const result = interpret(phrase, size);
      expect(result.code).toBe('interpreted');
      if (result.code === 'interpreted') {
        const reply = describeCreativeAssignmentDraftReplyV1({ text: phrase, before: EMPTY_GRAPH, after: result.graph });
        expect(reply?.text, `${phrase} @ ${size.width}x${size.height}`).toBe('Cropped');
      }
    }
  });
});

describe('two wishes in one message', () => {
  const kinds = (text: string) => { const read = interpret(text); return read.code === 'interpreted' ? read.graph.operations.map(operation => operation.kind) : []; };
  const replyTo = (text: string) => {
    const read = interpret(text);
    return read.code === 'interpreted' ? describeCreativeAssignmentDraftReplyV1({ text, before: EMPTY_GRAPH, after: read.graph })!.text : '';
  };

  it('reads "square" with no verb as "make it square", alone and beside another wish', () => {
    const crop = (text: string) => { const read = interpret(text); return read.code === 'interpreted' ? read.graph.operations.find(operation => operation.kind === 'crop') : null; };
    const { instanceId: _made, ...square } = crop('make it square')!;
    for (const text of ['square', 'square, sharper', 'sharper and square']) expect(crop(text), text).toMatchObject(square);
    expect(kinds('square, sharper')).toEqual(['crop', 'sharpen']);
  });

  it.each([['brighter, black and white', 'exposure'], ['black and white and less noise', 'denoise'], ['vintage and sharper', 'sharpen']])('"%s" does not hide the plain step behind the look', (text, step) => {
    const [first, second] = text.split(/, | and (?!white)/u) as [string, string];
    expect(kinds(text)).toContain(step);
    expect(replyTo(text)).not.toBe(replyTo(first));
    expect(replyTo(text)).not.toBe(replyTo(second));
  });

  it('takes the color out before it warms, so the warmth stays', () => {
    for (const text of ['warmer, black and white', 'black and white and warmer']) expect(kinds(text), text).toEqual(['vibrance', 'temperature']);
  });
});
