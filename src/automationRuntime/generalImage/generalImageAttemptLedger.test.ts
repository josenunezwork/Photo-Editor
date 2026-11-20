import { describe, expect, it } from 'vitest';
import {
  buildGeneralImagePlannerJournal,
  extractGeneralImageHelperNames,
  formatGeneralImageAttemptLedger,
  formatGeneralImageRefusalReason,
  type GeneralImageAttemptLedgerRecord,
} from './generalImageAttemptLedger';
import type { GeneralImageCandidate, GeneralImageDeliveryGateResult } from '@/lib/automation/generalImage/types';

function candidateFixture(
  id: string,
  patch: Partial<GeneralImageCandidate> = {},
): GeneralImageCandidate {
  return {
    id,
    pixels: { width: 1000, height: 1000, rgbaBase64: '' },
    summary: `Summary for ${id}`,
    measurement: {
      changedPixels: 1200,
      totalPixels: 1_000_000,
      meanAbsoluteDelta: 10,
      maxOutsideMaskDelta: 0,
      opaquePixels: 1_000_000,
    },
    hardChecks: 'passed',
    review: 'revise',
    reviewSummary: `Review for ${id}`,
    reviewRevision: 0,
    requirementIds: ['req-1'],
    metRequirementIds: [],
    ...patch,
  };
}

describe('generalImageAttemptLedger', () => {
  it('extracts unique built-in helper names and formats refusal reasons', () => {
    const program = [
      'def edit(images, context):',
      '    a = refine_overlay_residue(images["REPAIR"], images["finding_mask"])',
      '    b = unmix_overlay_text(a["pixels"], images["mask"])',
      '    return harmonize_subject_to_scene(b["pixels"], images["mask"])',
    ].join('\n');
    expect(extractGeneralImageHelperNames(program)).toEqual([
      'refine_overlay_residue',
      'unmix_overlay_text',
      'harmonize_subject_to_scene',
    ]);
    expect(formatGeneralImageRefusalReason({ stage: 'compile', code: 'resource-limit', exceptionClass: null, programLine: null })).toBe('compile:resource-limit');
    expect(formatGeneralImageRefusalReason({ stage: 'execute', code: 'program-error', exceptionClass: 'ValueError', programLine: 4 })).toBe('execute:program-error(ValueError)');
  });

  it('renders candidate rank, base, helpers, gate result, finding boxes, and failure reasons in both feedback and journal', () => {
    const c1 = candidateFixture('candidate-1', {
      reviewSummary: 'Left panel still has faint haze.',
      qualityEvidence: {
        version: 'general-image-localized-quality-v1',
        viewSetDigest: 'a'.repeat(64),
        findings: [{
          requirementId: 'req-1',
          viewIds: ['v0', 'v1'],
          bbox: { x: 0.312, y: 0.224, width: 0.088, height: 0.369 },
          category: 'other',
          sourceObservation: 'Clean grey side panel.',
          candidateObservation: 'Slight haze.',
          origin: 'inherited',
          disposition: 'defect',
          severity: 'major',
          confidence: 'high',
          suggestedIntervention: 'local-compositing',
        }],
      },
    });
    const c2 = candidateFixture('candidate-2', {
      reviewSummary: 'Person face drifted slightly.',
      measurement: { ...c1.measurement, changedPixels: 54000 },
    });
    const gates = new Map<string, GeneralImageDeliveryGateResult>([
      ['candidate-1', { pass: true, failures: [], measured: ['person-identity'] }],
      ['candidate-2', { pass: false, failures: ['person-identity: p95 deltaE 14.2 > 6.0'], measured: ['person-identity'] }],
    ]);
    const records: GeneralImageAttemptLedgerRecord[] = [
      {
        sequence: 1, intentRevision: 0, kind: 'image-edit', outcome: 'candidate', candidateId: 'candidate-1',
        baseLabel: 'source', helpers: [], changedPixels: 1200, outsideMaskDelta: 0, failureReason: null, note: 'Initial edit',
      },
      {
        sequence: 2, intentRevision: 0, kind: 'experiment', outcome: 'candidate', candidateId: 'candidate-2',
        baseLabel: 'REPAIR(candidate-1)', helpers: ['refine_overlay_residue'], changedPixels: 54000, outsideMaskDelta: 0, failureReason: null, note: 'Local repair',
      },
      {
        sequence: 3, intentRevision: 0, kind: 'experiment', outcome: 'refused', candidateId: null,
        baseLabel: 'REPAIR(candidate-1)', helpers: ['unmix_overlay_text'], changedPixels: null, outsideMaskDelta: null, failureReason: 'compile:resource-limit', note: 'Program too large',
      },
    ];
    const renderInput = {
      records,
      intentRevision: 0,
      candidates: [c1, c2],
      hasDeliveryGate: true,
      settledGate: (c: GeneralImageCandidate) => gates.get(c.id) ?? null,
      incumbentId: null,
      bestEffortId: 'candidate-1',
      repairParentId: 'candidate-1',
      sourceWidth: 1000,
      sourceHeight: 1000,
    };

    const feedback = formatGeneralImageAttemptLedger(renderInput);
    expect(feedback).toContain('Attempt ledger (best=candidate-1; repair-parent=candidate-1):');
    expect(feedback).toContain('candidate-1 [BEST #1]');
    expect(feedback).toContain('gate=PASS');
    expect(feedback).toContain('px=[312:400,224:593]');
    expect(feedback).toContain('candidate-2 [GATE-FAIL]');
    expect(feedback).toContain('base=REPAIR(candidate-1)');
    expect(feedback).toContain('helpers=refine_overlay_residue');
    expect(feedback).toContain('gate=FAIL(person-identity)');
    expect(feedback).toContain('reason=compile:resource-limit');

    const journal = buildGeneralImagePlannerJournal(renderInput);
    expect(journal).toHaveLength(3);
    expect(journal[0]).toMatchObject({ sequence: 1, stage: 'review', candidateId: 'candidate-1' });
    expect(journal[0]!.summary).toContain('candidate-1 [BEST #1]');
    expect(journal[1]).toMatchObject({ sequence: 2, stage: 'review', candidateId: 'candidate-2' });
    expect(journal[1]!.summary).toContain('gate=FAIL(person-identity)');
    expect(journal[2]).toMatchObject({ sequence: 3, stage: 'failure' });
    expect(journal[2]!.summary).toContain('reason=compile:resource-limit');
  });
});
