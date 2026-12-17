import { describe, expect, it } from 'vitest';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1, creativeAssignmentSourceFixtureV1 } from './assignmentFixtures';
import type { CreativeAssignmentGraphV1, CreativeAssignmentSourceV1 } from './assignmentTypes';
import {
  interpretCreativeAssignmentForModelV1,
  interpretCreativeAssignmentLocallyV1,
  scaleCreativeAssignmentChangeV1,
} from './intentCompiler';
import {
  CREATIVE_ASSIGNMENT_STRAIGHTEN_STEP_MILLIDEGREES_V1,
  cropRectFromOperationV1,
  findWholePhotoCropV1,
  squareCropClipsSubjectV1,
  subjectBoundsFromAlphaMaskV1,
  subjectBoundsFromRgbaAlphaV1,
  type CreativeAssignmentStraightenProposalV1,
  type CreativeAssignmentSubjectBoundsV1,
} from './geometryAndNoise';
import {
  CREATIVE_ASSIGNMENT_REPLY_COPY_V1,
  describeAlreadySatisfiedReplyV1,
  describeCreativeAssignmentDraftReplyV1,
  describeCreativeAssignmentHintV1,
} from './replyLine';

const DIGEST = 'a'.repeat(64);
const EMPTY: CreativeAssignmentGraphV1 = {
  version: 'creative-assignment-graph-v1',
  sourceDigest: DIGEST,
  operations: [],
  regions: [],
  protection: null,
};

function makeSource(width: number, height: number): CreativeAssignmentSourceV1 {
  return {
    ...creativeAssignmentSourceFixtureV1(),
    width,
    height,
    sourceDigest: DIGEST,
  };
}

it('uses meaningful source alpha for a closely trimmed product that nearly fills the canvas', () => {
  const source = makeSource(20, 60);
  const data = new Uint8Array(20 * 60 * 4).fill(255);
  for (let y = 1; y < 25; y++) data[(y * 20) * 4 + 3] = 0;
  const bounds = subjectBoundsFromRgbaAlphaV1({ width: 20, height: 60, data }, source);
  expect(bounds).toEqual({ x: 0, y: 0, width: 20, height: 60 });
  expect(squareCropClipsSubjectV1(source, {
    kind: 'crop', leftPixels: 0, rightPixels: 0, topPixels: 20, bottomPixels: 20, aspectWidth: 1, aspectHeight: 1,
  }, bounds)).toBe(true);
});

function interpret(
  text: string,
  options: {
    source?: CreativeAssignmentSourceV1;
    graph?: CreativeAssignmentGraphV1;
    subjectBounds?: CreativeAssignmentSubjectBoundsV1 | null;
    straightenProposal?: CreativeAssignmentStraightenProposalV1 | null;
    before?: CreativeAssignmentGraphV1;
    priorWordings?: readonly string[];
    origin?: 'local' | 'model';
  } = {},
) {
  const source = options.source ?? makeSource(6000, 4000);
  const graph = options.graph ?? EMPTY;
  const origin = options.origin ?? 'local';
  const attempt = { ...creativeAssignmentAttemptFixtureV1(), source, origin };
  const brief = { ...creativeAssignmentBriefFixtureV1(), clauses: [] };
  const conversation = options.before
    ? {
        lastChange: { before: options.before, after: graph, wordings: options.priorWordings ?? ['previous'] },
        lastStep: { before: options.before, after: graph },
      }
    : undefined;
  const input = {
    attempt,
    brief,
    graph,
    currentDraft: null,
    scope: { kind: 'whole-photo' as const },
    text,
    conversation,
    subjectBounds: options.subjectBounds,
    straightenProposal: options.straightenProposal,
  };
  const result = origin === 'model'
    ? interpretCreativeAssignmentForModelV1(input)
    : interpretCreativeAssignmentLocallyV1(input);
  if (result.code !== 'interpreted') throw new Error(`Expected interpreted, received ${result.reason}`);
  return result;
}

describe('Ask crop, straighten and noise reduction compiler', () => {
  describe('crop aspect requests and Instagram orientation rule', () => {
    it.each([
      ['crop to square', 6000, 4000, 1, 1, { x: 1000, y: 0, w: 4000, h: 4000 }, 'Cropped to 1:1'],
      ['make it 1:1', 6000, 4000, 1, 1, { x: 1000, y: 0, w: 4000, h: 4000 }, 'Cropped to 1:1'],
      ['make it 4:5', 6000, 4000, 4, 5, { x: 1400, y: 0, w: 3200, h: 4000 }, 'Cropped to 4:5'],
      ['crop 4:5', 4000, 6000, 4, 5, { x: 0, y: 500, w: 4000, h: 5000 }, 'Cropped to 4:5'],
      ['crop 16:9', 6000, 4000, 16, 9, { x: 0, y: 313, w: 6000, h: 3375 }, 'Cropped to 16:9'],
      ['make it 16:9', 4000, 6000, 16, 9, { x: 0, y: 1875, w: 4000, h: 2250 }, 'Cropped to 16:9'],
      ['crop 3:2', 4000, 6000, 3, 2, { x: 0, y: 1667, w: 4000, h: 2667 }, 'Cropped to 3:2'],
      ['make it 3:2', 4000, 4000, 3, 2, { x: 0, y: 667, w: 4000, h: 2667 }, 'Cropped to 3:2'],
    ] as const)('drafts %j on %dx%d as %d:%d centred when no subject bounds exist', (text, w, h, aw, ah, expectedRect, expectedReply) => {
      const source = makeSource(w, h);
      const res = interpret(text, { source });
      expect(res.brief.clauses.every(c => c.support === 'executable')).toBe(true);
      const crop = findWholePhotoCropV1(res.graph);
      expect(crop).not.toBeNull();
      expect(cropRectFromOperationV1(source, crop)).toMatchObject({ ...expectedRect, aspectWidth: aw, aspectHeight: ah });
      expect(describeCreativeAssignmentDraftReplyV1({ text, before: EMPTY, after: res.graph })?.text).toBe(expectedReply);
    });

    it('uses 4:5 on portrait photos and 1:1 on landscape and square photos for "crop it for Instagram"', () => {
      const portrait = makeSource(4000, 6000);
      const portraitRes = interpret('crop it for Instagram', { source: portrait });
      const portraitCrop = findWholePhotoCropV1(portraitRes.graph);
      expect(cropRectFromOperationV1(portrait, portraitCrop)).toEqual({
        x: 0, y: 500, w: 4000, h: 5000, aspectWidth: 4, aspectHeight: 5,
      });
      expect(describeCreativeAssignmentDraftReplyV1({ text: 'crop it for Instagram', before: EMPTY, after: portraitRes.graph })?.text)
        .toBe('Cropped to 4:5 for Instagram');

      const landscape = makeSource(6000, 4000);
      const landscapeRes = interpret('crop it for Instagram', { source: landscape });
      const landscapeCrop = findWholePhotoCropV1(landscapeRes.graph);
      expect(cropRectFromOperationV1(landscape, landscapeCrop)).toEqual({
        x: 1000, y: 0, w: 4000, h: 4000, aspectWidth: 1, aspectHeight: 1,
      });
      expect(describeCreativeAssignmentDraftReplyV1({ text: 'crop it for Instagram', before: EMPTY, after: landscapeRes.graph })?.text)
        .toBe('Cropped to 1:1 for Instagram');

      const square = makeSource(4000, 4000);
      const squareRes = interpret('crop it for Instagram', { source: square });
      expect(squareRes.brief.clauses[0]?.support).toBe('already-satisfied');
      expect(describeAlreadySatisfiedReplyV1('crop it for Instagram')?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.alreadyAspect);
    });

    it('shifts crop placement minimally to keep detected subject bounds inside the frame', () => {
      const source = makeSource(6000, 4000);
      const subjectBounds: CreativeAssignmentSubjectBoundsV1 = { x: 4200, y: 600, width: 1200, height: 2400 };
      const res = interpret('crop to square', { source, subjectBounds });
      const rect = cropRectFromOperationV1(source, findWholePhotoCropV1(res.graph));
      expect(rect.w).toBe(4000);
      expect(rect.h).toBe(4000);
      expect(rect.x).toBeLessThanOrEqual(subjectBounds.x);
      expect(rect.x + rect.w).toBeGreaterThanOrEqual(subjectBounds.x + subjectBounds.width);
    });

    it('extracts subject bounds from a working alpha8 mask and rejects empty or full-frame masks', () => {
      const mask = new Uint8Array(100 * 80);
      for (let y = 10; y < 50; y += 1) {
        for (let x = 60; x < 90; x += 1) mask[y * 100 + x] = 240;
      }
      const bounds = subjectBoundsFromAlphaMaskV1(mask, 100, 80, 6000, 4800);
      expect(bounds).toEqual({ x: 3600, y: 600, width: 1800, height: 2400 });
      expect(subjectBoundsFromAlphaMaskV1(new Uint8Array(100 * 80), 100, 80, 6000, 4800)).toBeNull();
      expect(subjectBoundsFromAlphaMaskV1(new Uint8Array(100 * 80).fill(255), 100, 80, 6000, 4800)).toBeNull();
    });
  });

  describe('crop follow-ups: "a bit tighter", "wider", "make it landscape"', () => {
    it('tightens, widens back, and switches to landscape while preserving valid insets', () => {
      const source = makeSource(4000, 6000);
      const initial = interpret('crop it for Instagram', { source });
      const initialRect = cropRectFromOperationV1(source, findWholePhotoCropV1(initial.graph));
      expect(initialRect).toMatchObject({ w: 4000, h: 5000, aspectWidth: 4, aspectHeight: 5 });

      const tighter = interpret('a bit tighter', {
        source,
        graph: initial.graph,
        before: EMPTY,
        priorWordings: ['crop it for Instagram'],
      });
      const tighterRect = cropRectFromOperationV1(source, findWholePhotoCropV1(tighter.graph));
      expect(tighterRect.w).toBe(3600);
      expect(tighterRect.h).toBe(4500);
      expect(tighterRect.aspectWidth).toBe(4);
      expect(tighterRect.aspectHeight).toBe(5);
      expect(describeCreativeAssignmentDraftReplyV1({ text: 'a bit tighter', before: initial.graph, after: tighter.graph })?.text)
        .toBe('Cropped a little tighter');

      const wider = interpret('wider', {
        source,
        graph: tighter.graph,
        before: initial.graph,
        priorWordings: ['a bit tighter'],
      });
      const widerRect = cropRectFromOperationV1(source, findWholePhotoCropV1(wider.graph));
      expect(widerRect.w).toBe(4000);
      expect(widerRect.h).toBe(5000);
      expect(describeCreativeAssignmentDraftReplyV1({ text: 'wider', before: tighter.graph, after: wider.graph })?.text)
        .toBe('Cropped wider');

      const landscape = interpret('make it landscape', {
        source,
        graph: wider.graph,
        before: tighter.graph,
        priorWordings: ['wider'],
      });
      const landscapeRect = cropRectFromOperationV1(source, findWholePhotoCropV1(landscape.graph));
      expect(landscapeRect).toEqual({ x: 0, y: 1875, w: 4000, h: 2250, aspectWidth: 16, aspectHeight: 9 });
      expect(describeCreativeAssignmentDraftReplyV1({ text: 'make it landscape', before: wider.graph, after: landscape.graph })?.text)
        .toBe('Cropped to 16:9');
    });
  });

  describe('straighten estimation, honest refusal and 0.25° Less/More nudges', () => {
    it.each(['straighten it', 'straighten the horizon', 'level the horizon', 'fix the tilt'])('drafts %j when a confident tilt is measured', (text) => {
      const res = interpret(text, { straightenProposal: { confident: true, angleMillidegrees: -1750 } });
      expect(res.brief.clauses[0]?.support).toBe('executable');
      expect(res.graph.operations).toMatchObject([{ kind: 'straighten', angleMillidegrees: -1750 }]);
      expect(describeCreativeAssignmentDraftReplyV1({ text, before: EMPTY, after: res.graph })?.text).toBe('Straightened, −1.75°');
    });

    it('nudges straighten angle by 0.25° on Less and More and restores 0° on Undo that', () => {
      expect(CREATIVE_ASSIGNMENT_STRAIGHTEN_STEP_MILLIDEGREES_V1).toBe(250);
      const first = interpret('straighten it', { straightenProposal: { confident: true, angleMillidegrees: 1500 } });
      expect(first.graph.operations).toMatchObject([{ kind: 'straighten', angleMillidegrees: 1500 }]);

      const more = interpret('more', {
        graph: first.graph,
        before: EMPTY,
        priorWordings: ['straighten it'],
      });
      expect(more.graph.operations).toMatchObject([{ kind: 'straighten', angleMillidegrees: 1750 }]);
      expect(describeCreativeAssignmentDraftReplyV1({ text: 'more', before: first.graph, after: more.graph })?.text).toBe('Straightened, +1.75°');

      const less = interpret('a bit less', {
        graph: more.graph,
        before: EMPTY,
        priorWordings: ['straighten it'],
      });
      expect(less.graph.operations).toMatchObject([{ kind: 'straighten', angleMillidegrees: 1500 }]);

      const undone = interpret('undo that', {
        graph: first.graph,
        before: EMPTY,
        priorWordings: ['straighten it'],
      });
      expect(undone.graph.operations).toMatchObject([{ kind: 'straighten', angleMillidegrees: 0 }]);
    });

    it('refuses honestly when no confident line is found and reports already level at 0°', () => {
      const unconfident = interpret('straighten it', { straightenProposal: { confident: false } });
      expect(unconfident.brief.clauses[0]?.support).toBe('guided');
      expect(unconfident.graph).toEqual(EMPTY);
      expect(describeCreativeAssignmentHintV1({
        unserved: [{ wording: 'straighten it', support: 'guided' }],
        conversation: null,
      })).toEqual({
        kind: 'hint',
        reason: 'not-understood',
        text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.noStraightenLine,
      });

      const level = interpret('straighten it', { straightenProposal: { confident: true, angleMillidegrees: 0 } });
      expect(level.brief.clauses[0]?.support).toBe('already-satisfied');
      expect(describeAlreadySatisfiedReplyV1('straighten it')?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.alreadyLevel);
    });
  });

  describe('noise reduction and less grain steering', () => {
    it.each([
      ['reduce noise', 500],
      ['less grain', 500],
      ['denoise it', 500],
      ['too noisy', 500],
      ['a bit less noise', 200],
      ['a bit less grain', 200],
      ['strong noise reduction', 850],
    ] as const)('drafts %j as denoise (%d permille) on a photo without added film grain', (text, expected) => {
      const res = interpret(text);
      expect(res.brief.clauses[0]?.support).toBe('executable');
      expect(res.graph.operations).toMatchObject([{ kind: 'denoise', denoisePermille: expected }]);
      expect(describeCreativeAssignmentDraftReplyV1({ text, before: EMPTY, after: res.graph })?.text)
        .toBe(`Reduced noise, ${Math.round(expected / 10)} %`);
    });

    it('steers denoise strength with Less, More and the percentage strength control', () => {
      const base = interpret('reduce noise');
      const more = interpret('more', { graph: base.graph, before: EMPTY, priorWordings: ['reduce noise'] });
      expect(more.graph.operations).toMatchObject([{ kind: 'denoise', denoisePermille: 750 }]);

      const less = interpret('less', { graph: base.graph, before: EMPTY, priorWordings: ['reduce noise'] });
      expect(less.graph.operations).toMatchObject([{ kind: 'denoise', denoisePermille: 333 }]);

      const scaled = scaleCreativeAssignmentChangeV1(
        {
          attempt: { ...creativeAssignmentAttemptFixtureV1(), source: makeSource(6000, 4000), origin: 'local' },
          brief: { ...creativeAssignmentBriefFixtureV1(), clauses: [] },
          graph: base.graph,
          currentDraft: null,
          scope: { kind: 'whole-photo' },
        },
        { before: EMPTY, reference: base.graph },
        150,
      );
      expect(scaled).toMatchObject({ operations: [{ kind: 'denoise', denoisePermille: 750 }] });
    });

    const strengthOf = (graph: CreativeAssignmentGraphV1, percent: number) => scaleCreativeAssignmentChangeV1({
      attempt: { ...creativeAssignmentAttemptFixtureV1(), source: makeSource(6000, 4000), origin: 'local' },
      brief: { ...creativeAssignmentBriefFixtureV1(), clauses: [] }, graph, currentDraft: null, scope: { kind: 'whole-photo' },
    }, { before: EMPTY, reference: graph }, percent);
    const look = { kind: 'exposure', exposureMilliEv: 400, instanceId: 'look', scope: { kind: 'whole-photo' } } as const;
    it.each([
      { kind: 'crop', leftPixels: 1000, topPixels: 0, rightPixels: 1000, bottomPixels: 0, aspectWidth: 1, aspectHeight: 1 },
      { kind: 'straighten', angleMillidegrees: 1500 },
      { kind: 'frame-subject', marginPermille: 80, square: 1, squarePixels: 2000 },
    ] as const)('scales the look at any strength and leaves the $kind asked for exactly as it is', geometry => {
      const shape = { ...geometry, instanceId: 'shape', scope: { kind: 'whole-photo' } } as const;
      const graph = { ...EMPTY, operations: [look, shape] };
      for (const percent of [0, 50, 200]) {
        const scaled = strengthOf(graph, percent);
        if ('code' in scaled) throw new Error(scaled.reason);
        expect(scaled.operations.find(operation => operation.kind === geometry.kind)).toEqual(shape);
        expect(scaled.operations.find(operation => operation.kind === 'exposure')).toMatchObject({ exposureMilliEv: 4 * percent });
      }
      // With no look to scale there is no strength to set.
      expect(strengthOf({ ...EMPTY, operations: [shape] }, 50)).toEqual({ code: 'refused', reason: 'invalid-input' });
    });

    it('keeps "less grain" reducing film-grain when the draft already added film grain', () => {
      const grained = interpret('add grain');
      expect(grained.graph.operations).toMatchObject([{ kind: 'film-grain', grainPermille: 200 }]);
      const reduced = interpret('less grain', { graph: grained.graph, before: EMPTY, priorWordings: ['add grain'] });
      expect(reduced.graph.operations).toMatchObject([{ kind: 'film-grain', grainPermille: 130 }]);
    });

    it('never admits crop, straighten or denoise on the model route', () => {
      for (const text of ['crop to square', 'crop it for Instagram', 'straighten it', 'reduce noise', 'less grain']) {
        const res = interpret(text, { origin: 'model', straightenProposal: { confident: true, angleMillidegrees: 1500 } });
        expect(res.graph).toEqual(EMPTY);
        expect(res.brief.clauses.every(c => c.support !== 'executable')).toBe(true);
      }
    });
  });
});
