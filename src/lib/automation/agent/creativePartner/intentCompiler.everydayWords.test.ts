import { bakeCurve } from '@/engine/ops/curveMath';
import { analysePhotoStatistics } from './photoStatistics';
import { describe, expect, it } from 'vitest';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1, creativeAssignmentRegionFixtureV1 } from './assignmentFixtures';
import type { CreativeAssignmentGraphV1 } from './assignmentTypes';
import { creativeAssignmentFieldChangesV1, interpretCreativeAssignmentForModelV1, interpretCreativeAssignmentLocallyV1, readSubjectBackgroundRequest, scaleCreativeAssignmentChangeV1 } from './intentCompiler';
import { creativeAssignmentGraphSupportV1 } from './capabilityRelease';
import { issueSubjectBackgroundCapabilityV1 } from './regions/subjectBackgroundCapability';
import { interpretSubjectBackgroundRequestV1 } from './regions/subjectBackgroundRequest';
import { parseCreativeAssignmentCp2OperationValueV1 } from './assignmentValidation';
import { mapCreativeAssignmentTreatmentV1 } from './treatmentMapping';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1, describeCreativeAssignmentDraftReplyV1 } from './replyLine';

const EMPTY: CreativeAssignmentGraphV1 = { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), operations: [], regions: [], protection: null };
const cases = [
  [['shadows', 'lift the shadows', 'shadows up'], ['shadows-highlights.shadowsPermille:1']],
  [['highlights', 'recover the highlights', 'highlights down'], ['shadows-highlights.highlightsPermille:-1']],
  [['hdr', 'hdr look', 'more dynamic range'], ['shadows-highlights.shadowsPermille:1', 'shadows-highlights.highlightsPermille:-1']],
  [['desaturate a bit', 'tone it down', 'too saturated', 'muted', 'more muted', 'make it muted'], ['vibrance.saturationPermille:-1']],
  [['more dramatic', 'deeper blacks', 'more punch'], ['brightness-contrast.contrastPermille:1']],
  [['less harsh', 'softer light', 'softer'], ['brightness-contrast.contrastPermille:-1', 'clarity.amountPermille:-1']],
  [['make colors richer', 'richer colors', 'richer colours'], ['vibrance.vibrancePermille:1']],
  [['underexpose', 'darken', 'dim it', 'too bright', 'make the changing room a little darker'], ['exposure.exposureMilliEv:-1']],
  [['overexpose', 'lighter', 'lighten', 'too dark'], ['exposure.exposureMilliEv:1']],
  [['make it flatter', 'flatter', 'flat'], ['brightness-contrast.contrastPermille:-1']],
  [['less yellow', 'make it less yellow', 'less orange', 'too warm', 'cool tones'], ['temperature.temperaturePermille:-1']],
  [['less blue', 'too cold', 'warm tones'], ['temperature.temperaturePermille:1']],
  [['a smidge warmer', 'tiny bit warmer', 'super warm'], ['temperature.temperaturePermille:1']],
  [['tint it green'], ['temperature.tintPermille:-1']],
  [['pink tint', 'more magenta', 'less green'], ['temperature.tintPermille:1']],
  [['golden hour', 'sunset glow', 'golden sunset look'], ['exposure.exposureMilliEv:1', 'temperature.temperaturePermille:1', 'temperature.tintPermille:1', 'vibrance.vibrancePermille:1']],
  [['make it look like winter'], ['exposure.exposureMilliEv:1', 'temperature.temperaturePermille:-1', 'vibrance.saturationPermille:-1']],
  [['autumn tones'], ['temperature.temperaturePermille:1', 'vibrance.vibrancePermille:1']],
  [['pastel'], ['brightness-contrast.brightnessPermille:1', 'brightness-contrast.contrastPermille:-1', 'vibrance.saturationPermille:-1']],
  [['night look'], ['exposure.exposureMilliEv:-1', 'temperature.temperaturePermille:-1', 'vibrance.saturationPermille:-1']],
  [['high key', 'make it feel airy and bright'], ['exposure.exposureMilliEv:1', 'brightness-contrast.contrastPermille:-1']],
  [['low key'], ['exposure.exposureMilliEv:-1', 'brightness-contrast.contrastPermille:1']],
  [['noir', 'bw high contrast', 'high contrast black and white'], ['brightness-contrast.contrastPermille:1', 'vibrance.saturationPermille:-1']],
  [['convert to black and white'], ['vibrance.saturationPermille:-1']],
  [['faded vintage look'], ['brightness-contrast.brightnessPermille:1', 'brightness-contrast.contrastPermille:-1', 'temperature.temperaturePermille:1', 'vibrance.saturationPermille:-1']],
  [['make it look like film', 'analog film'], [
    'curves.blackPermille:1', 'curves.toePermille:-1', 'curves.midPermille:1', 'curves.shoulderPermille:1', 'curves.whitePermille:-1',
    'temperature.temperaturePermille:1', 'vibrance.vibrancePermille:1', 'vibrance.saturationPermille:-1',
    'vignette.vignettePermille:-1', 'film-grain.grainPermille:1',
  ]],
  [['make it look more appetizing'], ['brightness-contrast.contrastPermille:1', 'vibrance.vibrancePermille:1', 'clarity.amountPermille:1', 'shadows-highlights.shadowsPermille:1']],
  [['less harsh shadows', 'brighten the dark areas'], ['shadows-highlights.shadowsPermille:1']],
  [['bring out the clouds', 'tone down the glare'], ['shadows-highlights.highlightsPermille:-1']],
  [['brighten the room', 'Brighten the locker room', 'make the changing room a bit brighter'], ['exposure.exposureMilliEv:1']],
  [['crisper', 'crisp', 'sharpen the details', 'make the fur sharper'], ['sharpen.scalePermille:1']],
  [['punchier'], ['brightness-contrast.contrastPermille:1', 'vibrance.vibrancePermille:1']],
  [['more colour', 'more color'], ['vibrance.saturationPermille:1']],
  [['colourful', 'vivid'], ['vibrance.vibrancePermille:1', 'vibrance.saturationPermille:1']],
] as const;
const served = cases.flatMap(([texts, signs]) => texts.map(text => ({ text, signs })));
const refused = [
  'dehaze', 'noise', 'duotone', 'neon',
  'crop', 'rotate', 'straighten', 'flip', 'remove a person', 'whiten teeth', 'smooth skin', 'blur the background',
  'enhance', 'fix the lighting', 'auto', 'make it better', 'kodak', 'polaroid',
  'vintage film look', 'pastel sky',
  'warm sunset', 'dramatic', 'cool cinematic', 'not warmer', 'too matte', 'way too faded', 'a bit too matte',
  'brighten the lockers in the locker room',
  'make the corner of the changing room a bit brighter',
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
  it.each(refused)('leaves %s unserved without photo statistics', text => {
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
  ['noir with lifted shadows', ['brightness-contrast', 'vibrance', 'shadows-highlights'], 'Noir, with lifted shadows'],
  ['noir with vignette', ['brightness-contrast', 'vibrance', 'vignette'], 'Noir, with a vignette'],
  ['golden hour with grain', ['exposure', 'temperature', 'vibrance', 'film-grain'], 'Golden hour, with grain'],
  ['black and white with grain', ['vibrance', 'film-grain'], 'Black and white, with grain'],
  ['sepia and vignette', ['sepia', 'vignette'], 'Sepia, with a vignette'],
  ['warmer with a soft glow', ['temperature', 'glow'], 'Warmer, with a soft glow'],
  ['vintage plus grain', ['brightness-contrast', 'temperature', 'vibrance', 'film-grain'], 'Vintage feel, with grain'],
  ['cinematic and vignette', ['curves', 'temperature', 'vibrance', 'vignette', 'split-tone'], 'Cinematic feel, with a vignette'],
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

const autoWords = ['enhance', 'auto enhance', 'auto', 'auto fix', 'fix it', 'fix this photo', 'make it better', 'improve it',
  'improve this photo', 'fix the lighting', 'fix the exposure', 'fix the colors', 'fix the colours', 'fix the white balance',
  'remove the color cast', 'balance the colors', 'make it look professional'];
const measured = (r: number, g: number, b: number) => analysePhotoStatistics(new Uint8Array(Array.from({ length: 100 }, () => [r, g, b, 255]).flat()))!;

describe('photo-aware corrections remain local and optional', () => {
  it('prefers local tone correction and leaves colour-only requests independent', () => {
    const stats = { ...measured(125, 125, 125), lowLuminance: 0.001 };
    for (const text of ['enhance', 'fix the lighting']) {
      const result = interpretCreativeAssignmentLocallyV1({ ...request(text), photoStatistics: stats });
      expect(result).toMatchObject({ code: 'interpreted', graph: { operations: [{ kind: 'shadows-highlights', shadowsPermille: 350, highlightsPermille: 0 }] } });
      const model = interpretCreativeAssignmentForModelV1({ ...request(text, EMPTY, 'model'), photoStatistics: stats });
      expect(model).toMatchObject({ graph: EMPTY });
    }
    expect(interpretCreativeAssignmentLocallyV1({ ...request('fix the colors'), photoStatistics: stats })).toMatchObject({ graph: EMPTY });
    const region = creativeAssignmentRegionFixtureV1();
    const graph = { ...EMPTY, regions: [region] };
    expect(interpretCreativeAssignmentLocallyV1({ ...request('fix the lighting', graph), photoStatistics: measured(125, 125, 125), regionPhotoStatistics: stats,
      scope: { kind: 'region', regionId: region.regionId } })).toMatchObject({ graph: { operations: [{ kind: 'shadows-highlights', scope: { kind: 'region', regionId: region.regionId } }] } });
  });
  it.each(autoWords)('keeps %s unserved without statistics and on the model route even with statistics', text => {
    expect(run(text).graph).toEqual(EMPTY);
    expect(run(text).brief.clauses.every(clause => clause.support !== 'executable')).toBe(true);
    const model = interpretCreativeAssignmentForModelV1({ ...request(text, EMPTY, 'model'), photoStatistics: measured(70, 80, 100) });
    expect(model.code === 'interpreted' && model.graph).toEqual(EMPTY);
    expect(model.code === 'interpreted' && model.brief.clauses.every(clause => clause.support !== 'executable')).toBe(true);
  });
  it.each(autoWords)('drafts %s only from supplied statistics', text => {
    const input = { ...request(text), photoStatistics: measured(70, 80, 100) };
    const before = structuredClone(input);
    const result = interpretCreativeAssignmentLocallyV1(input);
    expect(input).toEqual(before);
    expect(result.code).toBe('interpreted');
    if (result.code !== 'interpreted') return;
    expect(result.graph.operations.length).toBeGreaterThan(0);
    expect(result.brief.clauses.every(clause => clause.support === 'executable')).toBe(true);
    if (/lighting|exposure/u.test(text)) expect(result.graph.operations.every(op => op.kind === 'exposure' || op.kind === 'brightness-contrast')).toBe(true);
    if (/colors|colours|balance|cast/u.test(text)) expect(result.graph.operations.every(op => op.kind === 'temperature')).toBe(true);
  });
  it('steps the correction fields for more, less, undo and Strength', () => {
    const initial = interpretCreativeAssignmentLocallyV1({ ...request('enhance'), photoStatistics: measured(70, 80, 100) });
    if (initial.code !== 'interpreted') throw new Error(initial.reason);
    const after = initial.graph, changes = creativeAssignmentFieldChangesV1(EMPTY, after);
    const conversation = { lastChange: { before: EMPTY, after, wordings: ['enhance'] }, lastStep: { before: EMPTY, after } };
    for (const word of ['more', 'less']) {
      const next = interpretCreativeAssignmentLocallyV1({ ...request(word, after), conversation });
      if (next.code !== 'interpreted') throw new Error(next.reason);
      for (const change of creativeAssignmentFieldChangesV1(after, next.graph)) {
        const first = changes.find(item => item.kind === change.kind && item.field === change.field)!;
        expect(Math.sign(change.to - change.from)).toBe(Math.sign(first.to) * (word === 'more' ? 1 : -1));
      }
      expect(creativeAssignmentFieldChangesV1(after, next.graph).length).toBe(changes.length);
    }
    const undo = interpretCreativeAssignmentLocallyV1({ ...request('undo that', after), conversation });
    expect(undo.code === 'interpreted' && signsOf(undo.graph)).toEqual([]);
    const half = scaleCreativeAssignmentChangeV1(request('enhance', after), { before: EMPTY, reference: after }, 50);
    if ('code' in half) throw new Error(half.reason);
    for (const change of creativeAssignmentFieldChangesV1(EMPTY, half)) {
      expect(change.to).toBe(Math.round(changes.find(item => item.field === change.field)!.to / 2));
    }
  });
  it('leaves a balanced photo unchanged without a fabricated neutral operation', () => {
    const data = new Uint8Array(Array.from({ length: 100 }, (_, i) => { const v = Math.round(15 + i * 220 / 99); return [v, v, v, 255]; }).flat());
    const result = interpretCreativeAssignmentLocallyV1({ ...request('enhance'), photoStatistics: analysePhotoStatistics(data)! });
    expect(result.code === 'interpreted' && result.graph).toEqual(EMPTY);
    expect(result.code === 'interpreted' && result.brief.clauses).toMatchObject([{ operation: null, support: 'already-satisfied', assessment: 'unattempted' }]);
  });
});


describe('photo corrections respect reviewed region capabilities', () => {
  it('resolves one lighting question when a person rephrases the request before choosing an area', () => {
    const photoStatistics = { ...measured(125, 125, 125), conflictingWhiteBalance: true };
    const first = interpretCreativeAssignmentLocallyV1({ ...request('fix the colour cast'), photoStatistics });
    if (first.code !== 'interpreted') throw new Error(first.reason);
    const retry = request('remove the colour cast');
    const second = interpretCreativeAssignmentLocallyV1({ ...retry, photoStatistics, brief: { ...first.brief, intentRevision: 2 },
      attempt: { ...retry.attempt, intentRevision: 2 } });
    if (second.code !== 'interpreted') throw new Error(second.reason);
    expect(second.brief.clauses).toMatchObject([{ wording: retry.text, support: 'needs-target' }]);
    const region = creativeAssignmentRegionFixtureV1();
    const graph = { ...EMPTY, regions: [region] };
    const scope = { kind: 'region' as const, regionId: region.regionId };
    const pointed = interpretCreativeAssignmentLocallyV1({ ...retry, graph, scope, photoStatistics, brief: { ...second.brief, intentRevision: 3 },
      attempt: { ...retry.attempt, intentRevision: 3 }, regionPhotoStatistics: measured(120, 140, 150) });
    expect(pointed).toMatchObject({ graph: { operations: [{ kind: 'temperature', scope }] },
      brief: { clauses: [{ wording: retry.text, support: 'executable' }] } });
  });

  it.each(['fix the colour cast', 'remove the colour cast'])('asks for an area for "%s" when the global evidence conflicts, then drafts only there', text => {
    const photoStatistics = { ...measured(125, 125, 125), conflictingWhiteBalance: true };
    expect(interpretCreativeAssignmentLocallyV1({ ...request(text), photoStatistics })).toMatchObject({
      graph: EMPTY, brief: { clauses: [{ support: 'needs-target', operation: null }] },
    });
    expect(interpretCreativeAssignmentLocallyV1({ ...request(text), photoStatistics: measured(125, 125, 125) })).toMatchObject({
      graph: EMPTY, brief: { clauses: [{ support: 'already-satisfied' }] },
    });
    const region = creativeAssignmentRegionFixtureV1();
    const graph = { ...EMPTY, regions: [region] };
    const scope = { kind: 'region' as const, regionId: region.regionId };
    const input = { ...request(text, graph), scope, photoStatistics };
    const regional = interpretCreativeAssignmentLocallyV1({ ...input, regionPhotoStatistics: measured(120, 140, 150) });
    expect(regional).toMatchObject({ graph: { operations: [{ kind: 'temperature', scope, tintPermille: 0 }] } });
    expect(interpretCreativeAssignmentLocallyV1({ ...input, photoStatistics: measured(120, 140, 150) })).toMatchObject({
      graph, brief: { clauses: [{ support: 'guided', operation: null }] },
    });
  });
  it('enhances only the area when every measured correction fits, even without whole-photo statistics', () => {
    const region = creativeAssignmentRegionFixtureV1();
    const graph = { ...EMPTY, regions: [region] };
    const scope = { kind: 'region' as const, regionId: region.regionId };
    for (const photoStatistics of [undefined, measured(120, 120, 120)]) {
      const result = interpretCreativeAssignmentLocallyV1({ ...request('enhance', graph), scope,
        photoStatistics, regionPhotoStatistics: measured(40, 40, 40) });
      expect(result).toMatchObject({ code: 'interpreted', graph: { operations: [{ kind: 'exposure', scope }] } });
      if (result.code !== 'interpreted') throw new Error(result.reason);
      expect(result.graph.operations).toHaveLength(1);
      expect(result.brief.clauses.every(clause => clause.support === 'executable')).toBe(true);
      const reply = describeCreativeAssignmentDraftReplyV1({ text: 'enhance', before: graph, after: result.graph, requestedScope: scope });
      expect(reply?.text).not.toContain(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.wholePhotoCorrection);
    }
  });
  it('keeps a marquee boundary when automatic exposure lacks regional statistics', () => {
    const region = creativeAssignmentRegionFixtureV1();
    const graph = { ...EMPTY, regions: [region] };
    const scope = { kind: 'region' as const, regionId: region.regionId };
    const result = interpretCreativeAssignmentLocallyV1({
      ...request('fix the exposure', graph), scope,
      requireRegionalAdjustment: true, photoStatistics: measured(40, 40, 40),
    });
    expect(result).toMatchObject({ code: 'interpreted', graph, brief: { clauses: [{ scope, support: 'guided', operation: null }] } });
  });
  it('moves the entire correction to the whole photo when even one area operation is unsupported', () => {
    const region = creativeAssignmentRegionFixtureV1();
    const graph = { ...EMPTY, regions: [region] };
    const scope = { kind: 'region' as const, regionId: region.regionId };
    const result = interpretCreativeAssignmentLocallyV1({ ...request('enhance', graph), scope,
      photoStatistics: measured(40, 40, 40), regionPhotoStatistics: measured(100, 115, 145) });
    if (result.code !== 'interpreted') throw new Error(result.reason);
    expect(result.graph.operations).toHaveLength(1);
    expect(result.graph.operations).toMatchObject([{ kind: 'exposure', scope: { kind: 'whole-photo' } }]);
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'enhance', before: graph, after: result.graph, requestedScope: scope })?.text)
      .toContain(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.wholePhotoCorrection);
    const missing = interpretCreativeAssignmentLocallyV1({ ...request('enhance', graph), scope, regionPhotoStatistics: measured(100, 115, 145) });
    expect(missing).toMatchObject({ code: 'interpreted', graph, brief: { clauses: [{ support: 'unsupported' }] } });
  });

  it('uses area statistics for supported exposure and falls back honestly for contrast or tint', () => {
    const region = creativeAssignmentRegionFixtureV1();
    const graph = { ...EMPTY, regions: [region] };
    const scope = { kind: 'region' as const, regionId: region.regionId };
    const light = interpretCreativeAssignmentLocallyV1({ ...request('fix the exposure', graph), scope,
      photoStatistics: measured(120, 120, 120), regionPhotoStatistics: measured(40, 40, 40) });
    expect(light.code === 'interpreted' && light.graph.operations).toMatchObject([{ kind: 'exposure', scope }]);
    const full = interpretCreativeAssignmentLocallyV1({ ...request('enhance', graph), scope,
      photoStatistics: measured(70, 80, 100), regionPhotoStatistics: measured(100, 115, 145) });
    expect(full.code === 'interpreted' && full.graph.operations.length).toBeGreaterThan(0);
    expect(full.code === 'interpreted' && full.graph.operations.every(op => op.scope.kind === 'whole-photo')).toBe(true);
    const missing = interpretCreativeAssignmentLocallyV1({ ...request('fix the exposure', graph), scope,
      photoStatistics: measured(40, 40, 40) });
    expect(missing.code === 'interpreted' && missing.graph.operations.every(op => op.scope.kind === 'whole-photo')).toBe(true);
  });
});

describe('everyday tone and colour phrasing sweep', () => {
  const everydayPhrases = [
    'pop', 'make the colours pop', 'make the colors pop', 'pop the colours', 'boost the colours',
    'punchy', 'vivid', 'richer', 'less flat',
    'washed out', 'it looks washed out', 'too washed out', 'less washed out',
    'dull', 'it looks dull', 'too dull', 'less dull',
    'too yellow', 'it looks too yellow', 'too blue', 'too orange', 'too harsh',
    'softer', 'crisper', 'sharper',
    'cleaner', 'clean it up', 'make it cleaner',
    'brighter background', 'brighten the background', 'lighten the background',
    'whiter background', 'make the background whiter', 'cleaner background', 'make the subject pop',
    'more natural', 'natural colours', 'make it look more natural',
    'less saturated', 'mute the colours', 'tone down the colours',
    'fade it',
    'lift the shadows', 'open up the shadows', 'deeper shadows',
    'tone down the highlights', 'calm down the highlights', 'bring back the highlights', 'brighten the whites',
    'it looks too dark', 'too contrasty', 'less contrasty', 'more contrasty',
    'too glaring', 'too muddy', 'less muddy',
  ] as const;

  function draftsOnDevice(text: string): boolean {
    const regional = readSubjectBackgroundRequest(text, 'local');
    if (regional) {
      const attempt = creativeAssignmentAttemptFixtureV1();
      const bgRegion = { ...creativeAssignmentRegionFixtureV1(), regionId: 'bg-region', acceptanceId: 'acc-bg', source: { ...attempt.source }, width: attempt.source.width, height: attempt.source.height };
      const subjectRegion = { ...creativeAssignmentRegionFixtureV1(), regionId: 'sub-region', acceptanceId: 'acc-sub', source: { ...attempt.source }, width: attempt.source.width, height: attempt.source.height };
      const regions = regional.map(entry => entry.target === 'background' ? bgRegion : subjectRegion);
      const capability = issueSubjectBackgroundCapabilityV1(attempt, regions);
      if (!capability) return false;
      const result = interpretSubjectBackgroundRequestV1(
        { attempt, brief: { ...creativeAssignmentBriefFixtureV1(), clauses: [] }, graph: { ...EMPTY, sourceDigest: attempt.source.sourceDigest }, currentDraft: null, scope: { kind: 'whole-photo' }, text, subjectBackgroundCapability: capability },
        regional.map(entry => ({ target: entry.target, region: entry.target === 'background' ? bgRegion : subjectRegion })),
      );
      return result.code === 'interpreted'
        && result.brief.clauses.every(clause => clause.support === 'executable')
        && result.graph.operations.length > 0
        && creativeAssignmentGraphSupportV1({ graph: result.graph, source: attempt.source, subjectBackgroundCapability: capability, attemptOrigin: 'local' }).support === 'executable';
    }
    const result = interpretCreativeAssignmentLocallyV1(request(text));
    return result.code === 'interpreted' && result.brief.clauses.length > 0
      && result.brief.clauses.every(clause => clause.support === 'executable')
      && result.graph.operations.length > 0;
  }

  it('drafts all 56 everyday tone and colour phrasings on device', () => {
    const unserved = everydayPhrases.filter(phrase => !draftsOnDevice(phrase));
    expect(everydayPhrases.length).toBe(56);
    expect(unserved).toEqual([]);
  });

  it('drafts "make the colours pop" through vibrance so skin and saturated colours stay protected', () => {
    for (const phrase of ['make the colours pop', 'make the colors pop', 'pop the colours', 'boost the colours']) {
      const result = run(phrase);
      expect(result.brief.clauses.every(clause => clause.support === 'executable')).toBe(true);
      expect(result.graph.operations).toMatchObject([{ kind: 'vibrance', vibrancePermille: 320, saturationPermille: 0 }]);
    }
  });
});

describe('photo-aware complaint moderation and highlight/shadow roll-off', () => {
  function makeSyntheticImage(width: number, height: number, pixelAt: (x: number, y: number) => readonly [number, number, number]): Uint8Array {
    const rgba = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const [r, g, b] = pixelAt(x, y);
        const o = (y * width + x) * 4;
        rgba[o] = r; rgba[o + 1] = g; rgba[o + 2] = b; rgba[o + 3] = 255;
      }
    }
    return rgba;
  }

  it('moderates mirrored complaints on already-bright, dark, cool, warm and wide-range photos', () => {
    // Bright studio image (80% white border/backdrop + 20% midtone subject)
    const brightRgba = makeSyntheticImage(40, 40, (x, y) =>
      x >= 14 && x < 26 && y >= 14 && y < 26 ? [70, 65, 60] : [252, 252, 252]);
    const brightStats = analysePhotoStatistics(brightRgba, undefined, { width: 40, height: 40 })!;
    const tooDarkOnBright = interpretCreativeAssignmentLocallyV1({ ...request('too dark'), photoStatistics: brightStats });
    expect(tooDarkOnBright.code).toBe('interpreted');
    if (tooDarkOnBright.code === 'interpreted') {
      expect(tooDarkOnBright.graph.operations.some(op => op.kind === 'brightness-contrast' && op.brightnessPermille > 0)).toBe(true);
      expect(tooDarkOnBright.graph.operations.some(op => op.kind === 'exposure' && op.exposureMilliEv >= 350)).toBe(false);
    }

    // Already dark image
    const darkRgba = makeSyntheticImage(20, 20, (x, y) => (x + y) % 4 === 0 ? [95, 95, 95] : [14, 14, 16]);
    const darkStats = analysePhotoStatistics(darkRgba, undefined, { width: 20, height: 20 })!;
    const tooBrightOnDark = interpretCreativeAssignmentLocallyV1({ ...request('too bright'), photoStatistics: darkStats });
    expect(tooBrightOnDark.code).toBe('interpreted');
    if (tooBrightOnDark.code === 'interpreted') {
      expect(tooBrightOnDark.graph.operations.some(op => op.kind === 'brightness-contrast' && op.brightnessPermille < 0)).toBe(true);
      expect(tooBrightOnDark.graph.operations.some(op => op.kind === 'shadows-highlights' && op.highlightsPermille < 0)).toBe(true);
    }

    // Already cool image + "too warm", and already warm image + "too cold"
    const coolStats = analysePhotoStatistics(makeSyntheticImage(20, 20, () => [150, 162, 178]), undefined, { width: 20, height: 20 })!;
    const tooWarmOnCool = interpretCreativeAssignmentLocallyV1({ ...request('too warm'), photoStatistics: coolStats });
    expect(tooWarmOnCool.code === 'interpreted' && tooWarmOnCool.graph.operations)
      .toMatchObject([{ kind: 'temperature', temperaturePermille: -200 }]);

    const warmStats = analysePhotoStatistics(makeSyntheticImage(20, 20, () => [178, 162, 145]), undefined, { width: 20, height: 20 })!;
    const tooColdOnWarm = interpretCreativeAssignmentLocallyV1({ ...request('too cold'), photoStatistics: warmStats });
    expect(tooColdOnWarm.code === 'interpreted' && tooColdOnWarm.graph.operations)
      .toMatchObject([{ kind: 'temperature', temperaturePermille: 200 }]);

    // A wide tonal range still leaves room to separate midtones without moving either endpoint.
    const wideRgba = makeSyntheticImage(20, 20, (x, y) => {
      const idx = y * 20 + x;
      if (idx < 120) return [5, 5, 6];
      if (idx < 280) return [120, 118, 115];
      return [250, 250, 249];
    });
    const wideStats = analysePhotoStatistics(wideRgba, undefined, { width: 20, height: 20 })!;
    const tooFlatOnWide = interpretCreativeAssignmentLocallyV1({ ...request('too flat'), photoStatistics: wideStats });
    expect(tooFlatOnWide.code).toBe('interpreted');
    if (tooFlatOnWide.code === 'interpreted') {
      expect(tooFlatOnWide.graph.operations).toContainEqual(expect.objectContaining({ kind: 'clarity', amountPermille: expect.any(Number) }));
      expect(tooFlatOnWide.graph.operations.find(op => op.kind === 'clarity')?.amountPermille).toBeGreaterThan(0);
      expect(tooFlatOnWide.brief.clauses.every(clause => clause.support === 'executable')).toBe(true);
    }

    // Already bright photo + "Make it brighter" and monochrome photo + "make the colours pop" answer in one sentence
    const snowStats = analysePhotoStatistics(makeSyntheticImage(20, 20, (x, y) =>
      (x + y) % 5 === 0 ? [246, 246, 248] : [234, 235, 238]), undefined, { width: 20, height: 20 })!;
    const brighterOnSnow = interpretCreativeAssignmentLocallyV1({ ...request('Make it brighter'), photoStatistics: snowStats });
    expect(brighterOnSnow).toMatchObject({ code: 'interpreted', graph: EMPTY, brief: { clauses: [{ support: 'already-satisfied' }] } });

    // A dark grey (#3a3a3a) product centred at 25% scale on a pure #ffffff backdrop drafts Brighter and lifted shadows.
    const darkOnWhiteStats = analysePhotoStatistics(makeSyntheticImage(100, 100, (x, y) =>
      x >= 37 && x < 62 && y >= 37 && y < 62 ? [0x3a, 0x3a, 0x3a] : [255, 255, 255]), undefined, { width: 100, height: 100 })!;
    const brighterOnDarkProduct = interpretCreativeAssignmentLocallyV1({ ...request('brighten it'), photoStatistics: darkOnWhiteStats });
    expect(brighterOnDarkProduct.code).toBe('interpreted');
    if (brighterOnDarkProduct.code === 'interpreted') {
      expect(brighterOnDarkProduct.brief.clauses.every(clause => clause.support === 'executable')).toBe(true);
      expect(brighterOnDarkProduct.graph.operations).toEqual(expect.arrayContaining([
        expect.objectContaining({ kind: 'shadows-highlights', shadowsPermille: 200 }),
      ]));
      expect(describeCreativeAssignmentDraftReplyV1({ text: 'brighten it', before: EMPTY, after: brighterOnDarkProduct.graph })?.text)
        .toBe('Brighter and lifted shadows');
    }

    // A medium-grey product on #ffffff with 0 darkFraction still brightens instead of returning "Already bright enough."
    const midGreyOnWhiteStats = analysePhotoStatistics(makeSyntheticImage(100, 100, (x, y) =>
      x >= 37 && x < 62 && y >= 37 && y < 62 ? [160, 160, 160] : [255, 255, 255]), undefined, { width: 100, height: 100 })!;
    const brighterOnMidProduct = interpretCreativeAssignmentLocallyV1({ ...request('brighten it'), photoStatistics: midGreyOnWhiteStats });
    expect(brighterOnMidProduct.code).toBe('interpreted');
    if (brighterOnMidProduct.code === 'interpreted') {
      expect(brighterOnMidProduct.brief.clauses.every(clause => clause.support === 'executable')).toBe(true);
      expect(brighterOnMidProduct.graph.operations.length).toBeGreaterThan(0);
    }

    // A white ceramic product (subjectMedianLuminance >= 0.82) on #ffffff still answers "Already bright enough."
    const whiteOnWhiteStats = analysePhotoStatistics(makeSyntheticImage(40, 40, (x, y) =>
      x >= 12 && x < 28 && y >= 12 && y < 28 ? [238, 238, 238] : [255, 255, 255]), undefined, { width: 40, height: 40 })!;
    const brighterOnWhiteProduct = interpretCreativeAssignmentLocallyV1({ ...request('brighten it'), photoStatistics: whiteOnWhiteStats });
    expect(brighterOnWhiteProduct).toMatchObject({ code: 'interpreted', graph: EMPTY, brief: { clauses: [{ support: 'already-satisfied' }] } });

    // Shop colour-cast phrasing compiles to white-balance correction (never clarify).
    const warmCastStats = analysePhotoStatistics(makeSyntheticImage(20, 20, () => [145, 118, 96]), undefined, { width: 20, height: 20 })!;
    for (const phrase of ['fix the colour cast', 'correct the color cast', 'clear any cast', 'fix fluorescent cast', 'has a colour cast', 'weird tint']) {
      const castResult = interpretCreativeAssignmentLocallyV1({ ...request(phrase), photoStatistics: warmCastStats });
      expect(castResult.code, phrase).toBe('interpreted');
      if (castResult.code === 'interpreted') {
        expect(castResult.brief.clauses.every(clause => clause.support === 'executable'), phrase).toBe(true);
        expect(castResult.graph.operations.some(op => op.kind === 'temperature'), phrase).toBe(true);
      }
    }

    const monoStats = analysePhotoStatistics(makeSyntheticImage(20, 20, (x, y) => {
      const v = 40 + ((x * 9 + y * 5) % 180);
      return [v, v, v];
    }), undefined, { width: 20, height: 20 })!;
    const popOnMono = interpretCreativeAssignmentLocallyV1({ ...request('make the colours pop'), photoStatistics: monoStats });
    expect(popOnMono).toMatchObject({ code: 'interpreted', graph: EMPTY, brief: { clauses: [{ support: 'already-satisfied' }] } });
  });

  it('keeps newly clipped pixels under 2% across Quick fixes, typed tone requests and Golden hour', () => {
    // Synthetic wide-range image with near-white highlights (248..252), warm midtones, and deep shadows (4..8)
    const width = 40, height = 40;
    const rgba = makeSyntheticImage(width, height, (x, y) => {
      if (x < 4 || x >= 36 || y < 4 || y >= 36) return [250, 248, 244];
      if ((x + y) % 5 === 0) return [6, 6, 8];
      if ((x + y) % 3 === 0) return [236, 190, 145];
      return [148, 132, 118];
    });
    const stats = analysePhotoStatistics(rgba, undefined, { width, height })!;

    const srgbToLin = (c: number) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    const linToSrgb = (c: number) => c <= 0.0031308 ? c * 12.92 : 1.055 * (c ** (1 / 2.4)) - 0.055;
    const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
    const evalLut = (lut: Float32Array, v: number) => {
      const x = clamp01(v) * 255;
      const idx = Math.floor(Math.min(x, 254));
      const f = x - idx;
      return lut[idx]! * (1 - f) + lut[idx + 1]! * f;
    };
    const S_COL = [0x20 / 255, 0x8c / 255, 0x99 / 255];
    const H_COL = [0xf0 / 255, 0xa0 / 255, 0x50 / 255];
    const normTint = (col: readonly number[]) => {
      const l = 0.2126 * col[0]! + 0.7152 * col[1]! + 0.0722 * col[2]!;
      return [col[0]! / l, col[1]! / l, col[2]! / l] as const;
    };
    const S_NORM = normTint(S_COL), H_NORM = normTint(H_COL);

    function renderSynthetic(src: Uint8Array, ops: CreativeAssignmentGraphV1['operations'], w = 40, h = 40): Uint8Array {
      const n = src.length / 4;
      const buf = new Float64Array(n * 3);
      for (let i = 0; i < n; i++) {
        buf[i * 3] = srgbToLin(src[i * 4]! / 255);
        buf[i * 3 + 1] = srgbToLin(src[i * 4 + 1]! / 255);
        buf[i * 3 + 2] = srgbToLin(src[i * 4 + 2]! / 255);
      }
      for (const op of ops) {
        if (op.kind === 'exposure') {
          const g = 2 ** (op.exposureMilliEv / 1000);
          for (let j = 0; j < n * 3; j++) buf[j] = Math.max(0, buf[j]! * g);
        } else if (op.kind === 'curves') {
          const lut = bakeCurve([
            { x: 0, y: clamp01(op.blackPermille / 1000) },
            { x: 0.22, y: clamp01(0.22 + op.toePermille / 1000) },
            { x: 0.5, y: clamp01(0.5 + op.midPermille / 1000) },
            { x: 0.78, y: clamp01(0.78 + op.shoulderPermille / 1000) },
            { x: 1, y: clamp01(1 + op.whitePermille / 1000) },
          ]);
          for (let j = 0; j < n * 3; j++) buf[j] = srgbToLin(clamp01(evalLut(lut, linToSrgb(clamp01(buf[j]!)))));
        } else if (op.kind === 'brightness-contrast') {
          const b = (op.brightnessPermille / 1000) * 0.5;
          const slant = Math.tan(((op.contrastPermille / 1000) + 1) * Math.PI / 4);
          for (let j = 0; j < n * 3; j++) {
            let v = linToSrgb(clamp01(buf[j]!));
            v = b < 0 ? v * (1 + b) : v + (1 - v) * b;
            buf[j] = srgbToLin(clamp01((v - 0.5) * slant + 0.5));
          }
        } else if (op.kind === 'temperature') {
          const t = op.temperaturePermille / 1000, ti = op.tintPermille / 1000;
          const gr = 1 + 0.3 * t + 0.06 * ti, gg = 1 - 0.12 * ti, gb = 1 - 0.3 * t + 0.06 * ti;
          for (let i = 0; i < n; i++) {
            buf[i * 3] = srgbToLin(clamp01(linToSrgb(clamp01(buf[i * 3]!)) * gr));
            buf[i * 3 + 1] = srgbToLin(clamp01(linToSrgb(clamp01(buf[i * 3 + 1]!)) * gg));
            buf[i * 3 + 2] = srgbToLin(clamp01(linToSrgb(clamp01(buf[i * 3 + 2]!)) * gb));
          }
        } else if (op.kind === 'vibrance') {
          const vib = op.vibrancePermille / 1000, sat = op.saturationPermille / 1000;
          for (let i = 0; i < n; i++) {
            const pr = linToSrgb(clamp01(buf[i * 3]!)), pg = linToSrgb(clamp01(buf[i * 3 + 1]!)), pb = linToSrgb(clamp01(buf[i * 3 + 2]!));
            const luma = 0.2126 * pr + 0.7152 * pg + 0.0722 * pb;
            const s = Math.max(pr, pg, pb) - Math.min(pr, pg, pb);
            const k = Math.max(0, 1 + sat + vib * (1 - clamp01(s)));
            buf[i * 3] = srgbToLin(clamp01(luma + (pr - luma) * k));
            buf[i * 3 + 1] = srgbToLin(clamp01(luma + (pg - luma) * k));
            buf[i * 3 + 2] = srgbToLin(clamp01(luma + (pb - luma) * k));
          }
        } else if (op.kind === 'vignette') {
          const amt = op.vignettePermille / 1000;
          const xScale = (w / Math.max(1, h)) * 0.5 + 0.5;
          for (let i = 0; i < n; i++) {
            const ux = (((i % w) + 0.5) / w - 0.5) * xScale;
            const uy = ((Math.floor(i / w) + 0.5) / h - 0.5);
            const u = clamp01((Math.hypot(ux, uy) * Math.SQRT2 - 0.5) / 0.4);
            const factor = Math.max(0, 1 + amt * u * u * (3 - 2 * u));
            buf[i * 3] = Math.max(0, buf[i * 3]! * factor);
            buf[i * 3 + 1] = Math.max(0, buf[i * 3 + 1]! * factor);
            buf[i * 3 + 2] = Math.max(0, buf[i * 3 + 2]! * factor);
          }
        } else if (op.kind === 'split-tone') {
          const amt = Math.abs(op.splitTonePermille) / 1000;
          const sCol = op.splitTonePermille < 0 ? H_NORM : S_NORM;
          const hCol = op.splitTonePermille < 0 ? S_NORM : H_NORM;
          for (let i = 0; i < n; i++) {
            const pr = linToSrgb(clamp01(buf[i * 3]!)), pg = linToSrgb(clamp01(buf[i * 3 + 1]!)), pb = linToSrgb(clamp01(buf[i * 3 + 2]!));
            const luma = clamp01(0.2126 * pr + 0.7152 * pg + 0.0722 * pb);
            buf[i * 3] = srgbToLin(clamp01(pr * (1 + (sCol[0] + (hCol[0] - sCol[0]) * luma - 1) * amt)));
            buf[i * 3 + 1] = srgbToLin(clamp01(pg * (1 + (sCol[1] + (hCol[1] - sCol[1]) * luma - 1) * amt)));
            buf[i * 3 + 2] = srgbToLin(clamp01(pb * (1 + (sCol[2] + (hCol[2] - sCol[2]) * luma - 1) * amt)));
          }
        }
      }
      const out = new Uint8Array(src.length);
      for (let i = 0; i < n; i++) {
        out[i * 4] = Math.round(linToSrgb(clamp01(buf[i * 3]!)) * 255);
        out[i * 4 + 1] = Math.round(linToSrgb(clamp01(buf[i * 3 + 1]!)) * 255);
        out[i * 4 + 2] = Math.round(linToSrgb(clamp01(buf[i * 3 + 2]!)) * 255);
        out[i * 4 + 3] = 255;
      }
      return out;
    }

    function newlyClippedShare(ops: CreativeAssignmentGraphV1['operations']): number {
      const n = width * height;
      const out = renderSynthetic(rgba, ops, width, height);
      let newly = 0;
      for (let i = 0; i < n; i++) {
        const sr = rgba[i * 4]!, sg = rgba[i * 4 + 1]!, sb = rgba[i * 4 + 2]!;
        const dr = out[i * 4]!, dg = out[i * 4 + 1]!, db = out[i * 4 + 2]!;
        const sClip = sr === 0 || sg === 0 || sb === 0 || sr === 255 || sg === 255 || sb === 255;
        const dClip = dr === 0 || dg === 0 || db === 0 || dr === 255 || dg === 255 || db === 255;
        if (!sClip && dClip) newly++;
      }
      return newly / n;
    }

    for (const phrase of ['enhance', 'Make it brighter', 'Make it warmer', 'Increase contrast', 'too dark', 'make the colours pop', 'warmer', 'golden hour', 'autumn', 'pink tint', 'cinematic', 'moody']) {
      const result = interpretCreativeAssignmentLocallyV1({ ...request(phrase), photoStatistics: stats });
      expect(result.code).toBe('interpreted');
      if (result.code !== 'interpreted') continue;
      expect(newlyClippedShare(result.graph.operations)).toBeLessThan(0.02);
    }

    // Saturated dark underwater blues omit Lab chroma-expanding shadow lift on Brighter / too dark.
    const underwaterRgba = makeSyntheticImage(30, 30, (x, y) =>
      x < 5 && y < 5 ? [246, 250, 252] : [2, 24, 92]);
    const underwaterStats = analysePhotoStatistics(underwaterRgba, undefined, { width: 30, height: 30 })!;
    for (const phrase of ['Make it brighter', 'too dark']) {
      const result = interpretCreativeAssignmentLocallyV1({ ...request(phrase), photoStatistics: underwaterStats });
      expect(result.code).toBe('interpreted');
      if (result.code === 'interpreted') {
        expect(result.graph.operations.some(op => op.kind === 'shadows-highlights')).toBe(false);
      }
    }

    // Sodium-lit night scene with B=2 shadows does not crush shadows on Warmer or Golden hour.
    const sodiumRgba = makeSyntheticImage(30, 30, (x, y) =>
      x < 6 && y < 6 ? [252, 234, 188] : [42, 22, 2]);
    const sodiumStats = analysePhotoStatistics(sodiumRgba, undefined, { width: 30, height: 30 })!;
    const warmerSodium = interpretCreativeAssignmentLocallyV1({ ...request('Make it warmer'), photoStatistics: sodiumStats });
    expect(warmerSodium.code === 'interpreted' && warmerSodium.graph.operations.some(op => op.kind === 'shadows-highlights')).toBe(false);
    const goldenSodium = interpretCreativeAssignmentLocallyV1({ ...request('golden hour'), photoStatistics: sodiumStats });
    if (goldenSodium.code === 'interpreted') {
      const vibOp = goldenSodium.graph.operations.find(op => op.kind === 'vibrance');
      expect(vibOp?.kind === 'vibrance' ? vibOp.vibrancePermille : 0).toBeLessThanOrEqual(40);
    }

    // A dull, flat midtone photograph still receives a visibly strong contrast stretch (mean change >= 5/255).
    const dullRgba = makeSyntheticImage(40, 25, (x, y) => {
      const v = Math.round(80 + 95 * ((x + y * 40) / 999));
      return [v, Math.max(0, v - 3), Math.max(0, v - 6)];
    });
    const dullStats = analysePhotoStatistics(dullRgba, undefined, { width: 40, height: 25 })!;
    const dullContrast = interpretCreativeAssignmentLocallyV1({ ...request('Increase contrast'), photoStatistics: dullStats });
    expect(dullContrast.code).toBe('interpreted');
    if (dullContrast.code === 'interpreted') {
      const bc = dullContrast.graph.operations.find(op => op.kind === 'brightness-contrast');
      expect(bc?.kind === 'brightness-contrast' && bc.contrastPermille).toBeGreaterThanOrEqual(140);
      const slant = Math.tan((((bc?.kind === 'brightness-contrast' ? bc.contrastPermille : 0) / 1000) + 1) * Math.PI / 4);
      let diffSum = 0;
      for (let i = 0; i < 1000; i++) {
        const v = dullRgba[i * 4]! / 255;
        const out = Math.round(clamp01((v - 0.5) * slant + 0.5) * 255);
        diffSum += Math.abs(out - dullRgba[i * 4]!);
      }
      expect(diffSum / 1000).toBeGreaterThanOrEqual(5);
    }

    // Matte Fade omits yellow-pink temperature tinting on light or mid-grey neutral borders while preserving it on colourful full-bleed scenes.
    const studioBorderRgba = makeSyntheticImage(40, 40, (x, y) =>
      x >= 12 && x < 28 && y >= 12 && y < 28 ? [92, 68, 54] : [250, 250, 249]);
    const studioBorderStats = analysePhotoStatistics(studioBorderRgba, undefined, { width: 40, height: 40 })!;
    const midGreyBorderRgba = makeSyntheticImage(40, 40, (x, y) =>
      x >= 12 && x < 28 && y >= 12 && y < 28 ? [168, 92, 64] : [132, 134, 130]);
    const midGreyBorderStats = analysePhotoStatistics(midGreyBorderRgba, undefined, { width: 40, height: 40 })!;
    for (const borderStats of [studioBorderStats, midGreyBorderStats]) {
      const matteNeutral = interpretCreativeAssignmentLocallyV1({ ...request('matte fade'), photoStatistics: borderStats });
      expect(matteNeutral.code).toBe('interpreted');
      if (matteNeutral.code === 'interpreted') {
        expect(matteNeutral.graph.operations.some(op => op.kind === 'temperature')).toBe(false);
        expect(matteNeutral.graph.operations.some(op => op.kind === 'brightness-contrast')).toBe(true);
      }
    }
    const warmSceneRgba = makeSyntheticImage(40, 25, (x, y) => {
      const v = Math.round(95 + 90 * ((x + y * 40) / 999));
      return [v, Math.max(0, v - 22), Math.max(0, v - 38)];
    });
    const warmSceneStats = analysePhotoStatistics(warmSceneRgba, undefined, { width: 40, height: 25 })!;
    const matteFullBleed = interpretCreativeAssignmentLocallyV1({ ...request('matte fade'), photoStatistics: warmSceneStats });
    expect(matteFullBleed.code).toBe('interpreted');
    if (matteFullBleed.code === 'interpreted') {
      expect(matteFullBleed.graph.operations.some(op => op.kind === 'temperature')).toBe(true);
    }

    // Studio backdrops moderate vintage warmth and cinematic split-toning while keeping every recipe operation.
    const studioVintage = interpretCreativeAssignmentLocallyV1({ ...request('vintage'), photoStatistics: studioBorderStats });
    const studioCinematic = interpretCreativeAssignmentLocallyV1({ ...request('cinematic'), photoStatistics: studioBorderStats });
    expect(studioVintage.code === 'interpreted' && studioVintage.graph.operations).toMatchObject([
      { kind: 'brightness-contrast' }, { kind: 'temperature', temperaturePermille: 110 }, { kind: 'vibrance' },
    ]);
    expect(studioCinematic.code === 'interpreted' && studioCinematic.graph.operations).toMatchObject([
      { kind: 'curves' }, { kind: 'temperature', temperaturePermille: -165 }, { kind: 'vibrance' }, { kind: 'vignette', vignettePermille: -280 }, { kind: 'split-tone', splitTonePermille: 75 },
    ]);

    // High-range sunset, backlit portrait, and bright-windowed interior get genuine Cinematic and Moody shape from curves without clipping.
    const sunsetRgba = makeSyntheticImage(40, 40, (x, y) => {
      if (y < 14) return [246, 232 + (x % 8), 206 + (y % 10)];
      if (y >= 26) {
        const s = 12 + Math.round(((39 - y) / 13) * 48) + (x % 6);
        return [s + 8, s + 4, Math.max(12, s - 8)];
      }
      const m = 68 + Math.round(((25 - y) / 12) * 86);
      return [m + 14, m + 4, Math.max(14, m - 10)];
    });
    const backlitRgba = makeSyntheticImage(40, 40, (x, y) => {
      if (y < 12) return [246, 238, 214];
      if (x >= 10 && x < 30 && y >= 14 && y < 36) {
        const shade = 14 + Math.round(((x - 10 + y - 14) / 40) * 58);
        return [shade + 10, shade + 3, Math.max(12, shade - 8)];
      }
      const bg = 54 + Math.round(((39 - y) / 28) * 76);
      return [bg + 6, bg + 14, Math.max(12, bg - 14)];
    });
    const windowInteriorRgba = makeSyntheticImage(40, 40, (x, y) => {
      if (x >= 24 && y < 18) return [246, 240, 218];
      if (x < 16 && y >= 22) {
        const c = 12 + Math.round(((x + 39 - y) / 32) * 46);
        return [c + 8, c + 3, Math.max(12, c - 8)];
      }
      const wall = 48 + Math.round(((x + (39 - y)) / 78) * 84);
      return [wall + 14, wall + 3, Math.max(12, wall - 12)];
    });
    for (const sceneRgba of [sunsetRgba, backlitRgba, windowInteriorRgba]) {
      const sceneStats = analysePhotoStatistics(sceneRgba, undefined, { width: 40, height: 40 })!;
      expect(sceneStats.borderNeutralFraction).toBeLessThan(0.45);
      for (const [phrase, reply] of [['cinematic', 'Cinematic feel'], ['moody', 'Moodier']] as const) {
        const res = interpretCreativeAssignmentLocallyV1({ ...request(phrase), photoStatistics: sceneStats });
        expect(res.code).toBe('interpreted');
        if (res.code !== 'interpreted') continue;
        expect(describeCreativeAssignmentDraftReplyV1({ text: phrase, before: EMPTY, after: res.graph })?.text).toBe(reply);
        const curveOp = res.graph.operations.find(op => op.kind === 'curves');
        expect(curveOp?.kind).toBe('curves');
        if (curveOp?.kind === 'curves') {
          expect(curveOp.blackPermille).toBeGreaterThan(0);
          expect(curveOp.toePermille).toBeLessThan(0);
          expect(curveOp.whitePermille).toBeLessThan(0);
        }
        if (phrase === 'cinematic') expect(res.graph.operations.some(op => op.kind === 'split-tone' && op.splitTonePermille > 0)).toBe(true);
        if (phrase === 'moody') expect(res.graph.operations.some(op => op.kind === 'vignette' && op.vignettePermille < 0)).toBe(true);
        const rendered = renderSynthetic(sceneRgba, res.graph.operations, 40, 40);
        const withoutCurve = renderSynthetic(sceneRgba, res.graph.operations.filter(op => op.kind !== 'curves'), 40, 40);
        let clipped = 0, clippedNoCurve = 0, diff = 0, lumaBefore = 0, lumaAfter = 0, lumaNoCurve = 0;
        for (let i = 0; i < 1600; i++) {
          const sr = sceneRgba[i * 4]!, sg = sceneRgba[i * 4 + 1]!, sb = sceneRgba[i * 4 + 2]!;
          const dr = rendered[i * 4]!, dg = rendered[i * 4 + 1]!, db = rendered[i * 4 + 2]!;
          const nr = withoutCurve[i * 4]!, ng = withoutCurve[i * 4 + 1]!, nb = withoutCurve[i * 4 + 2]!;
          if (dr === 0 || dg === 0 || db === 0 || dr === 255 || dg === 255 || db === 255) clipped++;
          if (nr === 0 || ng === 0 || nb === 0 || nr === 255 || ng === 255 || nb === 255) clippedNoCurve++;
          diff += Math.abs(dr - sr) + Math.abs(dg - sg) + Math.abs(db - sb);
          lumaBefore += 0.2126 * sr + 0.7152 * sg + 0.0722 * sb;
          lumaAfter += 0.2126 * dr + 0.7152 * dg + 0.0722 * db;
          lumaNoCurve += 0.2126 * nr + 0.7152 * ng + 0.0722 * nb;
        }
        expect(clipped).toBe(0);
        expect(diff / (1600 * 3)).toBeGreaterThanOrEqual(phrase === 'moody' ? 14 : 11);
        if (phrase === 'cinematic') expect(clippedNoCurve).toBeGreaterThan(0);
        if (phrase === 'moody') {
          expect((lumaAfter - lumaBefore) / 1600).toBeLessThanOrEqual(-14);
          expect((lumaNoCurve - lumaBefore) / 1600).toBeGreaterThan(-8);
        }
      }
    }

    const creamStudioRgba = makeSyntheticImage(40, 40, (x, y) =>
      x >= 14 && x < 26 && y >= 14 && y < 26 ? [115, 52, 40] : [246, 245, 242]);
    const creamStudioStats = analysePhotoStatistics(creamStudioRgba, undefined, { width: 40, height: 40 })!;
    for (const phrase of ['cinematic', 'moody']) {
      const res = interpretCreativeAssignmentLocallyV1({ ...request(phrase), photoStatistics: creamStudioStats });
      expect(res.code).toBe('interpreted');
      if (res.code !== 'interpreted') continue;
      const rendered = renderSynthetic(creamStudioRgba, res.graph.operations);
      expect(Math.max(rendered[0]!, rendered[1]!, rendered[2]!)).toBeLessThan(255);
    }

    // Noir preserves facial shadow sculpting on ultra-dark low-key portraits while keeping full monochrome punch.
    const lowKeyPortraitRgba = makeSyntheticImage(40, 40, (x, y) =>
      x >= 16 && x < 24 && y >= 16 && y < 24 ? [184, 168, 152] : [16, 14, 13]);
    const lowKeyPortraitStats = analysePhotoStatistics(lowKeyPortraitRgba, undefined, { width: 40, height: 40 })!;
    const noirDark = interpretCreativeAssignmentLocallyV1({ ...request('noir'), photoStatistics: lowKeyPortraitStats });
    expect(noirDark.code).toBe('interpreted');
    if (noirDark.code === 'interpreted') {
      const rendered = renderSynthetic(lowKeyPortraitRgba, noirDark.graph.operations);
      expect(rendered[0]!).toBeGreaterThan(0);
    }

    // Make it brighter visibly lifts midtones and shadows while keeping a bright sky unclipped.
    const skyLandscapeRgba = makeSyntheticImage(40, 40, (_x, y) =>
      y < 12 ? [242, 247, 251] : [58, 66, 52]);
    const skyLandscapeStats = analysePhotoStatistics(skyLandscapeRgba, undefined, { width: 40, height: 40 })!;
    const brighterSky = interpretCreativeAssignmentLocallyV1({ ...request('Make it brighter'), photoStatistics: skyLandscapeStats });
    expect(brighterSky.code).toBe('interpreted');
    if (brighterSky.code === 'interpreted') {
      const rendered = renderSynthetic(skyLandscapeRgba, brighterSky.graph.operations);
      expect(Math.max(rendered[0]!, rendered[1]!, rendered[2]!)).toBeLessThan(255);
      expect(rendered[25 * 40 * 4 + 1]! - skyLandscapeRgba[25 * 40 * 4 + 1]!).toBeGreaterThanOrEqual(12);
    }

    // Airy and bright on a lamp-lit interior lifts midtones and shadows instead of stopping at +0.04 EV.
    const airyInterior = interpretCreativeAssignmentLocallyV1({ ...request('make it feel airy and bright'), photoStatistics: skyLandscapeStats });
    expect(airyInterior.code).toBe('interpreted');
    if (airyInterior.code === 'interpreted') {
      const bc = airyInterior.graph.operations.find(op => op.kind === 'brightness-contrast');
      expect(bc?.kind === 'brightness-contrast' && bc.brightnessPermille).toBeGreaterThanOrEqual(180);
      expect(describeCreativeAssignmentDraftReplyV1({ text: 'make it feel airy and bright', before: EMPTY, after: airyInterior.graph })?.text).toBe('High key');
    }

    // Combining moody and cinematic merges compatible S-curves and names both recipes.
    const moodyCinematic = interpretCreativeAssignmentLocallyV1({ ...request('more moody and cinematic'), photoStatistics: skyLandscapeStats });
    expect(moodyCinematic.code).toBe('interpreted');
    if (moodyCinematic.code === 'interpreted') {
      expect(moodyCinematic.brief.clauses.every(clause => clause.support === 'executable')).toBe(true);
      expect(describeCreativeAssignmentDraftReplyV1({ text: 'more moody and cinematic', before: EMPTY, after: moodyCinematic.graph })?.text).toBe('Moodier and cinematic feel');
    }

    // Shop and listing cleanup phrasings compile to the exact same Cleaner recipe as "clean it up".
    const baselineClean = run('clean it up');
    for (const phrase of [
      'clean this up',
      'clean it up for my shop',
      'clean this up for the store',
      'clean this up for the listing',
      'clean this up for the website',
      'clean up the photo for my online shop',
    ]) {
      const cleaned = run(phrase);
      expect(cleaned.graph.operations, phrase).toEqual(baselineClean.graph.operations);
      expect(describeCreativeAssignmentDraftReplyV1({ text: phrase, before: EMPTY, after: cleaned.graph })?.text, phrase).toBe('Cleaner');
    }

    // Automatic correction phrasings compile identically to "fix it".
    const baselineFix = interpretCreativeAssignmentLocallyV1({ ...request('fix it'), photoStatistics: skyLandscapeStats });
    expect(baselineFix.code).toBe('interpreted');
    if (baselineFix.code === 'interpreted') {
      for (const phrase of [
        'fix this',
        'fix that',
        'fix the photo',
        'make this better',
        'improve it',
        'make it look good',
        // "make it look professional" is a measured wish (namedProblems), not the automatic correction.
      ]) {
        const fixed = interpretCreativeAssignmentLocallyV1({ ...request(phrase), photoStatistics: skyLandscapeStats });
        expect(fixed.code, phrase).toBe('interpreted');
        if (fixed.code === 'interpreted') {
          expect(fixed.graph.operations, phrase).toEqual(baselineFix.graph.operations);
        }
      }
    }
  });
});
