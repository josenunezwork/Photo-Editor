import { describe, expect, it } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { analysePhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { inspectInitialLocalSubmissionV1 } from './askFastPath';

describe('inspectInitialLocalSubmissionV1', () => {
  it('returns an instant screen-resolution preview graph for whole-photo adjustments', () => {
    const doc = createBlankDocument(6000, 4000, 'Photo');
    const outcome = inspectInitialLocalSubmissionV1({
      text: 'warmer',
      document: doc,
      photoStatistics: null,
    });
    expect(outcome.kind).toBe('instant-global-preview');
    if (outcome.kind === 'instant-global-preview') {
      expect(outcome.graph.operations.map(op => op.kind)).toEqual(['temperature']);
    }
  });

  it('answers unsupported requests immediately without waiting on source preparation', () => {
    const doc = createBlankDocument(8000, 6000, 'Photo');
    const outcome = inspectInitialLocalSubmissionV1({
      text: 'add a hat',
      document: doc,
      photoStatistics: null,
      assignmentId: 'assignment-1',
    });
    expect(outcome.kind).toBe('instant-unserved');
    if (outcome.kind === 'instant-unserved') {
      // Main reads "add a hat" as a part edit that needs the person to drag over the head, not a flat refusal.
      expect(outcome.refusal).toBe('needs-target');
      expect(outcome.reply?.kind).toBe('hint');
      expect(outcome.brief.originalText).toBe('add a hat');
    }
  });

  it('routes subject and background requests so cutout inference overlaps source admission', () => {
    const doc = createBlankDocument(6000, 4000, 'Portrait');
    expect(inspectInitialLocalSubmissionV1({
      text: 'brighten the subject',
      document: doc,
      photoStatistics: null,
    })).toEqual({ kind: 'subject-background' });
    expect(inspectInitialLocalSubmissionV1({
      text: 'darken the background',
      document: doc,
      photoStatistics: null,
    })).toEqual({ kind: 'subject-background' });
  });

  it('admits the photo before asking which subject to keep on a first-turn replacement', () => {
    expect(inspectInitialLocalSubmissionV1({
      text: 'The handbag is the product, put it on white instead',
      document: createBlankDocument(4000, 3000, 'Shop photo'),
      photoStatistics: null,
    })).toEqual({ kind: 'admit-first' });
  });

  // The reproduction's everyday wording: each stopped at a question, opened the engine, or darkened the white backdrop.
  it.each(['make the mailbox navy blue', 'change the mailbox colour to navy', 'make the lockers navy', 'turn the mailbox navy',
    'paint the mailbox navy', 'make the locker darker', 'make the product darker', 'darken the locker', 'darken the product', 'darken the subject'])(
    'starts the on-device subject draft for "%s"', text => {
      expect(inspectInitialLocalSubmissionV1({
        text, document: createBlankDocument(1000, 1000, 'Shop photo'), photoStatistics: null,
      })).toEqual({ kind: 'subject-background' });
    });

  it('does not infer a subject from comparative colour wording without a recolour draft', () => {
    const result = inspectInitialLocalSubmissionV1({
      text: 'a deeper, more saturated navy',
      document: createBlankDocument(1000, 1000, 'Shop photo'),
      photoStatistics: null,
    });
    expect(result.kind).not.toBe('subject-background');
  });

  it.each(['remove the logo', 'remove the watermark', 'remove the red promotional text'])('reads the pixels before answering "%s"', text => {
    expect(inspectInitialLocalSubmissionV1({
      text, document: createBlankDocument(4000, 3000, 'Shop photo'), photoStatistics: null,
    })).toEqual({ kind: 'admit-first' });
  });

  it.each(['straighten it', 'Straighten the photo', 'level the horizon', 'straighten it please'])('measures the tilt before answering "%s"', text => {
    for (const statistics of [null, analysePhotoStatistics(new Uint8ClampedArray(64).fill(160))]) {
      expect(inspectInitialLocalSubmissionV1({
        text, document: createBlankDocument(1600, 1100, 'Photo'), photoStatistics: statistics,
      })).toEqual({ kind: 'admit-first' });
    }
  });

  it.each(['darken it, but not the background', 'make it warmer except the background', 'darken it but not the label'])('never flashes “%s” over the whole photo', text => {
    expect(inspectInitialLocalSubmissionV1({
      text, document: createBlankDocument(1600, 1100, 'Photo'), photoStatistics: analysePhotoStatistics(new Uint8ClampedArray(64).fill(120)),
    })).toEqual({ kind: 'admit-first' });
  });

  it('still shows an angle the person gave at once', () => {
    expect(inspectInitialLocalSubmissionV1({
      text: 'rotate it 3 degrees', document: createBlankDocument(1600, 1100, 'Photo'), photoStatistics: null,
    }).kind).toBe('instant-global-preview');
  });

  it.each(['Remove this', 'erase the stamp here'])('reads the pixels before answering "%s" while an Ask area is marked', text => {
    const document = createBlankDocument(1000, 1000, 'Shop photo');
    expect(inspectInitialLocalSubmissionV1({ text, document, photoStatistics: null, markedArea: true })).toEqual({ kind: 'admit-first' });
    expect(inspectInitialLocalSubmissionV1({ text, document, photoStatistics: null }).kind).not.toBe('admit-first');
  });

  // A marked area changes what the words mean (“here”, “the face”, “this part”): only the session, which holds the
  // area, may answer. Without it the same words keep their instant whole-photo reading.
  it.each([
    'make this brighter', 'make this part darker', 'more contrast here', 'blur the face', 'fix the glare here', 'move this to the left',
  ])('leaves "%s" to the session while an Ask area is marked', text => {
    const document = createBlankDocument(1000, 1000, 'Shop photo');
    expect(inspectInitialLocalSubmissionV1({ text, document, photoStatistics: null, markedArea: true })).toEqual({ kind: 'admit-first' });
    expect(inspectInitialLocalSubmissionV1({ text, document, photoStatistics: null }).kind).not.toBe('admit-first');
  });

  it('defers layered documents and statistics-dependent auto-corrections to source admission', () => {
    const base = createBlankDocument(1200, 800, 'Design');
    const layered = {
      ...base,
      layers: [base.layers[0]!, { ...base.layers[0]!, id: 'layer-2' }],
    };
    expect(inspectInitialLocalSubmissionV1({
      text: 'add a hat',
      document: layered,
      photoStatistics: null,
    })).toEqual({ kind: 'admit-first' });

    expect(inspectInitialLocalSubmissionV1({
      text: 'enhance',
      document: base,
      photoStatistics: null,
    })).toEqual({ kind: 'admit-first' });
  });

  it.each(['fix the colour cast', 'remove the colour cast'])('admits the native source before asking for a lighting point for "%s"', text => {
    const data = new Uint8Array(100 * 4).fill(180);
    const balanced = analysePhotoStatistics(data)!;
    expect(inspectInitialLocalSubmissionV1({
      text, document: createBlankDocument(800, 528, 'Photo'),
      photoStatistics: { ...balanced, conflictingWhiteBalance: true },
    })).toEqual({ kind: 'admit-first' });
  });
});
