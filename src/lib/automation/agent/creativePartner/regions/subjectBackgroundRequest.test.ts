import { afterEach, describe, expect, it } from 'vitest';
import { clearDiagnostics, getDiagnostics } from '@/lib/platform/errorLog';
import { COLOR_NEUTRAL } from '@/lib/automation/agent/creativePartner/colorTreatments';
import { prepareSubjectRecolor } from './subjectRecolor';
import { readSubjectBackgroundRequest } from './subjectBackgroundRequest';

describe('local subject and background words', () => {
  it.each([
    ['blur the background', 'background', 'gaussian-blur'], ['soften the background', 'background', 'gaussian-blur'],
    ['darken the background', 'background', 'exposure'], ['dim the background', 'background', 'exposure'],
    ['Darken the background without changing the mailbox', 'background', 'exposure'],
    ['Make the background darker, keeping the bicycle unchanged', 'background', 'exposure'],
    ['Dim the background but leave the display stand alone', 'background', 'exposure'],
    ['brighter background', 'background', 'exposure'], ['brighten the background', 'background', 'exposure'],
    ['whiter background', 'background', 'exposure'], ['make the background whiter', 'background', 'exposure'],
    ['cleaner background', 'background', 'exposure'],
    ['make the background white', 'background', 'color-fill'], ['pure white background', 'background', 'color-fill'],
    ['plain background', 'background', 'color-fill'], ['clean studio background', 'background', 'color-fill'],
    ['make the background light grey', 'background', 'color-fill'], ['make the background transparent', 'background', 'color-fill'],
    ['centre the product with an even margin', 'subject', 'frame-subject'],
    ['extend to square', 'subject', 'frame-subject'],
    ['add a soft floor shadow', 'subject', 'floor-shadow'],
    ['brighten the subject', 'subject', 'exposure'], ['brighten the person', 'subject', 'exposure'], ['brighten them', 'subject', 'exposure'],
    ['brighten the face', 'face', 'exposure'], ['brighten just the face', 'face', 'exposure'], ['brighter face', 'face', 'exposure'],
    ['warmer face', 'face', 'temperature'], ['warm up just the face', 'face', 'temperature'],
    ['brighten the plate', 'subject', 'exposure'],
    ['warm up the subject', 'subject', 'temperature'], ['warmer skin tones', 'subject', 'temperature'],
    ['more contrast on the shoe', 'subject', 'brightness-contrast'],
    ['make the product stand out', 'subject', 'brightness-contrast'],
    ['make the background black and white', 'background', 'vibrance'],
    ['colour pop', 'background', 'vibrance'], ['color pop', 'background', 'vibrance'],
    ['keep only the subject in colour', 'background', 'vibrance'], ['desaturate the background', 'background', 'vibrance'],
  ])('reads %s as a proposal without a region identity', (words, target, kind) => {
    const result = readSubjectBackgroundRequest(words, 'local');
    expect(result?.[0]?.target).toBe(target);
    expect(result?.[0]?.operations[0]?.kind).toBe(kind);
    expect(result?.[0]).not.toHaveProperty('regionId');
    expect(readSubjectBackgroundRequest(words, 'model')).toBeNull();
  });
  it('drafts forest green as a muted paint color while excluding the silver hardware', () => {
    const signal = new AbortController().signal;
    const paint = [34, 88, 157, 255];
    const silver = [177, 181, 184, 255];
    const sample = { width: 4, height: 2, data: new Uint8Array([...paint, ...paint, ...paint, ...paint, ...paint, ...paint, ...silver, ...silver]) };
    const matte = new Uint8Array(8).fill(255);
    const finish = (color: string) => {
      const request = readSubjectBackgroundRequest(`Recolor the blue locker ${color}, keeping the handles silver`, 'local')![0]!.recolor!;
      return prepareSubjectRecolor(request, sample, matte, signal, true)!;
    };
    const alpha8 = Uint8Array.of(255, 255, 255, 255, 255, 255, 0, 0);
    expect(finish('forest green')).toEqual({ alpha8, operation: { ...COLOR_NEUTRAL, kind: 'color-range',
      bluesHuePermille: -446, bluesSaturationPermille: -556, bluesLightnessPermille: -340 } });
    expect(finish('#228b22')).toEqual({ alpha8, operation: { ...COLOR_NEUTRAL, kind: 'color-range',
      bluesHuePermille: -520, bluesSaturationPermille: -58, bluesLightnessPermille: -94 } });
  });
  it('uses a visible blur, a stronger request, and a smaller request', () => {
    expect(readSubjectBackgroundRequest('blur the background', 'local')?.[0]?.operations).toEqual([{ kind: 'gaussian-blur', stdDevMilliPixels: 8000 }]);
    expect(readSubjectBackgroundRequest('blur the background a lot', 'local')?.[0]?.operations).toEqual([{ kind: 'gaussian-blur', stdDevMilliPixels: 16000 }]);
    expect(readSubjectBackgroundRequest('soften the background a little', 'local')?.[0]?.operations).toEqual([{ kind: 'gaussian-blur', stdDevMilliPixels: 3000 }]);
  });
  it('keeps monochrome exact and separates both targets for subject pop', () => {
    expect(readSubjectBackgroundRequest('Please keep only the subject in color.', 'local')?.[0]?.operations)
      .toEqual([{ kind: 'vibrance', vibrancePermille: 0, saturationPermille: -1000 }]);
    const pop = readSubjectBackgroundRequest('make the subject pop', 'local');
    expect(pop?.map(request => request.target)).toEqual(['subject', 'background']);
    expect(pop?.[0]?.operations.map(operation => operation.kind)).toEqual(['exposure', 'brightness-contrast', 'vibrance']);
    expect(pop?.[1]?.operations).toEqual([{ kind: 'exposure', exposureMilliEv: -180 }]);
  });
  // Everyday shop wording names the product and a colour or a darker finish; it means the same as the recolour and
  // brighten controls, on the subject alone.
  const navy = { hue: 223.6, saturation: 0.603, lightness: 0.237 };
  it.each([
    'make the mailbox navy blue', 'change the mailbox colour to navy', 'Change the mailbox color to navy blue',
    'make the lockers navy', 'turn the mailbox navy', 'paint the mailbox navy', 'colour the product navy',
    'change the colour of the mailbox to navy', 'change the colour to navy', 'change its colour to navy',
    'make the tan mailbox navy', 'Please make the locker navy.',
  ])('reads %j as a whole-subject recolour to navy', words => {
    const result = readSubjectBackgroundRequest(words, 'local');
    expect(result?.map(item => item.target)).toEqual(['subject']);
    const recolor = result?.[0]?.recolor;
    expect(recolor?.namesPart).toBe(false);
    expect(recolor?.destination[0]).toBeCloseTo(navy.hue, 0);
    expect(recolor?.destination[1]).toBeCloseTo(navy.saturation, 2);
    expect(recolor?.destination[2]).toBeCloseTo(navy.lightness, 2);
    expect(readSubjectBackgroundRequest(words, 'model')).toBeNull();
  });
  it.each(['make the locker doors navy', 'turn the lid red', 'make the left locker navy', 'make the small locker navy'])(
    'asks for a marked area when %j names one part of the product', words => {
      expect(readSubjectBackgroundRequest(words, 'local')?.[0]?.recolor?.namesPart).toBe(true);
    });
  it.each(['make the background navy', 'make the background navy blue', 'turn the background white'])(
    'keeps %j a background replacement', words => {
      const result = readSubjectBackgroundRequest(words, 'local');
      expect(result?.map(item => item.target)).toEqual(['background']);
      expect(result?.[0]?.recolor).toBeUndefined();
    });
  it.each(['make the photo blue', 'make it blue', 'make the sky blue', 'make the water blue', 'make the grass green',
    'make the image black and white', 'turn the photo black and white', 'make it warmer', 'more blue', 'blue', 'color grade it teal',
    'make the room navy', 'change the lighting to warm white', 'change the colour of the background to navy', 'make the portrait blue'])(
    'never reads whole-photo or scene colour wording %j as a subject recolour', words => {
      expect(readSubjectBackgroundRequest(words, 'local')?.some(item => item.recolor) ?? false).toBe(false);
    });
  it.each([
    ['make the locker darker', -350], ['make the product darker', -350], ['darken the locker', -350], ['darken the product', -350],
    ['dim the mailbox', -350], ['darken the subject', -350], ['darker product', -350], ['make the lockers a bit darker', -120],
    ['darken the mailbox slightly', -120], ['make the locker a little brighter', 120],
  ] as const)('darkens or brightens only the subject for %j', (words, exposureMilliEv) => {
    expect(readSubjectBackgroundRequest(words, 'local')).toEqual([{ target: 'subject', operations: [{ kind: 'exposure', exposureMilliEv }] }]);
  });
  it.each(['blur the sky', 'darken the grass', 'brighten her dress', 'warm up the car', 'blur the background behind the car',
    'brighten the subject and erase the sign', 'darken the background without changing its color',
    'darken the background, keeping the mailboxes blue', 'do not blur the background', 'make it pop', 'keep the subject unchanged', 'more', 'less', ''])(
    'does not discard unserved meaning from %s', text => {
    expect(readSubjectBackgroundRequest(text, 'local')).toBeNull();
  });
});

import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1, creativeAssignmentGraphFixtureV1, creativeAssignmentRegionFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { combineSubjectBackgroundCapabilitiesV1, floorShadowOfRegionV1, issueSubjectBackgroundCapabilityV1, subjectBackgroundCapabilityAdmitsV1 } from './subjectBackgroundCapability';
import { interpretSubjectBackgroundRequestV1 } from './subjectBackgroundRequest';
import { creativeAssignmentGraphSupportV1 } from '@/lib/automation/agent/creativePartner/capabilityRelease';

describe('private local subject capability', () => {
  it('keeps each area with the shadow its own mask carries, also when tickets are joined', () => {
    const attempt = creativeAssignmentAttemptFixtureV1(), region = creativeAssignmentRegionFixtureV1(), other = { ...region, regionId: 'other', acceptanceId: 'other' };
    const shadow = { floorShadow: '1x1:/w==', floorShadowPlace: [1, 0, 0, 0, 1, 0] };
    const joined = combineSubjectBackgroundCapabilitiesV1([issueSubjectBackgroundCapabilityV1(attempt, [region], () => shadow)!, issueSubjectBackgroundCapabilityV1(attempt, [other])!])!;
    expect(floorShadowOfRegionV1(joined, region)).toEqual(shadow);
    expect(floorShadowOfRegionV1(joined, other)).toBeNull();
    expect(floorShadowOfRegionV1(joined, { ...region, maskGeneration: region.maskGeneration + 1 })).toBeNull();
    expect(floorShadowOfRegionV1(undefined, region)).toBeNull();
  });

  it('replaces the earlier colour on the same subject and admits the new treatment only on its private region', () => {
    const attempt = creativeAssignmentAttemptFixtureV1(), region = creativeAssignmentRegionFixtureV1();
    const capability = issueSubjectBackgroundCapabilityV1(attempt, [region])!;
    const request = { attempt, brief: { ...creativeAssignmentBriefFixtureV1(), clauses: [] },
      graph: { ...creativeAssignmentGraphFixtureV1(), regions: [], operations: [] }, currentDraft: null,
      scope: { kind: 'whole-photo' as const }, text: 'recolour the product green', subjectBackgroundCapability: capability };
    const previous = interpretSubjectBackgroundRequestV1(request, [{ target: 'subject', region,
      recolorOperation: { ...COLOR_NEUTRAL, kind: 'color-range', bluesHuePermille: -520 } }]);
    expect(previous.code).toBe('interpreted');
    if (previous.code !== 'interpreted') return;
    const next = interpretSubjectBackgroundRequestV1({ ...request, graph: previous.graph, brief: previous.brief,
      text: 'recolour the product navy' }, [{ target: 'subject', region, recolorOperation: {
        kind: 'recolor', redByte: 24, greenByte: 44, blueByte: 97, referenceLumaPermille: 641, amountPermille: 1000,
      } }]);
    expect(next.code).toBe('interpreted');
    if (next.code !== 'interpreted') return;
    expect(next.graph.operations.map(op => op.kind)).toEqual(['recolor']);
    expect(next.brief.clauses.map(clause => clause.operation?.kind)).toEqual(['recolor']);
    const support = { graph: next.graph, source: attempt.source };
    expect(creativeAssignmentGraphSupportV1({ ...support, attemptOrigin: 'local', subjectBackgroundCapability: capability }).support).toBe('executable');
    expect(creativeAssignmentGraphSupportV1({ ...support, attemptOrigin: 'local' }).support).toBe('guided');
    expect(creativeAssignmentGraphSupportV1({ ...support, attemptOrigin: 'model', subjectBackgroundCapability: capability }).support).toBe('guided');
    expect(creativeAssignmentGraphSupportV1({ ...support, attemptOrigin: 'local', graph: { ...next.graph, regions: [],
      operations: next.graph.operations.map(op => ({ ...op, scope: { kind: 'whole-photo' } })) },
    }).support).toBe('guided');
  });

  it('retires the matching area question once the native region resolves that step', () => {
    const attempt = creativeAssignmentAttemptFixtureV1();
    const region = creativeAssignmentRegionFixtureV1();
    const brief = creativeAssignmentBriefFixtureV1();
    const pending = { ...brief.clauses[0]!, wording: 'Darken the background', operation: null,
      support: 'needs-target' as const, assessment: 'unserved' as const };
    const result = interpretSubjectBackgroundRequestV1({
      attempt, graph: { ...creativeAssignmentGraphFixtureV1(), regions: [], operations: [] },
      brief: { ...brief, clauses: [pending, { ...pending, clauseId: 'clause-2', wording: 'brighten the face' }] },
      currentDraft: null, scope: { kind: 'whole-photo' }, text: 'darken the background', stepOffset: 8,
      subjectBackgroundCapability: issueSubjectBackgroundCapabilityV1(attempt, [region])!,
    }, [{ target: 'background', region }]);
    expect(result.code).toBe('interpreted');
    if (result.code !== 'interpreted') return;
    expect(result.brief.clauses.map(clause => [clause.wording, clause.support])).toEqual([
      ['brighten the face', 'needs-target'], ['darken the background', 'executable'],
    ]);
  });

  it('admits the exact local region and rejects copies of authority, changed regions and model origin', () => {
    const attempt = creativeAssignmentAttemptFixtureV1(), region = creativeAssignmentRegionFixtureV1();
    const capability = issueSubjectBackgroundCapabilityV1(attempt, [region]);
    expect(capability).not.toBeNull();
    const request = { attempt, brief: { ...creativeAssignmentBriefFixtureV1(), clauses: [] }, graph: { ...creativeAssignmentGraphFixtureV1(), regions: [], operations: [] }, currentDraft: null, scope: { kind: 'whole-photo' as const }, text: 'blur the background', subjectBackgroundCapability: capability! };
    const binding = [{ target: 'background' as const, region }];
    const result = interpretSubjectBackgroundRequestV1(request, binding);
    expect(result.code).toBe('interpreted');
    if (result.code !== 'interpreted') return;
    expect(creativeAssignmentGraphSupportV1({ graph: result.graph, source: attempt.source, subjectBackgroundCapability: capability!, attemptOrigin: 'local' }).support).toBe('executable');
    expect(creativeAssignmentGraphSupportV1({ graph: result.graph, source: attempt.source, subjectBackgroundCapability: capability!, attemptOrigin: 'model' }).support).not.toBe('executable');
    const repeated = interpretSubjectBackgroundRequestV1({ ...request, graph: result.graph, brief: result.brief, text: 'soften the background' }, binding);
    expect(repeated.code).toBe('interpreted');
    if (repeated.code === 'interpreted') {
      expect(repeated.brief.clauses).toHaveLength(1);
      expect(repeated.brief.clauses[0]!.clauseId).toBe(result.brief.clauses[0]!.clauseId);
      expect(repeated.graph.operations).toHaveLength(1);
    }
    expect(interpretSubjectBackgroundRequestV1({ ...request, subjectBackgroundCapability: { ...capability! } }, binding).code).toBe('refused');
    expect(interpretSubjectBackgroundRequestV1(request, [{ ...binding[0]!, region: { ...region, maskDigest: 'changed' } }]).code).toBe('refused');
    expect(interpretSubjectBackgroundRequestV1({ ...request, attempt: { ...attempt, origin: 'model' } }, binding).code).toBe('refused');
    expect(issueSubjectBackgroundCapabilityV1({ ...attempt, origin: 'model' }, [region])).toBeNull();
    const layeredAttempt = { ...attempt, source: { ...attempt.source, sourceTier: 'S3' as const } };
    const layeredRegion = { ...region, source: layeredAttempt.source };
    const layeredTicket = issueSubjectBackgroundCapabilityV1(layeredAttempt, [layeredRegion])!;
    const layeredGraph = { ...result.graph, regions: [layeredRegion] };
    expect(creativeAssignmentGraphSupportV1({ graph: layeredGraph, source: layeredAttempt.source, subjectBackgroundCapability: layeredTicket, attemptOrigin: 'local' }).support).toBe('executable');
    expect(creativeAssignmentGraphSupportV1({ graph: layeredGraph, source: layeredAttempt.source }).support).toBe('guided');
    const later = { ...attempt, source: { ...attempt.source, historyEpoch: attempt.source.historyEpoch + 1 } };
    expect(issueSubjectBackgroundCapabilityV1(later, [region])).toBeNull();
    const laterRegion = { ...region, regionId: 'region-2', source: later.source };
    const laterTicket = issueSubjectBackgroundCapabilityV1(later, [laterRegion])!;
    const combined = combineSubjectBackgroundCapabilitiesV1([capability!, laterTicket])!;
    expect(subjectBackgroundCapabilityAdmitsV1(combined, 'local', region)).toBe(true);
    expect(subjectBackgroundCapabilityAdmitsV1(combined, 'local', laterRegion)).toBe(true);
    expect(combineSubjectBackgroundCapabilitiesV1([capability!, { ...laterTicket }])).toBeNull();
  });
  it('expresses starting blur in reference document units and recognizes strong and gentle blur on real sizes', () => {
    const small = readSubjectBackgroundRequest('blur the background', 'local', { width: 500, height: 500 })![0]!.operations[0]!;
    const large = readSubjectBackgroundRequest('blur the background strong', 'local', { width: 1500, height: 2000 })![0]!.operations[0]!;
    const gentlePortrait = readSubjectBackgroundRequest('blur the background a little', 'local', { width: 3392, height: 5080 })![0]!.operations[0]!;
    expect(small).toEqual({ kind: 'gaussian-blur', stdDevMilliPixels: 12000 });
    expect(large).toEqual({ kind: 'gaussian-blur', stdDevMilliPixels: 18000 });
    expect(gentlePortrait).toEqual({ kind: 'gaussian-blur', stdDevMilliPixels: 5800 });
    expect(readSubjectBackgroundRequest('blur the background a lot', 'local', { width: 2000, height: 1500 })![0]!.operations[0]).toEqual({ kind: 'gaussian-blur', stdDevMilliPixels: 18000 });
  });
  it('boosts product stand-out without dimming white studio sweeps while separating scene subjects', () => {
    const product = readSubjectBackgroundRequest('make the product stand out', 'local', { width: 4000, height: 5000 });
    expect(product?.map(item => item.target)).toEqual(['subject']);
    expect(product?.[0]?.operations.map(op => op.kind)).toEqual(['brightness-contrast', 'vibrance', 'shadows-highlights']);
    const studioSubject = readSubjectBackgroundRequest('make the subject pop', 'local', { width: 4000, height: 5000 }, { studioLightBackground: true });
    expect(studioSubject?.map(item => item.target)).toEqual(['subject']);
    const dogPop = readSubjectBackgroundRequest('make the dog pop', 'local', { width: 4000, height: 5000 });
    expect(dogPop?.map(item => item.target)).toEqual(['subject', 'background']);
    const nearWhite = readSubjectBackgroundRequest('make the background white', 'local', { width: 4000, height: 5000 }, { nearWhiteBackground: true });
    expect(nearWhite?.[0]?.operations.map(op => op.kind)).toEqual(['exposure', 'vibrance']);
  });
  it('keeps an explicitly pure white backdrop as a solid fill even over a light source', () => {
    const intent = readSubjectBackgroundRequest('make the background pure white', 'local', undefined, { nearWhiteBackground: true });
    expect(intent?.[0]?.operations).toEqual([
      { kind: 'color-fill', redByte: 255, greenByte: 255, blueByte: 255, opacityPermille: 1000, transparentPermille: 0 },
    ]);
  });
  it('drafts only the background when the request explicitly protects the foreground product', () => {
    const plain = readSubjectBackgroundRequest('make the background pure white', 'local');
    expect(plain?.[0]?.target).toBe('background');
    expect(readSubjectBackgroundRequest('Make the background pure white without touching the locker', 'local')).toEqual(plain);
    expect(readSubjectBackgroundRequest('Make the background pure white, leaving the mailbox unchanged', 'local')).toEqual(plain);
    expect(readSubjectBackgroundRequest('Make the background pure white without touching its shadow', 'local')).toBeNull();
    expect(readSubjectBackgroundRequest('Make the background pure white without touching the locker or the lettering', 'local')).toBeNull();
    expect(readSubjectBackgroundRequest('Make the background pure white without touching the locker', 'model')).toBeNull();
  });
});

describe('a subject or background plan that fails validation', () => {
  const attempt = creativeAssignmentAttemptFixtureV1(), region = creativeAssignmentRegionFixtureV1();
  const request = { attempt, brief: { ...creativeAssignmentBriefFixtureV1(), clauses: [] },
    graph: { ...creativeAssignmentGraphFixtureV1(), regions: [], operations: [] }, currentDraft: null,
    scope: { kind: 'whole-photo' as const }, text: 'blur the background',
    subjectBackgroundCapability: issueSubjectBackgroundCapabilityV1(attempt, [region])! };
  const binding = [{ target: 'background' as const, region }];
  afterEach(() => clearDiagnostics());

  it('refuses as an invalid plan, not a full draft, and names itself in the diagnostic log', () => {
    const result = interpretSubjectBackgroundRequestV1({ ...request, graph: { ...request.graph, operationOrder: 'bogus' as 'request' } }, binding);
    expect(result).toEqual({ code: 'refused', reason: 'invalid-plan' });
    expect(getDiagnostics().map(entry => [entry.code, entry.detail])).toEqual([['ask-refusal', 'subject-background-plan:invalid-plan']]);
  });

  it('still refuses for capacity when the graph has more operations than one draft carries', () => {
    const operations = Array.from({ length: 8 }, (_, index) => ({
      kind: 'exposure' as const, exposureMilliEv: 100 + index, instanceId: `full-${index}`, scope: { kind: 'whole-photo' as const },
    }));
    const result = interpretSubjectBackgroundRequestV1({ ...request, graph: { ...request.graph, operations } }, binding);
    expect(result).toEqual({ code: 'refused', reason: 'capacity' });
    expect(getDiagnostics().map(entry => entry.detail)).toEqual(['subject-background-plan:capacity']);
  });
});

// say-yes: a subject or background request drafts with the subject the matte found; Ask asks on the photo only when it
// found no subject or two equally likely ones.
import { pickSubjectBackgroundTargetV1, subjectCandidateBoxesV1 } from './subjectBackgroundPreparation';

describe('draft first, ask on the photo only when there is no one subject', () => {
  it('drafts with a found subject, rough edge or not, and leaves no pick pending', () => {
    expect(pickSubjectBackgroundTargetV1({ status: 'ready', refusalReason: null, ambiguousSubject: false })).toEqual({ kind: 'draft' });
  });
  it('asks on the photo with the candidates when no subject or two likely subjects were found', () => {
    expect(pickSubjectBackgroundTargetV1({ status: 'no-subject', refusalReason: null, ambiguousSubject: false }))
      .toEqual({ kind: 'ask-on-photo', reason: 'no-subject', candidates: [] });
    const candidates = [{ x: 0, y: 0, width: 2, height: 2 }, { x: 5, y: 0, width: 2, height: 2 }];
    expect(pickSubjectBackgroundTargetV1({ status: 'no-subject', refusalReason: 'more-than-one-product', ambiguousSubject: false, candidates }))
      .toEqual({ kind: 'ask-on-photo', reason: 'two-subjects', candidates });
    expect(pickSubjectBackgroundTargetV1({ status: 'ready', refusalReason: null, ambiguousSubject: true, candidates }))
      .toEqual({ kind: 'ask-on-photo', reason: 'two-subjects', candidates });
  });
  it('neither drafts nor asks for a photo no click can separate, and waits while the matte is prepared', () => {
    for (const status of ['too-large', 'unsupported', 'translucent', 'unavailable'] as const) {
      expect(pickSubjectBackgroundTargetV1({ status, refusalReason: null, ambiguousSubject: false })).toEqual({ kind: 'refused' });
    }
    expect(pickSubjectBackgroundTargetV1({ status: 'preparing', refusalReason: null, ambiguousSubject: false })).toEqual({ kind: 'wait' });
  });
  it('lights each separate piece of the matte, largest first', () => {
    const alpha = new Uint8Array(8 * 4);
    for (const at of [0, 1, 8, 9, 13, 14, 15, 21, 22, 23, 29, 30, 31]) alpha[at] = 255;
    expect(subjectCandidateBoxesV1(alpha, 8, 4)).toEqual([{ x: 5, y: 1, width: 3, height: 3 }, { x: 0, y: 0, width: 2, height: 2 }]);
    expect(subjectCandidateBoxesV1(alpha, 8, 4, 1)).toHaveLength(1);
  });
  it('a click after the draft replaces the subject: one background draft, not two', () => {
    const attempt = creativeAssignmentAttemptFixtureV1(), found = { ...creativeAssignmentRegionFixtureV1(), provenance: 'local-match' as const };
    const clicked = { ...found, regionId: 'clicked', acceptanceId: 'clicked', maskDigest: 'a8:9x5:45:1:3' };
    const capability = combineSubjectBackgroundCapabilitiesV1([issueSubjectBackgroundCapabilityV1(attempt, [found])!, issueSubjectBackgroundCapabilityV1(attempt, [clicked])!])!;
    const request = { attempt, brief: { ...creativeAssignmentBriefFixtureV1(), clauses: [] },
      graph: { ...creativeAssignmentGraphFixtureV1(), regions: [], operations: [] }, currentDraft: null,
      scope: { kind: 'whole-photo' as const }, text: 'make the background white', subjectBackgroundCapability: capability };
    const draft = interpretSubjectBackgroundRequestV1(request, [{ target: 'background', region: found }]);
    if (draft.code !== 'interpreted') throw new Error(draft.reason);
    const redrafted = interpretSubjectBackgroundRequestV1({ ...request, graph: draft.graph, brief: draft.brief,
      supersededBackgroundRegionIds: new Set([found.regionId]) }, [{ target: 'background', region: clicked }]);
    if (redrafted.code !== 'interpreted') throw new Error(redrafted.reason);
    expect(redrafted.graph.operations).toMatchObject([{ kind: 'color-fill', scope: { kind: 'region', regionId: 'clicked' } }]);
    expect(redrafted.brief.clauses.filter(clause => clause.operation?.kind === 'color-fill')).toHaveLength(1);
  });
});
