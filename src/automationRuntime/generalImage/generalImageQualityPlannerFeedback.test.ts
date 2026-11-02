import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA as version, type GeneralImageQualityFinding, type GeneralImageQualityReviewContext } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { GENERAL_IMAGE_QUALITY_PLANNER_FEEDBACK_LIMIT, generalImageQualityPlannerFeedback, type GeneralImageQualityPlannerFeedbackInput } from './generalImageQualityPlannerFeedback';

type Entry = GeneralImageQualityPlannerFeedbackInput['candidates'][number];
const sourceHash = 'a'.repeat(64);
const inherited: GeneralImageQualityFinding = {
  requirementId: 'req-1', viewIds: ['source-full', 'candidate-full'], bbox: { x: 0.25, y: 0.25, width: 0.25, height: 0.25 },
  category: 'contact', sourceObservation: 'The source already shows a small seam gap.',
  candidateObservation: 'The gap remains and conflicts with the requested flush join.', origin: 'inherited', disposition: 'defect',
  severity: 'major', confidence: 'high', suggestedIntervention: 'local-compositing',
};
const validFeature: GeneralImageQualityFinding = { ...inherited, requirementId: 'req-2', category: 'geometry',
  sourceObservation: 'The raised rim is part of the assembly.', candidateObservation: 'The same rim is present with normal shadow.',
  origin: 'intentional-or-valid', disposition: 'nonissue', severity: 'none', suggestedIntervention: 'none' };

function entry(role: Entry['role'] = 'repair', id = 'candidate-1', findings: readonly GeneralImageQualityFinding[] = [inherited, validFeature]): Entry {
  const candidateHash = id === 'candidate-1' ? 'b'.repeat(64) : 'e'.repeat(64);
  const context: GeneralImageQualityReviewContext = {
    version, taskId: 'task-1', intentEpoch: 3, reviewUnitId: id, sourceSha256: sourceHash, candidateSha256: candidateHash,
    sourceWidth: 16, sourceHeight: 16, detailAvailability: 'available', viewSetDigest: (id === 'candidate-1' ? 'c' : 'd').repeat(64),
    views: (['source', 'candidate'] as const).map((viewRole, previewIndex) => ({ viewId: `${viewRole}-full`, previewIndex,
      assetId: viewRole === 'source' ? 'original-source' : id, role: viewRole, kind: 'individual-full' as const, width: 16, height: 16,
      sourceRect: { x: 0, y: 0, width: 16, height: 16 }, scale: 'native' as const, previewSha256: `${previewIndex + 1}`.repeat(64) })),
  };
  return { role, candidateSha256: candidateHash, candidate: { id, qualityReviewContext: context,
    qualityEvidence: { version, viewSetDigest: context.viewSetDigest, findings } } };
}
function input(candidates: readonly Entry[] = [entry()]): GeneralImageQualityPlannerFeedbackInput {
  return { taskId: 'task-1', intentEpoch: 3, sourceSha256: sourceHash, sourceWidth: 16, sourceHeight: 16,
    requirements: [{ id: 'req-1', text: 'Make the join flush' }, { id: 'req-2', text: 'Retain the assembly' }], candidates };
}

describe('retained localized QA planner feedback', () => {
  it('retains an inherited targeted defect and its actual observations without discarding valid features', () => {
    const feedback = generalImageQualityPlannerFeedback(input());
    expect(feedback).toContain('REPAIR candidate=candidate-1');
    expect(feedback).toContain('origin=inherited defect major/high');
    expect(feedback).toContain(inherited.sourceObservation);
    expect(feedback).toContain(inherited.candidateObservation);
    expect(feedback).toContain('origin=intentional-or-valid nonissue none/high');
    expect(feedback).toContain(validFeature.candidateObservation);
    expect(feedback).toContain('suggested=local-compositing');
    expect(feedback).toContain('suggested=none');
    expect(feedback).toContain('native-paired');
    expect(feedback).toContain('box=[0.25,0.25,0.25,0.25]');
    expect(feedback).toContain('never edit masks or permission');
    expect(feedback).not.toContain(sourceHash);
  });

  it('prioritizes the actual repair slot over the displayed prior context and deduplicates the same candidate', () => {
    const feedback = generalImageQualityPlannerFeedback(input([entry('previous', 'candidate-2'), entry('repair')]));
    expect(feedback.indexOf('REPAIR candidate=candidate-1')).toBeLessThan(feedback.indexOf('PREVIOUS candidate=candidate-2'));
    const repeated = generalImageQualityPlannerFeedback(input([entry('previous'), entry('repair')]));
    expect(repeated.match(/candidate=candidate-1/gu)).toHaveLength(1);
    expect(repeated).not.toContain('PREVIOUS candidate=');
  });

  it('omits QA that does not bind the current task, intent, actual source, dimensions or actual candidate pixels', () => {
    const current = input();
    for (const patch of [{ taskId: 'task-2' }, { intentEpoch: 4 }, { sourceSha256: 'f'.repeat(64) }, { sourceWidth: 17 }, { sourceHeight: 17 }]) {
      expect(generalImageQualityPlannerFeedback({ ...current, ...patch })).toBe('');
    }
    expect(generalImageQualityPlannerFeedback(input([{ ...entry(), candidateSha256: 'f'.repeat(64) }]))).toBe('');
    const candidate = entry().candidate;
    expect(generalImageQualityPlannerFeedback(input([{ ...entry(), candidate: { ...candidate, id: 'unrelated-candidate' } }]))).toBe('');
  });

  it('omits stale view digests, unknown requirements, missing cited views and incomplete retained evidence', () => {
    const original = entry();
    const candidate = original.candidate;
    expect(generalImageQualityPlannerFeedback(input([{ ...original, candidate: { ...candidate,
      qualityEvidence: { ...candidate.qualityEvidence!, viewSetDigest: 'f'.repeat(64) } } }]))).toBe('');
    expect(generalImageQualityPlannerFeedback(input([entry('repair', 'candidate-1', [{ ...inherited, requirementId: 'req-other' }])]))).toBe('');
    expect(generalImageQualityPlannerFeedback(input([entry('repair', 'candidate-1', [{ ...inherited, viewIds: ['source-full', 'missing'] }])]))).toBe('');
    expect(generalImageQualityPlannerFeedback(input([{ ...original, candidate: { id: candidate.id } }]))).toBe('');
    expect(generalImageQualityPlannerFeedback(input([entry('repair', 'candidate-1', [])]))).toBe('');
  });

  it('keeps an uncertain request for evidence diagnostic and never converts a suggested intervention into permission', () => {
    const uncertain: GeneralImageQualityFinding = { ...inherited, disposition: 'uncertain', origin: 'uncertain', confidence: 'low', suggestedIntervention: 'request-evidence' };
    const feedback = generalImageQualityPlannerFeedback(input([entry('current', 'candidate-1', [uncertain])]));
    expect(feedback).toContain('uncertain major/low');
    expect(feedback).toContain('suggested=request-evidence');
    expect(feedback).toContain('outside current permission');
    expect(feedback).toContain('request evidence/fresh support');
    expect(feedback).toContain('suggestions do not imply service availability');
  });

  it('reserves bounded complete finding lines for repair and current nonissues before truncating observations', () => {
    const many = Array.from({ length: 11 }, (_, index): GeneralImageQualityFinding => ({ ...inherited,
      severity: index === 9 ? 'critical' : 'minor',
      sourceObservation: `SOURCE-${index} ${'s'.repeat(380)}`, candidateObservation: `CANDIDATE-${index} ${'c'.repeat(370)}` }));
    const nonissue = { ...validFeature, sourceObservation: `VALID-SOURCE ${'v'.repeat(380)}`, candidateObservation: `VALID-FEATURE ${'v'.repeat(380)}` };
    const findings = [...many, nonissue];
    const feedback = generalImageQualityPlannerFeedback(input([entry('current', 'candidate-2', findings), entry('repair', 'candidate-1', findings)]));
    expect(feedback.length).toBeLessThanOrEqual(GENERAL_IMAGE_QUALITY_PLANNER_FEEDBACK_LIMIT);
    expect(feedback).toContain('REPAIR candidate=candidate-1'); expect(feedback).toContain('CURRENT candidate=candidate-2');
    expect(feedback.match(/critical\/high/gu)).toHaveLength(2);
    expect(feedback.match(/intentional-or-valid nonissue/gu)).toHaveLength(2);
    expect(feedback).toContain('VALID-FEATURE'); expect(feedback).toContain('SOURCE-9');
    expect(feedback).toContain('10 further localized findings omitted.');
    expect(feedback).toContain('…');
    for (const line of feedback.split('\n').filter(value => value.startsWith('req='))) {
      const observations = /source=("(?:[^"\\]|\\.)*") candidate=("(?:[^"\\]|\\.)*")$/u.exec(line);
      expect(observations).not.toBeNull();
      expect(() => JSON.parse(observations![1])).not.toThrow(); expect(() => JSON.parse(observations![2])).not.toThrow();
    }
  });

  it('keeps clipped Unicode observations well formed and rejects a candidate-history scan', () => {
    const finding = { ...inherited, sourceObservation: '😀'.repeat(200), candidateObservation: '😀'.repeat(200) };
    const feedback = generalImageQualityPlannerFeedback(input([entry('repair', 'candidate-1', [finding, validFeature]), entry('displayed', 'candidate-2', [finding, validFeature])]));
    expect(feedback.length).toBeLessThanOrEqual(GENERAL_IMAGE_QUALITY_PLANNER_FEEDBACK_LIMIT);
    expect(Array.from(feedback).some(character => { const code = character.codePointAt(0)!; return code >= 0xD800 && code <= 0xDFFF; })).toBe(false);
    expect(generalImageQualityPlannerFeedback(input([entry(), entry('current', 'candidate-2'), entry('previous', 'candidate-3')]))).toBe('');
  });
});
