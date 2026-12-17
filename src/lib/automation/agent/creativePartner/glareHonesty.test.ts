import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CreativeAssignmentAttemptV1, CreativeAssignmentGraphV1, CreativeAssignmentRegionV1, CreativeAssignmentScopeV1, CreativeAssignmentSourceV1 } from './assignmentTypes';
import { CREATIVE_ASSIGNMENT_GLARE_PHRASES_V1, CREATIVE_ASSIGNMENT_VOCABULARY_V1, interpretCreativeAssignmentLocallyV1 } from './intentCompiler';
import { issueSubjectBackgroundCapabilityV1 } from './regions/subjectBackgroundCapability';
import { GLARE_HONESTY_COPY_V1, glareHonestyV1, namesDeviceGlareV1 } from './glareHonesty';

// Synthetic source and a drawn area; every draft below comes from the real on-device interpreter.
const WIDTH = 1500, HEIGHT = 1000, DIGEST = 'c'.repeat(64);
const source: CreativeAssignmentSourceV1 = { documentId: 'glare-photo', revision: 0, replacementEpoch: 0, historyEpoch: 0, resourceGeneration: 1,
  rendererGeneration: 1, width: WIDTH, height: HEIGHT, sourceDigest: DIGEST, sourceDigestAlgorithm: 'sha256-native-source-v1', sourceTier: 'S0' };
const region: CreativeAssignmentRegionV1 = { regionId: 'area', acceptanceId: 'area-acceptance', source, referenceBranchId: 'branch', referenceFrameId: 'frame',
  width: WIDTH, height: HEIGHT, mapping: 'identity-v1', maskGeneration: 0, maskDigest: `a8:${WIDTH}x${HEIGHT}:${WIDTH * HEIGHT}:1:255`, provenance: 'drawn', polarity: 'edit-inside' };
const attempt: CreativeAssignmentAttemptV1 = { sessionId: 'session', assignmentId: 'assignment', intentRevision: 1, workEpoch: 1, attemptId: 'attempt',
  source, parentBranchId: null, origin: 'local' };

function emptyGraph(inArea: boolean): CreativeAssignmentGraphV1 {
  return { version: 'creative-assignment-graph-v1', sourceDigest: DIGEST, operations: [], regions: inArea ? [region] : [], protection: null };
}

/** The device draft for `text`: the graph before and after, as the coordinator hands them to the reply line. */
function draft(text: string, inArea = false) {
  const scope: CreativeAssignmentScopeV1 = inArea ? { kind: 'region', regionId: region.regionId } : { kind: 'whole-photo' };
  const before = emptyGraph(inArea);
  const result = interpretCreativeAssignmentLocallyV1({
    attempt, currentDraft: null, scope, text, graph: before,
    brief: { version: 'creative-assignment-v1', assignmentId: 'assignment', originalText: text, intentRevision: 1, involvement: 'collaborate', context: null, clauses: [] },
    ...(inArea ? { hasMarkedTarget: true, subjectBackgroundCapability: issueSubjectBackgroundCapabilityV1(attempt, [region]) ?? undefined } : {}),
  });
  if (result.code !== 'interpreted') throw new Error(`${text}: ${result.reason}`);
  expect(result.brief.clauses.map(clause => clause.support)).toEqual(['executable']);
  return { before, after: result.graph };
}

// The engine worker offers `repair-glare` only when the goal matches this wording (read from its source, not copied).
const workerSource = readFileSync(resolve(__dirname, '../../../../../scripts/generalImageWorker/modelContract.ts'), 'utf8');
const glareLiteral = /const GLARE_WORDING = \/(.+)\/(\w*);/u.exec(workerSource);
const WORKER_GLARE_WORDING = new RegExp(glareLiteral![1]!, glareLiteral![2]!);

const GLARE_PHRASINGS = ['fix the glare', 'Fix the glare.', 'reduce glare', 'less glare', 'too much glare', 'tone down the glare',
  'remove the glare', 'tame the glare please', 'dial back the glare'];
const HIGHLIGHT_PHRASINGS = ['recover the highlights', 'the sky is blown out', 'too bright in the highlights', 'bring out the clouds',
  'darken the highlights', 'save the highlights'];

describe('a device draft for glare wording says the glare is still there and offers the engine', () => {
  it.each(GLARE_PHRASINGS)('%s', text => {
    const { before, after } = draft(text);
    const honesty = glareHonestyV1({ text, before, after });
    expect(honesty).toEqual({
      note: GLARE_HONESTY_COPY_V1.note,
      action: { label: 'Use the engine', handoff: { op: 'repair-glare', words: text, area: 'whole-photo' } },
    });
    // The words handed to the engine are what make it offer the glare repair rather than a generic tone edit.
    expect(WORKER_GLARE_WORDING.test(honesty!.action.handoff.words)).toBe(true);
  });

  it('"fix the glare here" with a marked area hands the marked area to the engine', () => {
    const { before, after } = draft('fix the glare here', true);
    expect(after.operations.map(op => op.scope)).toEqual([{ kind: 'region', regionId: 'area' }]);
    expect(glareHonestyV1({ text: 'fix the glare here', before, after })?.action.handoff).toEqual({
      op: 'repair-glare', words: 'fix the glare here', area: 'marked-area' });
    // The caller's own flag also marks it, for a mask the draft did not scope to.
    const whole = draft('reduce glare');
    expect(glareHonestyV1({ text: 'reduce glare', ...whole, areaMarked: true })?.action.handoff.area).toBe('marked-area');
  });

  it('the note is plain words: no internal ids', () => {
    expect(GLARE_HONESTY_COPY_V1.note).toBe('I recovered the highlights; the glare itself is still there.');
    expect(GLARE_HONESTY_COPY_V1.note).not.toMatch(/repair-glare|recovered-highlights|highlightsPermille/u);
  });
});

describe('highlight wording keeps today’s draft with no new copy', () => {
  it.each(HIGHLIGHT_PHRASINGS)('%s', text => {
    const { before, after } = draft(text);
    expect(after.operations.some(op => op.kind === 'shadows-highlights')).toBe(true);
    expect(namesDeviceGlareV1(text)).toBe(false);
    expect(glareHonestyV1({ text, before, after })).toBeNull();
  });

  it('"glaring" brightens highlights; it is not glare wording', () => {
    expect(namesDeviceGlareV1('make it glaring')).toBe(false);
  });

  it('glare wording with no highlight recovery in the draft claims nothing', () => {
    const graph = emptyGraph(false);
    expect(glareHonestyV1({ text: 'fix the glare', before: graph, after: graph })).toBeNull();
    const warmer = draft('make it warmer');
    expect(glareHonestyV1({ text: 'fix the glare', ...warmer })).toBeNull();
  });
});

describe('the compiler reads exactly the glare phrases this module reads', () => {
  it('every glare phrase joins to recovered-highlights, and the recovered-highlights row is unchanged', () => {
    const phrases = CREATIVE_ASSIGNMENT_VOCABULARY_V1.phrases as Readonly<Record<string, string>>;
    for (const phrase of CREATIVE_ASSIGNMENT_GLARE_PHRASES_V1) expect(phrases[phrase]).toBe('recovered-highlights');
    const glareKeys = Object.entries(phrases).filter(([key, value]) => value === 'recovered-highlights' && /\bglare\b/u.test(key)).map(([key]) => key);
    expect([...glareKeys].sort()).toEqual([...CREATIVE_ASSIGNMENT_GLARE_PHRASES_V1].sort());
    // Main's row: 9 highlight verbs, 4 cloud verbs × 2 objects, 9 glare verbs, each with and without "the", plus 5 fixed phrases.
    expect(Object.values(phrases).filter(value => value === 'recovered-highlights')).toHaveLength(9 * 2 + 4 * 2 * 2 + 9 * 2 + 5);
  });
});
