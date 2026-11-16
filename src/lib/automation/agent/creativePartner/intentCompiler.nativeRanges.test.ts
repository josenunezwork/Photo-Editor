import { describe, expect, it } from 'vitest';
import { getOpDefinition } from '@/engine/ops/registry';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1 } from './assignmentFixtures';
import type { CreativeAssignmentGraphV1 } from './assignmentTypes';
import { CREATIVE_ASSIGNMENT_CP2_FIELD_RANGES_V1, CREATIVE_ASSIGNMENT_OPERATION_FIELD_RANGES_V1, creativeAssignmentFieldRangesV1 } from './assignmentValidation';
import {
  CREATIVE_ASSIGNMENT_STEPS_V1, interpretCreativeAssignmentForModelV1, interpretCreativeAssignmentLocallyV1, type CreativeAssignmentConversationV1,
} from './intentCompiler';
import { creativePartnerProviderToolV1 } from './providerPrompt';
import { parseCreativePartnerProviderProposalV1 } from './providerResponse';
import { describeCreativeAssignmentDraftReplyV1, describeCreativeAssignmentUnchangedHintV1 } from './replyLine';
import { mapCreativeAssignmentTreatmentV1 } from './treatmentMapping';

/**
 * ADR 0099: on the device, the words a person types may set the native effect's own range; the model
 * route keeps `.codex/cp2-runtime-and-capabilities.md` § 2. Black and white is reachable on the device.
 */
const EMPTY: CreativeAssignmentGraphV1 = { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), operations: [], regions: [], protection: null };
function run(text: string, graph: CreativeAssignmentGraphV1 = EMPTY, conversation?: CreativeAssignmentConversationV1, origin: 'local' | 'model' = 'local') {
  const input = { attempt: { ...creativeAssignmentAttemptFixtureV1(), origin }, brief: { ...creativeAssignmentBriefFixtureV1(), clauses: [] },
    graph, currentDraft: null, scope: { kind: 'whole-photo' as const }, text, ...conversation ? { conversation } : {} };
  const result = origin === 'model' ? interpretCreativeAssignmentForModelV1(input) : interpretCreativeAssignmentLocallyV1(input);
  if (result.code !== 'interpreted') throw new Error(`${text}: ${result.reason}`);
  return result;
}
const field = (graph: CreativeAssignmentGraphV1, kind: string, name: string) =>
  (graph.operations.find(operation => operation.kind === kind) as unknown as Record<string, number> | undefined)?.[name];
/** What the coordinator records after a named change: its before and after, and its wording. */
function named(text: string, base: CreativeAssignmentGraphV1 = EMPTY) {
  const result = run(text, base);
  const conversation: CreativeAssignmentConversationV1 = { lastChange: { before: base, after: result.graph, wordings: [text] }, lastStep: { before: base, after: result.graph } };
  return { graph: result.graph, conversation };
}

/** The six qualities ADR 0099 widens, with the native effect parameter each maps to and its unit. */
const WIDENED = [
  ['Make it warmer', 'temperature', 'temperaturePermille', 'color-temperature', 'temperature', 1000],
  ['Make it cooler', 'temperature', 'temperaturePermille', 'color-temperature', 'temperature', 1000],
  ['Brighter', 'exposure', 'exposureMilliEv', 'exposure', 'exposure', 1000],
  ['Darker', 'exposure', 'exposureMilliEv', 'exposure', 'exposure', 1000],
  ['More contrast', 'brightness-contrast', 'contrastPermille', 'brightness-contrast', 'contrast', 1000],
  ['Less contrast please', 'brightness-contrast', 'contrastPermille', 'brightness-contrast', 'contrast', 1000],
  ['More vibrance', 'vibrance', 'vibrancePermille', 'vibrance', 'vibrance', 1000],
  ['More saturation', 'vibrance', 'saturationPermille', 'vibrance', 'saturation', 1000],
  ['More clarity', 'clarity', 'amountPermille', 'clarity', 'amount', 1000],
] as const;

describe('ADR 0099: the on-device ranges are the native effects’ own', () => {
  it.each(WIDENED)('%s: the admitted range is the registry slider range of %s.%s', (_text, kind, name, type, param, unit) => {
    const spec = getOpDefinition(type).params.find(item => item.name === param)!;
    expect(spec.kind).toBe('slider');
    const range = CREATIVE_ASSIGNMENT_OPERATION_FIELD_RANGES_V1[kind]!.find(([key]) => key === name)!;
    expect([range[1] / unit, range[2] / unit]).toEqual([(spec as { min: number }).min, (spec as { max: number }).max]);
  });

  it.each(WIDENED)('%s: "more" has at least three steps past the default and the last lands on the native limit', (text, kind, name) => {
    let { graph, conversation } = named(text);
    const values = [field(graph, kind, name)!];
    for (let step = 0; step < 64; step += 1) {
      const next = run('more', graph, conversation);
      if (field(next.graph, kind, name) === values[values.length - 1]) {
        // The step that cannot move the draft is answered with the at-limit hint, naming the quality.
        const operation = next.brief.clauses.find(clause => clause.operation?.kind === kind)!.operation!;
        expect(describeCreativeAssignmentUnchangedHintV1([operation])).toMatchObject({ reason: 'at-limit' });
        break;
      }
      values.push(field(next.graph, kind, name)!);
      conversation = { ...conversation, lastStep: { before: graph, after: next.graph } };
      graph = next.graph;
    }
    expect(values.length - 1).toBeGreaterThanOrEqual(3);
    const range = CREATIVE_ASSIGNMENT_OPERATION_FIELD_RANGES_V1[kind]!.find(([key]) => key === name)!;
    expect([range[1], range[2]]).toContain(values[values.length - 1]);
    // Every step is still a value the native effect accepts exactly.
    for (const value of values) {
      const operation = graph.operations.find(item => item.kind === kind)!;
      const { instanceId: _id, scope: _scope, ...plain } = { ...operation, [name]: value };
      expect(mapCreativeAssignmentTreatmentV1(plain as never, 'probe')).not.toBeNull();
    }
  });

  it('walks "make it warmer" → "more" ×3 → "less" as 480, 720, 960, 1000, 840', () => {
    const { conversation, graph: start } = named('make it warmer');
    let graph = start;
    const seen = [field(graph, 'temperature', 'temperaturePermille')];
    for (const text of ['more', 'more', 'more', 'less']) {
      graph = run(text, graph, conversation).graph;
      seen.push(field(graph, 'temperature', 'temperaturePermille'));
    }
    expect(seen).toEqual([480, 720, 960, 1000, 840]);
  });

  it('keeps every default step as the previous lane measured it', () => {
    expect(CREATIVE_ASSIGNMENT_STEPS_V1.temperature.steps).toEqual([['temperature', 'temperaturePermille', 480, 160]]);
    expect(CREATIVE_ASSIGNMENT_STEPS_V1.vibrance.steps).toEqual([['vibrance', 'vibrancePermille', 250, 80]]);
    expect(CREATIVE_ASSIGNMENT_STEPS_V1.saturation.steps).toEqual([['vibrance', 'saturationPermille', 150, 50]]);
    expect(CREATIVE_ASSIGNMENT_STEPS_V1.contrast.steps).toEqual([['brightness-contrast', 'contrastPermille', 150, 50]]);
    expect(CREATIVE_ASSIGNMENT_STEPS_V1.clarity.steps).toEqual([['clarity', 'amountPermille', 150, 50]]);
    expect(CREATIVE_ASSIGNMENT_STEPS_V1.exposure.steps).toEqual([['exposure', 'exposureMilliEv', 350, 120]]);
  });

  it('takes a number the person wrote anywhere inside the native range, and still asks past it', () => {
    expect(run('Set temperature to 90%').graph.operations).toMatchObject([{ kind: 'temperature', temperaturePermille: 900 }]);
    expect(run('Set contrast to 80%').graph.operations).toMatchObject([{ kind: 'brightness-contrast', contrastPermille: 800 }]);
    expect(run('Set saturation to -100%').graph.operations).toMatchObject([{ kind: 'vibrance', saturationPermille: -1000 }]);
    expect(run('Set exposure to 3 EV').graph.operations).toMatchObject([{ kind: 'exposure', exposureMilliEv: 3000 }]);
    for (const text of ['Set temperature to 101%', 'Set exposure to 9 EV', 'Set clarity to -101%']) {
      expect(run(text).brief.clauses.map(clause => clause.support), text).toEqual(['needs-clarification']);
    }
  });
});

describe('ADR 0099: black and white on the device', () => {
  const GREY = [{ kind: 'vibrance', vibrancePermille: 0, saturationPermille: -1000 }];
  it.each(['black and white', 'Make it black and white', 'monochrome', 'grayscale', 'greyscale', 'b&w', 'B&W please', 'desaturate it', 'black & white'])('"%s" drafts full desaturation', text => {
    const result = run(text);
    expect(result.graph.operations.map(({ instanceId: _id, scope: _scope, ...value }) => value)).toEqual(GREY);
    expect(result.brief.clauses.map(clause => clause.support)).toEqual(['executable']);
    expect(describeCreativeAssignmentDraftReplyV1({ text, before: EMPTY, after: result.graph })?.text).toBe('Black and white');
  });

  it('sets vibrance to zero too, because the native effect is grey only at saturation −1 with vibrance 0', () => {
    const vivid = run('More vibrance').graph;
    expect(field(run('black and white', vivid).graph, 'vibrance', 'vibrancePermille')).toBe(0);
    expect(field(run('black and white', vivid).graph, 'vibrance', 'saturationPermille')).toBe(-1000);
  });

  it('names the film look as a second sentence only when the person names film', () => {
    const result = run('black and white film');
    expect(field(result.graph, 'vibrance', 'saturationPermille')).toBe(-1000);
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'black and white film', before: EMPTY, after: result.graph })?.text)
      .toBe('Black and white. For grain and a vignette too, choose B&W Film in Looks.');
    expect(field(run('B&W Film').graph, 'vibrance', 'saturationPermille')).toBe(-1000);
    // "Film" with anything else is still a look Ask cannot draft, not a recipe with a word left over.
    expect(run('Give it a vintage film look').brief.clauses.map(clause => clause.support)).toEqual(['unsupported']);
  });

  it('keeps "less saturated" and "muted" as partial steps', () => {
    expect(field(run('less saturated').graph, 'vibrance', 'saturationPermille')).toBe(-50);
    expect(field(run('muted').graph, 'vibrance', 'saturationPermille')).toBe(-150);
    expect(field(run('a bit muted').graph, 'vibrance', 'saturationPermille')).toBe(-50);
  });

  it('brings colour back after black and white', () => {
    const { graph, conversation } = named('black and white');
    expect(field(run('more colour', graph, conversation).graph, 'vibrance', 'saturationPermille')).toBe(-850);
    expect(field(run('a bit of colour back', graph, conversation).graph, 'vibrance', 'saturationPermille')).toBe(-950);
    expect(field(run('add some color back', graph, conversation).graph, 'vibrance', 'saturationPermille')).toBe(-850);
    // A bare follow-up refers to the last change: "less" black and white is a third of the colour back.
    expect(field(run('less', graph, conversation).graph, 'vibrance', 'saturationPermille')).toBe(-667);
    expect(field(run('undo that', graph, conversation).graph, 'vibrance', 'saturationPermille')).toBe(0);
  });

  it('asks rather than guessing a strength for black and white', () => {
    for (const text of ['a bit more black and white', 'slightly monochrome', 'less grayscale']) {
      expect(run(text).brief.clauses.map(clause => clause.support), text).toEqual(['needs-clarification']);
    }
  });
});

describe('ADR 0099: the model route keeps CP2 § 2', () => {
  it('offers the model exactly the CP2 ranges and never the native ones', () => {
    expect(creativeAssignmentFieldRangesV1('model')).toBe(CREATIVE_ASSIGNMENT_CP2_FIELD_RANGES_V1);
    expect(creativeAssignmentFieldRangesV1('local')).toBe(CREATIVE_ASSIGNMENT_OPERATION_FIELD_RANGES_V1);
    expect(CREATIVE_ASSIGNMENT_CP2_FIELD_RANGES_V1.temperature).toEqual([['temperaturePermille', -600, 600], ['tintPermille', -250, 250]]);
    expect(CREATIVE_ASSIGNMENT_CP2_FIELD_RANGES_V1.vibrance).toEqual([['vibrancePermille', -400, 400], ['saturationPermille', -400, 400]]);
    expect(CREATIVE_ASSIGNMENT_CP2_FIELD_RANGES_V1['brightness-contrast']).toEqual([['brightnessPermille', -300, 300], ['contrastPermille', -300, 300]]);
    expect(CREATIVE_ASSIGNMENT_CP2_FIELD_RANGES_V1.clarity).toEqual([['amountPermille', -300, 300], ['radiusPixels', 1, 64]]);
    expect(CREATIVE_ASSIGNMENT_CP2_FIELD_RANGES_V1.exposure).toEqual([['exposureMilliEv', -2000, 2000]]);
    const tool = JSON.stringify(creativePartnerProviderToolV1({ purpose: 'proposal', requestId: 'r', operations: ['temperature', 'vibrance'] } as never));
    expect(tool).toContain('"temperaturePermille":{"type":"integer","minimum":-600,"maximum":600}');
    expect(tool).toContain('"saturationPermille":{"type":"integer","minimum":-400,"maximum":400}');
  });

  it.each([[600, true], [-600, true], [601, false], [1000, false]] as const)('admits a model proposal of warmth %d ‰ only inside CP2 § 2 (%s)', (value, admitted) => {
    const request = { purpose: 'proposal', requestId: 'request-1', operations: ['temperature', 'vibrance'] } as never;
    const reply = (operation: Record<string, unknown>) => ({ version: 'creative-partner-proposal-v1', requestId: 'request-1', candidates: [{ operations: [operation] }] });
    expect(parseCreativePartnerProviderProposalV1(reply({ kind: 'temperature', temperaturePermille: value, tintPermille: 0 }), request) !== null).toBe(admitted);
    // …and never black and white, which only a person's own words on the device may ask for.
    expect(parseCreativePartnerProviderProposalV1(reply({ kind: 'vibrance', vibrancePermille: 0, saturationPermille: -1000 }), request)).toBeNull();
  });

  it('holds model-route intent values inside CP2 and leaves black and white unserved there', () => {
    const warm = run('Make it warmer', EMPTY, undefined, 'model');
    const operation = warm.brief.clauses[0]!.operation as unknown as Record<string, number>;
    expect(operation.temperaturePermille).toBe(480);
    const warmer = run('Set temperature to 70%', EMPTY, undefined, 'model');
    expect(warmer.brief.clauses.map(clause => clause.support)).toEqual(['needs-clarification']);
    // A stepped model-route value is held at CP2's edge, not the native one.
    const warmGraph = run('Make it warmer').graph;
    expect((run('warmer again', warmGraph, undefined, 'model').brief.clauses[0]!.operation as unknown as Record<string, number>).temperaturePermille).toBe(600);
    expect(run('black and white', EMPTY, undefined, 'model').brief.clauses.map(clause => clause.support)).toEqual(['unsupported']);
    // A shipped look past CP2 is not a model intent either (Bleach Bypass sets saturation −55 %).
    expect(run('Bleach Bypass', EMPTY, undefined, 'model').brief.clauses.map(clause => clause.support)).toEqual(['unsupported']);
    expect(run('Bleach Bypass').graph.operations.length).toBe(3);
  });
});
