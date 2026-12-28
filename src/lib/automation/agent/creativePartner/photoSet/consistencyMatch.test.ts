import { describe, expect, it } from 'vitest';
import { readSetMatchRequest } from '@/lib/automation/agent/creativePartner/setMatchWords';
import { intentForPhoto } from '@/lib/automation/agent/creativePartner/setPhotoIntent';
import type { ConsistencyMeasurement } from '@/lib/library/projectConsistencyStore';
import { cancelAskSetFix, MAX_FIX_PHOTOS, requestAskSetFix, takeAskSetFix, useAskSetFixStore } from '@/lib/shell/askSetFixRequest';
import type { ConsistencyPhoto } from './consistencyFindings';
import { matchSet, type SetMatch } from './consistencyMatch';

const good: ConsistencyMeasurement = {
  width: 1500, height: 1500, kind: 'plain', backdrop: [240, 240, 239], uneven: 0.01, mean: 0.8, highlight: 0.94, shadow: 0.1,
  neutral: null, framing: { fill: 0.7, x: 0.5, y: 0.5 }, cropped: false, sharpness: 0.6, smooth: true, product: null, glint: null, lights: [240, 240, 239], text: false,
};
const set = (...changes: Partial<ConsistencyMeasurement>[]): ConsistencyPhoto[] => changes.map((change, i) => ({ refId: `p${i}`, sourceKey: `key${i}`, measurement: { ...good, ...change } }));
const all = new Set(['light', 'background', 'size'] as const);
const match = (photos: ConsistencyPhoto[], target: Parameters<typeof matchSet>[1] = { kind: 'set' }) => {
  const answer = matchSet(photos, target, all, 'make them match', 'Match the set');
  if ('none' in answer) throw new Error(answer.none);
  return answer;
};
const start = ({ refIds, intent }: SetMatch) => requestAskSetFix({ projectId: 'project', refIds, intent });

describe('matching a whole set in one draft', () => {
  it('reads light and tint from the backdrop alone, so products of other colors get the same change', () => {
    const dark = { backdrop: [190, 185, 170] as const, highlight: 0.75 };
    const { intent } = match(set({}, {}, {}, {}, { ...dark, mean: 0.7, shadow: 0.3 }, { ...dark, mean: 0.4, shadow: 0.02 }));
    expect(Object.keys(intent.photoOperations!)).toEqual(['p4', 'p5']);
    expect(intent.photoOperations!.p4!.operations).toEqual(intent.photoOperations!.p5!.operations);
  });

  it('never lights a pale thing until its light parts are cut off: its paper is changed instead, or it stays darker and is named', () => {
    const china = { backdrop: [202, 202, 201] as const, highlight: 0.94, lights: [246, 246, 244] as const }, photos = set({}, {}, {}, {}, china);
    const whole = match(photos).intent.photoOperations!.p4!.operations;
    expect(whole).toMatchObject([{ kind: 'crop', redraw: { paper: [240, 240, 239] } }]);
    expect(whole.some(op => op.kind === 'exposure')).toBe(false);
    const light = matchSet(photos, { kind: 'set' }, new Set(['light'] as const), '', '') as SetMatch, curve = light.intent.photoOperations!.p4!.operations.find(op => op.kind === 'curves')!;
    expect(light.leftOut).toEqual([{ refId: 'p4', kind: 'pale' }]);
    // Shadows and middle go up, white stays white, and the light parts keep nearly half their steps.
    expect(curve).toMatchObject({ blackPermille: 0, whitePermille: 0 });
    expect(curve.kind === 'curves' && curve.midPermille > 0 && curve.shoulderPermille > 0 && (220 - curve.shoulderPermille) / 220 >= 0.45).toBe(true);
    expect(start(light)).toBe(true);
    cancelAskSetFix();
    // The same paper round a dark thing is the same paper in less light, and gets that light as before.
    expect((matchSet(set({}, {}, {}, {}, { ...china, highlight: 0.8, lights: [202, 202, 201] }), { kind: 'set' }, new Set(['light'] as const), '', '') as SetMatch).intent.photoOperations!.p4!.operations.map(op => op.kind)).toContain('exposure');
  });

  it('names a photo of another kind and never changes it', () => {
    const found = match(set({}, {}, {}, { kind: 'scene', backdrop: null, uneven: null, framing: null }, { framing: { fill: 0.45, x: 0.6, y: 0.5 } }));
    expect(found.leftOut).toEqual([{ refId: 'p3', kind: 'scene' }]);
    expect(found.refIds).toEqual(['p4']);
  });

  it('gives each photo its own background and framing, and a draft may carry nothing else', () => {
    const found = match(set({}, {}, {}, { uneven: 0.2 }, { framing: { fill: 0.4, x: 0.5, y: 0.5 } }, { backdrop: [200, 200, 199], highlight: 0.78 }, { uneven: 0.2, smooth: false }));
    // Light that falls off is taken out in place; a backdrop that is no one surface is left alone and named.
    expect(found.intent.photoOperations!.p3!.operations).toMatchObject([{ kind: 'crop', redraw: { paper: [240, 240, 239], turnMillidegrees: 0 } }]);
    expect(intentForPhoto(found.intent, 'p3').backgroundFill).toBeNull();
    expect(found.refIds).not.toContain('p6');
    expect(found.leftOut.map(photo => photo.refId)).toEqual(['p6']);
    // The product is 4 parts of 7 too small, so the photo shows 4 sevenths of itself around the middle.
    expect(found.intent.photoOperations!.p4!.operations).toEqual([{ kind: 'crop', leftPixels: 321, topPixels: 321, rightPixels: 322, bottomPixels: 322, aspectWidth: 0, aspectHeight: 0 }]);
    expect(intentForPhoto(found.intent, 'p4').backgroundFill).toBeNull();
    expect(intentForPhoto(found.intent, 'p5').backgroundFill).toBeNull();
    expect(start(found)).toBe(true);
    expect(useAskSetFixStore.getState().pending?.intent.photoFills).toEqual(found.intent.photoFills);
    cancelAskSetFix();
    expect(start({ ...found, refIds: [...found.refIds, 'p0'] })).toBe(false);
    expect(start({ ...found, intent: { ...found.intent, engineStepWords: 'anything' } })).toBe(false);
  });

  it('follows the one photo named as the pattern and leaves it alone', () => {
    const found = match(set({ backdrop: [200, 200, 200], highlight: 0.79 }, {}, {}), { kind: 'photo', refId: 'p0' });
    expect(found.refIds).toEqual(['p1', 'p2']);
  });

  it('takes only words that ask for likeness and nothing more', () => {
    expect(readSetMatchRequest('Please make them all look the same.')?.wants.size).toBe(3);
    expect(readSetMatchRequest('match them to the third photo')?.pattern).toBe(3);
    expect([...readSetMatchRequest('same light and same background')!.wants]).toEqual(['light', 'background']);
    for (const words of ['same background as the beach', 'make them the same as last time', 'make them look the same but brighter']) expect(readSetMatchRequest(words)).toBeNull();
  });

  it('names a tinted photo whose product kept its own color, and stays quiet on colored paper or chosen background color', () => {
    const greenDark = { backdrop: [209, 218, 210] as const, highlight: 0.85, glint: [124, 177, 214] as const };
    const mildDark = { backdrop: [202, 200, 196] as const, highlight: 0.79, glint: [213, 154, 123] as const };
    const croppedGreen = { ...greenDark, cropped: true };
    const found = match(set({}, {}, {}, { backdrop: [228, 239, 252], glint: [227, 236, 248] }, greenDark, mildDark, croppedGreen));
    expect(found.intent.photoOperations!.p4!.operations).toMatchObject([{ kind: 'crop', redraw: { paper: [240, 240, 239] } }]);
    expect(found.leftOut).toEqual([
      { refId: 'p4', kind: 'product-color' },
      { refId: 'p5', kind: 'product-color' },
      { refId: 'p6', kind: 'product-color' },
      { refId: 'p6', kind: 'cropped' },
    ]);

    // Once another photo proves colored paper, or the user chose a background color, matching the paper raises no warning.
    expect(match(set({}, {}, {}, { backdrop: [214, 230, 216], glint: [242, 242, 238] }, greenDark)).leftOut).toEqual([]);
    expect(match(set(greenDark, greenDark, greenDark, greenDark), { kind: 'color', hex: '#ffffff' }).leftOut).toEqual([]);

    // Photos deferred past one draft's limit are not reported as part of this draft.
    const many = Array.from({ length: MAX_FIX_PHOTOS + 3 }, (_, i) => i === 0 ? {} : i === MAX_FIX_PHOTOS + 2 ? croppedGreen : { backdrop: [200, 200, 199] as const, highlight: 0.78 });
    const capped = match(set(...many), { kind: 'photo', refId: 'p0' });
    expect(capped.refIds).toHaveLength(MAX_FIX_PHOTOS);
    expect(capped.later).toBe(2);
    expect(capped.leftOut).toEqual([]);

    // A Check Consistency fix carries its note through to Ask.
    expect(requestAskSetFix({ projectId: 'project', refIds: found.refIds, intent: found.intent, note: 'Photo 5 note.' })).toBe(true);
    expect(takeAskSetFix('project')?.note).toBe('Photo 5 note.');
  });
});
