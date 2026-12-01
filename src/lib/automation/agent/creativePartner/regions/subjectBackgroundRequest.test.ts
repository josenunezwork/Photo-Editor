import { describe, expect, it } from 'vitest';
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
  it.each(['blur the sky', 'darken the grass', 'brighten her dress', 'warm up the car', 'blur the background behind the car',
    'brighten the subject and erase the sign', 'darken the background without changing its color',
    'darken the background, keeping the mailboxes blue', 'do not blur the background', 'make it pop', 'keep the subject unchanged', 'more', 'less', ''])(
    'does not discard unserved meaning from %s', text => {
    expect(readSubjectBackgroundRequest(text, 'local')).toBeNull();
  });
});

import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1, creativeAssignmentGraphFixtureV1, creativeAssignmentRegionFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { combineSubjectBackgroundCapabilitiesV1, issueSubjectBackgroundCapabilityV1, subjectBackgroundCapabilityAdmitsV1 } from './subjectBackgroundCapability';
import { interpretSubjectBackgroundRequestV1 } from './subjectBackgroundRequest';
import { creativeAssignmentGraphSupportV1 } from '@/lib/automation/agent/creativePartner/capabilityRelease';

describe('private local subject capability', () => {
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
