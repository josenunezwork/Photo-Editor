import { describe, expect, it } from 'vitest';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1 } from './assignmentFixtures';
import type { CreativeAssignmentGraphV1 } from './assignmentTypes';
import { creativeAssignmentFieldChangesV1, interpretCreativeAssignmentForModelV1, interpretCreativeAssignmentLocallyV1, scaleCreativeAssignmentChangeV1 } from './intentCompiler';
import { parseCreativeAssignmentCp2OperationValueV1 } from './assignmentValidation';
import { mapCreativeAssignmentTreatmentV1 } from './treatmentMapping';
import { describeCreativeAssignmentDraftReplyV1 } from './replyLine';

const EMPTY: CreativeAssignmentGraphV1 = { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), operations: [], regions: [], protection: null };
const cases = [
  [['desaturate a bit', 'tone it down', 'too saturated', 'muted', 'more muted', 'make it muted'], ['vibrance.saturationPermille:-1']],
  [['more dramatic', 'deeper blacks', 'more punch'], ['brightness-contrast.contrastPermille:1']],
  [['less harsh', 'softer light', 'softer'], ['brightness-contrast.contrastPermille:-1', 'clarity.amountPermille:-1']],
  [['make colors richer', 'richer colors', 'richer colours'], ['vibrance.vibrancePermille:1']],
  [['underexpose', 'darken', 'dim it', 'too bright'], ['exposure.exposureMilliEv:-1']],
  [['overexpose', 'lighter', 'lighten', 'too dark'], ['exposure.exposureMilliEv:1']],
  [['make it flatter', 'flatter', 'flat'], ['brightness-contrast.contrastPermille:-1']],
  [['less yellow', 'make it less yellow', 'less orange', 'too warm', 'cool tones'], ['temperature.temperaturePermille:-1']],
  [['less blue', 'too cold', 'warm tones'], ['temperature.temperaturePermille:1']],
  [['tint it green'], ['temperature.tintPermille:-1']],
  [['pink tint', 'more magenta', 'less green'], ['temperature.tintPermille:1']],
  [['golden hour', 'sunset glow'], ['exposure.exposureMilliEv:1', 'temperature.temperaturePermille:1', 'temperature.tintPermille:1', 'vibrance.vibrancePermille:1']],
  [['make it look like winter'], ['exposure.exposureMilliEv:1', 'temperature.temperaturePermille:-1', 'vibrance.saturationPermille:-1']],
  [['autumn tones'], ['temperature.temperaturePermille:1', 'vibrance.vibrancePermille:1']],
  [['pastel'], ['brightness-contrast.brightnessPermille:1', 'brightness-contrast.contrastPermille:-1', 'vibrance.saturationPermille:-1']],
  [['night look'], ['exposure.exposureMilliEv:-1', 'temperature.temperaturePermille:-1', 'vibrance.saturationPermille:-1']],
  [['high key'], ['exposure.exposureMilliEv:1', 'brightness-contrast.contrastPermille:-1']],
  [['low key'], ['exposure.exposureMilliEv:-1', 'brightness-contrast.contrastPermille:1']],
  [['noir', 'bw high contrast', 'high contrast black and white'], ['brightness-contrast.contrastPermille:1', 'vibrance.saturationPermille:-1']],
  [['crisper', 'crisp'], ['sharpen.scalePermille:1']],
  [['punchier'], ['brightness-contrast.contrastPermille:1', 'vibrance.vibrancePermille:1']],
  [['more colour', 'more color'], ['vibrance.saturationPermille:1']],
  [['colourful', 'vivid'], ['vibrance.vibrancePermille:1', 'vibrance.saturationPermille:1']],
] as const;
const served = cases.flatMap(([texts, signs]) => texts.map(text => ({ text, signs })));
const refused = [
  'shadows', 'highlights', 'dehaze', 'noise', 'hdr', 'duotone', 'neon',
  'crop', 'rotate', 'straighten', 'flip', 'remove a person', 'whiten teeth', 'smooth skin', 'blur the background',
  'make the sky bluer', 'make the grass greener', 'enhance', 'fix the lighting', 'auto', 'make it better', 'kodak', 'polaroid',
  'make it look like film', 'vintage film look', 'pastel sky',
  'warm sunset', 'dramatic', 'cool cinematic', 'not warmer', 'too matte', 'way too faded', 'a bit too matte',
];
function request(text: string, graph = EMPTY, origin: 'local' | 'model' = 'local') {
  return { attempt: { ...creativeAssignmentAttemptFixtureV1(), origin }, brief: { ...creativeAssignmentBriefFixtureV1(), clauses: [] },
    graph, currentDraft: null, scope: { kind: 'whole-photo' as const }, text };
}
function run(text: string, graph = EMPTY, origin: 'local' | 'model' = 'local') {
  const input = request(text, graph, origin);
  const result = origin === 'model' ? interpretCreativeAssignmentForModelV1(input) : interpretCreativeAssignmentLocallyV1(input);
  if (result.code !== 'interpreted') throw new Error(result.reason);
  return result;
}
const operationValue = ({ instanceId: _id, scope: _scope, ...value }: CreativeAssignmentGraphV1['operations'][number]) => value;
const signsOf = (graph: CreativeAssignmentGraphV1) => creativeAssignmentFieldChangesV1(EMPTY, graph).map(change => `${change.kind}.${change.field}:${Math.sign(change.to)}`);

describe('everyday words inside the seven on-device operations', () => {
  it.each(served)('drafts $text with the requested directions', ({ text, signs }) => {
    const input = request(text);
    const before = structuredClone(input);
    const result = interpretCreativeAssignmentLocallyV1(input);
    expect(input).toEqual(before);
    expect(result.code).toBe('interpreted');
    if (result.code !== 'interpreted') return;
    expect(result.brief.clauses.every(clause => clause.support === 'executable')).toBe(true);
    expect(signsOf(result.graph)).toEqual(signs);
    for (const operation of result.graph.operations) expect(mapCreativeAssignmentTreatmentV1(operationValue(operation), 'probe')).not.toBeNull();
  });
  it.each(refused)('leaves %s unserved', text => {
    const result = run(text);
    expect(result.brief.clauses.some(clause => clause.support !== 'executable')).toBe(true);
    expect(result.graph).toEqual(EMPTY);
  });
  it.each(served)('keeps the model route for $text inside CP2 or unserved', ({ text }) => {
    const result = run(text, EMPTY, 'model');
    expect(result.graph).toEqual(EMPTY);
    for (const clause of result.brief.clauses) {
      if (clause.support === 'executable') expect(parseCreativeAssignmentCp2OperationValueV1(clause.operation)).not.toBeNull();
    }
  });
});

const recipes = ['golden hour', 'make it look like winter', 'autumn tones', 'pastel', 'night look', 'high key', 'low key', 'noir'];
describe('everyday recipe steering', () => {
  it.each(recipes)('steers %s without changing its base graph', text => {
    const after = run(text).graph;
    const conversation = { lastChange: { before: EMPTY, after, wordings: [text] }, lastStep: { before: EMPTY, after } };
    const steer = (follow: string) => interpretCreativeAssignmentLocallyV1({ ...request(follow, after), conversation });
    for (const follow of ['more', 'less']) {
      const result = steer(follow);
      expect(result.code).toBe('interpreted');
      if (result.code !== 'interpreted') continue;
      expect(result.brief.clauses.every(clause => clause.support === 'executable')).toBe(true);
      const changes = creativeAssignmentFieldChangesV1(after, result.graph);
      expect(changes.length).toBeGreaterThan(0);
      for (const change of changes) {
        const initial = creativeAssignmentFieldChangesV1(EMPTY, after).find(item => item.kind === change.kind && item.field === change.field)!;
        expect(Math.sign(change.to - change.from)).toBe(Math.sign(initial.to) * (follow === 'more' ? 1 : -1));
      }
    }
    const undo = steer('undo that');
    expect(undo.code === 'interpreted' && signsOf(undo.graph)).toEqual([]);
    for (const percent of [0, 50, 100, 200]) {
      const scaled = scaleCreativeAssignmentChangeV1(request(text, after), { before: EMPTY, reference: after }, percent);
      expect('code' in scaled).toBe(false);
      if ('code' in scaled) continue;
      for (const operation of scaled.operations) expect(mapCreativeAssignmentTreatmentV1(operationValue(operation), 'scaled')).not.toBeNull();
      if (percent === 0) expect(signsOf(scaled)).toEqual([]);
      if (percent === 100) expect(scaled).toEqual(after);
    }
  });
});

describe('complaints and ambiguity', () => {
  it.each([
    ['warm', 'temperature', 'temperaturePermille', -1, 480, 160],
    ['cold', 'temperature', 'temperaturePermille', 1, 480, 160],
    ['dark', 'exposure', 'exposureMilliEv', 1, 350, 120],
    ['bright', 'exposure', 'exposureMilliEv', -1, 350, 120],
    ['saturated', 'vibrance', 'saturationPermille', -1, 150, 50],
  ] as const)('corrects too %s at three explicit sizes', (word, kind, field, sign, normal, small) => {
    for (const [prefix, amount] of [['too', normal], ['way too', normal * 2], ['a bit too', small]] as const) {
      const operation = run(`${prefix} ${word}`).graph.operations.find(item => item.kind === kind)!;
      expect((operation as unknown as Record<string, number>)[field]).toBe(sign * amount);
    }
    expect(run(`not so ${word}`).graph.operations).toHaveLength(1);
    expect(run(`not so ${word}`).graph.operations[0]).toMatchObject({ [field]: sign * small });
    for (const text of [`too more ${word}`, `too ${word} 20%`]) expect(run(text).graph).toEqual(EMPTY);
  });
  it('keeps a bare desaturate absolute and a qualified desaturate partial', () => {
    expect(run('desaturate it').graph.operations[0]).toMatchObject({ saturationPermille: -1000 });
    expect(run('desaturate a bit').graph.operations[0]).toMatchObject({ saturationPermille: -50 });
  });
  it('uses tone it down for the last change when there is one', () => {
    const after = run('warmer').graph;
    const result = interpretCreativeAssignmentLocallyV1({ ...request('tone it down', after),
      conversation: { lastChange: { before: EMPTY, after, wordings: ['warmer'] }, lastStep: { before: EMPTY, after } } });
    expect(result.code === 'interpreted' && result.graph.operations).toMatchObject([{ kind: 'temperature', temperaturePermille: 320 }]);
  });
});

const combinations = [
  ['noir with vignette', ['brightness-contrast', 'vibrance', 'vignette'], 'Noir, with a vignette'],
  ['golden hour with grain', ['exposure', 'temperature', 'vibrance', 'film-grain'], 'Golden hour, with grain'],
  ['black and white with grain', ['vibrance', 'film-grain'], 'Black and white, with grain'],
  ['sepia and vignette', ['vignette', 'sepia'], 'Sepia, with a vignette'],
  ['warmer with a soft glow', ['temperature', 'glow'], 'Warmer, with a soft glow'],
  ['vintage plus grain', ['brightness-contrast', 'temperature', 'vibrance', 'film-grain'], 'Vintage feel, with grain'],
  ['cinematic and vignette', ['brightness-contrast', 'temperature', 'vibrance', 'vignette'], 'Cinematic feel, with a vignette'],
  ['pastel plus glow', ['brightness-contrast', 'vibrance', 'glow'], 'Pastel, with a glow'],
  ['autumn tones with sepia', ['temperature', 'vibrance', 'sepia'], 'Autumn tones, with sepia'],
  ['high key and grain', ['exposure', 'brightness-contrast', 'film-grain'], 'High key, with grain'],
  ['low key plus vignette', ['exposure', 'brightness-contrast', 'vignette'], 'Low key, with a vignette'],
  ['night look with grain', ['exposure', 'temperature', 'vibrance', 'film-grain'], 'Night look, with grain'],
  ['matte fade with vignette', ['brightness-contrast', 'temperature', 'vibrance', 'vignette'], 'Matte Fade look, with a vignette'],
  ['warmer plus more magenta', ['temperature'], null],
  ['more contrast and punchier', ['brightness-contrast', 'vibrance'], null],
] as const;

describe('combined requests', () => {
  it.each(combinations)('drafts both sides of %s', (text, kinds, reply) => {
    const input = request(text);
    const before = structuredClone(input);
    const result = interpretCreativeAssignmentLocallyV1(input);
    if (result.code !== 'interpreted') throw new Error(result.reason);
    expect(input).toEqual(before);
    expect(result.brief.clauses.every(clause => clause.support === 'executable')).toBe(true);
    expect(result.graph.operations.map(operation => operation.kind)).toEqual(kinds);
    if (reply) expect(describeCreativeAssignmentDraftReplyV1({ text, before: EMPTY, after: result.graph })?.text).toBe(reply);
    const model = run(text, EMPTY, 'model');
    expect(model.graph).toEqual(EMPTY);
    for (const clause of model.brief.clauses) if (clause.support === 'executable') expect(parseCreativeAssignmentCp2OperationValueV1(clause.operation)).not.toBeNull();
  });
  it.each([
    ['warmer with cooler', 'needs-clarification'],
    ['noir and more saturation', 'needs-clarification'],
    ['pastel plus more contrast', 'needs-clarification'],
    ['golden hour with winter', 'needs-clarification'],
    ['more grain with less grain', 'needs-clarification'],
  ] as const)('refuses opposite fields in %s with %s', (text, reason) => {
    const result = run(text);
    expect(result.graph).toEqual(EMPTY);
    expect(result.brief.clauses.every(clause => clause.support === reason)).toBe(true);
  });
  it('counts the expanded operations before combining repeated recipes', () => {
    expect(interpretCreativeAssignmentLocallyV1(request('golden hour and golden hour and golden hour'))).toEqual({ code: 'refused', reason: 'clause-budget' });
    expect(run('golden hour and golden hour').graph.operations).toHaveLength(3);
  });
  it('keeps distinct absolute numbers ambiguous instead of adding them', () => {
    const result = run('temperature 10% and temperature 20%');
    expect(result.graph).toEqual(EMPTY);
    expect(result.brief.clauses.every(clause => clause.support === 'needs-clarification')).toBe(true);
  });
  it('merges independent fields and matching directions without losing either value', () => {
    expect(run('warmer plus more magenta').graph.operations).toMatchObject([{ temperaturePermille: 480, tintPermille: 150 }]);
    expect(run('more contrast and punchier').graph.operations).toMatchObject([{ contrastPermille: 270 }, { vibrancePermille: 250 }]);
    expect(run('more magenta and less green').graph.operations).toMatchObject([{ tintPermille: 200 }]);
    expect(run('a soft glow').graph.operations).toMatchObject([{ glowPermille: 170 }]);
  });
});
