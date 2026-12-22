import { describe, expect, it } from 'vitest';
import { readCreativeAssignmentCompoundStepsV1 } from '@/lib/automation/agent/creativePartner/compoundSteps';
import {
  creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1, creativeAssignmentGraphFixtureV1,
} from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { interpretCreativeAssignmentLocallyV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { readSubjectBackgroundRequest } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundRequest';
import { askCompoundHandoffs } from './askEnginePrompt';
import { askOnDeviceGraphV1, askOnDeviceServesV1 } from './askOnDevice';

const attempt = creativeAssignmentAttemptFixtureV1();
const photo = { source: attempt.source };

function compile(text: string) {
  const result = interpretCreativeAssignmentLocallyV1({
    attempt, text,
    graph: { ...creativeAssignmentGraphFixtureV1(), operations: [], regions: [] },
    brief: { ...creativeAssignmentBriefFixtureV1(), originalText: text, clauses: [] },
    currentDraft: null, scope: { kind: 'whole-photo' },
  });
  if (result.code !== 'interpreted') throw new Error(result.reason);
  return result;
}

describe('compound Ask request classes', () => {
  it.each([
    ['Brighten it, crop to square and warm it a little', ['exposure', 'crop', 'temperature']],
    ['Cool it, then brighten it', ['temperature', 'exposure']],
    ['Make it black and white, then add grain', ['vibrance', 'film-grain']],
    ['Straighten by 2 degrees and brighten it', ['straighten', 'exposure']],
  ])('drafts distinct operations in the submitted order for %s', (text, order) => {
    expect(compile(text).graph.operations.map(operation => operation.kind)).toEqual(order);
    expect(askOnDeviceServesV1(text, photo)).toBe(true);
  });

  it('shares a gentle qualifier between coordinated single-photo adjustments', () => {
    expect(compile('Make it a little brighter and warmer').graph.operations).toMatchObject([
      { kind: 'exposure', exposureMilliEv: 120 },
      { kind: 'temperature', temperaturePermille: 160 },
    ]);
    expect(compile('Make it a little brighter, then warmer').graph.operations[1]).toMatchObject({
      kind: 'temperature', temperaturePermille: 480,
    });
  });

  it('routes compound regional words through each native mask reader and binds the hardware exclusion', () => {
    const text = 'Recolor the locker green and darken the background, but keep the handles silver';
    const plan = readCreativeAssignmentCompoundStepsV1(text, photo.source);
    expect(plan.unboundProtection).toBeNull();
    expect(plan.steps).toEqual(['Recolor the locker green but keep the handles silver', 'darken the background']);
    expect(readSubjectBackgroundRequest(plan.steps[0]!, 'local')?.[0]?.recolor?.preserve).toBeTruthy();
    expect(readSubjectBackgroundRequest(plan.steps[1]!, 'local')?.[0]?.target).toBe('background');
    expect(askOnDeviceServesV1(text, photo)).toBe(true);
  });

  it('reads supported local steps before the engine can open for a compound', () => {
    for (const text of [
      'Remove the logo and make the background white', 'Crop to square and erase the shipping label',
      'Brighten it and add a plant and replace the floor with marble', 'Enhance and add a balloon',
    ]) {
      expect(askOnDeviceServesV1(text, photo), text).toBe(true);
    }
  });

  it('retains all unsupported generation edits, with their arguments, outside the native draft', () => {
    const text = 'Brighten it and add a plant and replace the floor with marble';
    expect(askCompoundHandoffs(text, compile(text).brief.clauses)).toMatchObject({
      engineWords: 'add a plant. replace the floor with marble', upscaleWords: null,
    });
  });

  it('keeps the local upscale action separate from the text removal send review', () => {
    const text = 'Remove the text, then upscale';
    expect(askOnDeviceServesV1(text, photo)).toBe(true);
    expect(askCompoundHandoffs(text, compile(text).brief.clauses)).toMatchObject({
      engineWords: 'Remove the text', upscaleWords: 'upscale',
    });
  });

  it('offers a separate sharing review for a corner logo when the other step can draft', () => {
    const text = 'Warm it and remove the small corner logo';
    expect(askCompoundHandoffs(text, compile(text).brief.clauses)).toMatchObject({
      engineWords: 'remove the small corner logo',
      upscaleWords: null,
    });
  });

  it('keeps the second removal target and the centring request in the handoff', () => {
    const text = 'Warm it, remove both gray captions on the left and the corner logo, and center it on a pure white 1000 × 1000 square';
    const { brief } = compile(text);
    const handoff = askCompoundHandoffs(text, brief.clauses);
    expect(handoff).toMatchObject({
      engineWords: 'remove both gray captions on the left and the corner logo. center it on a pure white 1000 × 1000 square',
      upscaleWords: null,
    });
    expect(brief.clauses.filter(clause => handoff?.clauseIds.includes(clause.clauseId)).map(clause => clause.wording))
      .toEqual(['remove both gray captions on the left', 'the corner logo', 'center it on a pure white 1000 × 1000 square']);
  });

  it('holds words whose protection cannot be mapped to a local step', () => {
    expect(readCreativeAssignmentCompoundStepsV1('Warm it, but keep the labels unchanged')).toEqual({
      steps: ['Warm it'], unboundProtection: 'keep the labels unchanged',
    });
  });

  it.each(['darken it, but not the background', 'darken it except the background', 'make it warmer but keep the product as it is',
    'darken it but not the label', 'darken it except the label'])('answers “%s” on the device, with no whole-photo stand-in', text => {
    expect(askOnDeviceServesV1(text, photo)).toBe(true);
    expect(askOnDeviceGraphV1(text, photo)).toBeNull();
  });
});
