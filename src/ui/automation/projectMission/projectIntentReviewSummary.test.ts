import { describe, expect, it } from 'vitest';

import { createProjectIntentPlanV1, projectIntentToolClassification } from '@/lib/automation/project/projectIntentPlan';

import {
  PROJECT_INTENT_REVIEW_SUMMARY_FILENAME,
  PROJECT_INTENT_REVIEW_SUMMARY_MAX_BYTES,
  projectIntentReviewSummary,
  serializeProjectIntentReviewSummary,
} from './projectIntentReviewSummary';
import {
  createProjectIntentReviewerDecisionSession,
  setProjectIntentReviewerDisposition,
  setProjectIntentReviewerNote,
  type ProjectIntentReviewerSessionBinding,
} from './projectIntentReviewerDecisions';

function plan() {
  return createProjectIntentPlanV1({
    capabilityGaps: [
      { id: 'gap-private-id', capability: 'A human must review the subject replacement before future execution.' },
    ],
    oneOffActions: [{
      arguments: { recipeId: 'private-recipe-argument' },
      classification: projectIntentToolClassification('gimpshop.apply_recipe'),
      id: 'one-off-private-id', toolName: 'gimpshop.apply_recipe',
    }],
    project: { id: 'project-private-id', version: 1 },
    representativeTargetId: 'target-one',
    replayableBatch: {
      classification: projectIntentToolClassification('gimpshop.run_project_batch'),
      lookPresetSnapshots: [],
      recipe: {
        description: 'private description', id: 'recipe-private-id', loop: 'product-cleanup', name: 'Private recipe name', tags: ['private-tag'],
        steps: [
          { type: 'apply-photo-action', action: 'denoise' },
          { type: 'add-text-layer', text: { content: 'secret copy', name: 'secret layer' } },
          { type: 'export', export: { background: 'white', fileSuffix: 'private-file-name', format: 'jpeg', quality: 0.9, scale: 1 } },
          { type: 'operator-note', note: 'operator-only private text' },
        ],
      },
    },
    targets: [{ id: 'target-one', version: 1 }, { id: 'target-two', version: 1 }],
  });
}

function binding(session: NonNullable<ReturnType<typeof createProjectIntentReviewerDecisionSession>>): ProjectIntentReviewerSessionBinding {
  return { sessionId: session.sessionId, planFingerprint: session.planFingerprint, origin: { kind: session.origin } };
}

describe('projectIntentReviewSummary', () => {
  it('builds an ordered human review projection without recipe prose or one-off arguments', () => {
    const summary = projectIntentReviewSummary(plan(), { kind: 'generated-locally', requestedOutcome: 'Prepare a clean product catalog.' });
    expect(summary).toMatchObject({ source: 'local companion proposal', targetCount: 2, editableStepCount: 2, exportStepCount: 1, noteCount: 1, canary: 'required', capabilityGapCount: 1, capabilityGapRedactedCount: 1, oneTimeProposalCount: 1, planningOnlyProposalCount: 0 });
    expect(summary.stepLabels).toEqual([
      'Apply photo action: Denoise',
      'Add a reviewed text layer',
      'Export reviewed output (JPEG, 90% quality, 1× scale, white background)',
      'Operator note (content omitted)',
    ]);
    expect(summary.proposalCanaryCounts).toEqual({ required: 0, 'not-applicable': 0, unsupported: 1 });
  });

  it('never attributes a typed request to an imported plan', () => {
    const summary = projectIntentReviewSummary(plan(), { kind: 'imported-plan' });
    expect(summary.source).toBe('imported plan');
    expect(serializeProjectIntentReviewSummary(summary)).toContain('Requested outcome: unavailable for an imported plan.');
  });

  it('serializes a bounded generic handoff and omits injected private material', () => {
    const text = serializeProjectIntentReviewSummary(projectIntentReviewSummary(plan(), {
      kind: 'generated-locally',
      requestedOutcome: 'data:image/png;base64,AAAA this injected goal must be omitted',
    }));
    expect(PROJECT_INTENT_REVIEW_SUMMARY_FILENAME).toBe('gimpshop-project-plan-review.md');
    expect(new TextEncoder().encode(text).byteLength).toBeLessThanOrEqual(PROJECT_INTENT_REVIEW_SUMMARY_MAX_BYTES);
    expect(text).toContain('Source: local companion proposal.');
    expect(text).toContain('Source origin: local companion proposal.');
    expect(text).toContain('Requested outcome: intentionally omitted from this local companion proposal handoff.');
    expect(text).not.toContain('generated locally');
    ['project-private-id', 'target-one', 'private-file-name', 'private description', 'Private recipe name', 'private-tag', 'secret copy', 'secret layer', 'operator-only private text', 'private-recipe-argument', 'gimpshop.apply_recipe', 'data:image'].forEach((value) => expect(text).not.toContain(value));
    expect(text).toContain('Planning only. Nothing executed. Future execution requires current-state, schema, consent, and canary review.');
  });

  it('keeps all sixteen capability gaps as an honest redacted count and rejects forged serializer input', () => {
    const base = plan();
    const { kind: _kind, planFingerprint: _planFingerprint, version: _version, ...input } = base;
    const sixteen = createProjectIntentPlanV1({
      ...input,
      capabilityGaps: Array.from({ length: 16 }, (_, index) => ({ id: `gap-${index}`, capability: `Capability gap ${index + 1} needs a later human review.` })),
    });
    const summary = projectIntentReviewSummary(sixteen, { kind: 'generated-locally', requestedOutcome: 'C:\\Users\\Ada\\secret \u061C\u200E\u200F\u200B model-x' });
    const text = serializeProjectIntentReviewSummary(summary);
    expect(text).toContain('16 identified; 16 model-authored gap statements were omitted');
    expect(text).not.toContain('None identified.');
    expect(text).not.toContain('Capability gap 1 needs a later human review.');
    expect(new TextEncoder().encode(text).byteLength).toBeLessThanOrEqual(PROJECT_INTENT_REVIEW_SUMMARY_MAX_BYTES);

    const hostile = {
      ...summary,
      source: 'local companion proposal',
      stepLabels: ['<img src=x onerror=alert(1)>', 'C:\\Users\\Ada\\private', 'A'.repeat(223), 'clean label'],
    };
    expect(() => serializeProjectIntentReviewSummary(hostile)).toThrow('locally created Project Intent review summary');
  });

  it('keeps no-session summaries backward compatible with ordered unreviewed annotation rows', () => {
    const artifact = plan();
    const bytes = JSON.stringify(artifact);
    const summary = projectIntentReviewSummary(artifact, { kind: 'imported-plan' });
    expect(summary.reviewerAnnotationCounts).toEqual({ unreviewed: 6, agree: 0, disagree: 0, defer: 0 });
    expect(summary.reviewerAnnotations.map((annotation) => [annotation.subjectLabel, annotation.disposition, annotation.note])).toEqual([
      ['Apply photo action: Denoise', 'unreviewed', ''],
      ['Add a reviewed text layer', 'unreviewed', ''],
      ['Export reviewed output (JPEG, 90% quality, 1× scale, white background)', 'unreviewed', ''],
      ['Operator note (content omitted)', 'unreviewed', ''],
      ['One-time proposal 1', 'unreviewed', ''],
      ['Capability gap 1', 'unreviewed', ''],
    ]);
    expect(JSON.stringify(artifact)).toBe(bytes);
  });

  it('exports only a matching current session, its canonical ordering, and safely escaped user-authored notes', () => {
    const artifact = plan();
    let session = createProjectIntentReviewerDecisionSession(artifact, { kind: 'generated-locally' })!;
    session = setProjectIntentReviewerDisposition(session, binding(session), 'replayable-batch-step:0', 'agree')!;
    session = setProjectIntentReviewerDisposition(session, binding(session), 'one-time-action:one-off-private-id', 'defer')!;
    const noted = setProjectIntentReviewerNote(session, binding(session), 'capability-gap:gap-private-id', '# heading - **not a row** <script> Do ~~not~~ run')!;
    expect(noted.kind).toBe('saved');
    if (noted.kind === 'saved') session = noted.session;
    const text = serializeProjectIntentReviewSummary(projectIntentReviewSummary(artifact, { kind: 'generated-locally', requestedOutcome: 'omitted' }, session));
    expect(text).toContain(`Plan fingerprint: ${artifact.planFingerprint}`);
    expect(text).not.toContain('Plan fingerprint: unavailable');
    expect(text).toContain('(correlation only; not authentication or authorization).');
    expect(text).toContain('Disposition counts: 4 unreviewed, 1 agree, 0 disagree, 1 defer.');
    expect(text).toContain('1. Apply photo action: Denoise — Agree.');
    expect(text).toContain('5. One-time proposal 1 — Defer.');
    expect(text).toContain('6. Capability gap 1 — Unreviewed. User-authored note: \\# heading \\- \\*\\*not a row\\*\\* \\<script\\> Do \\~\\~not\\~\\~ run');
    expect(text).toContain('Advisory reviewer annotations only. Nothing was accepted for execution, approved, authorized, canaried, queued, or run.');
    ['gap-private-id', 'one-off-private-id', 'private-recipe-argument', 'private description', 'Prepare a clean product catalog.'].forEach((value) => expect(text).not.toContain(value));
  });

  it('fails closed for mismatched plan, origin, stale session, or unknown subjects', () => {
    const artifact = plan();
    const session = createProjectIntentReviewerDecisionSession(artifact, { kind: 'generated-locally' })!;
    expect(() => projectIntentReviewSummary(artifact, { kind: 'imported-plan' }, session)).toThrow('current local reviewer session');
    const { kind: _kind, planFingerprint: _fingerprint, version: _version, ...input } = artifact;
    const changed = createProjectIntentPlanV1({ ...input, capabilityGaps: [] });
    expect(() => projectIntentReviewSummary(changed, { kind: 'generated-locally', requestedOutcome: 'omitted' }, session)).toThrow('current local reviewer session');
    const forged = { ...session, decisions: { ...session.decisions, unknown: { disposition: 'agree', note: '' } } };
    expect(() => projectIntentReviewSummary(artifact, { kind: 'generated-locally', requestedOutcome: 'omitted' }, forged)).toThrow('current local reviewer session');
  });

  it('preserves the reviewed 96 KiB encoded limit', () => {
    expect(PROJECT_INTENT_REVIEW_SUMMARY_MAX_BYTES).toBe(96 * 1024);
    const text = serializeProjectIntentReviewSummary(projectIntentReviewSummary(plan(), { kind: 'imported-plan' }));
    expect(new TextEncoder().encode(text).byteLength).toBeLessThanOrEqual(PROJECT_INTENT_REVIEW_SUMMARY_MAX_BYTES);
  });

  it('freezes locally created summaries and rejects post-creation mutation rather than trusting a public DTO', () => {
    const summary = projectIntentReviewSummary(plan(), { kind: 'imported-plan' });
    expect(Object.isFrozen(summary)).toBe(true);
    expect(Object.isFrozen(summary.stepLabels)).toBe(true);
    expect(Object.isFrozen(summary.proposalCanaryCounts)).toBe(true);
    expect(Object.isFrozen(summary.reviewerAnnotationCounts)).toBe(true);
    expect(Object.isFrozen(summary.reviewerAnnotations)).toBe(true);
    expect(Object.isFrozen(summary.reviewerAnnotations[0]!)).toBe(true);
    expect(() => { ((summary.reviewerAnnotations as unknown) as Array<{ note: string }>)[0]!.note = '<script>inject</script>'; }).toThrow();
    expect(() => serializeProjectIntentReviewSummary({ ...summary })).toThrow('locally created Project Intent review summary');
    expect(serializeProjectIntentReviewSummary(summary)).not.toContain('inject');
  });

  it('snapshots an ordinary origin once and rejects getter, stateful, and proxy origin shapes without invoking getters', () => {
    let reads = 0;
    const getterOrigin = Object.defineProperty({}, 'kind', { enumerable: true, get() { reads += 1; return 'imported-plan'; } });
    expect(() => projectIntentReviewSummary(plan(), getterOrigin as never)).toThrow('valid Project Intent review origin');
    expect(reads).toBe(0);
    const stateful = { get kind() { reads += 1; return reads === 1 ? 'imported-plan' : 'generated-locally'; } };
    expect(() => projectIntentReviewSummary(plan(), stateful as never)).toThrow('valid Project Intent review origin');
    expect(reads).toBe(0);
    const proxied = new Proxy({ kind: 'imported-plan' }, { getOwnPropertyDescriptor() { throw new Error('proxy trap'); } });
    expect(() => projectIntentReviewSummary(plan(), proxied as never)).toThrow('valid Project Intent review origin');
  });

  it('normalizes Unicode line separators and stays bounded for a full punctuation-heavy 96-subject review', () => {
    const base = plan();
    const { kind: _kind, planFingerprint: _fingerprint, version: _version, ...input } = base;
    const full = createProjectIntentPlanV1({
      ...input,
      capabilityGaps: Array.from({ length: 16 }, (_, index) => ({ id: `gap-${index}`, capability: `Gap ${index}` })),
      oneOffActions: Array.from({ length: 16 }, (_, index) => ({ id: `action-${index}`, toolName: 'gimpshop.apply_recipe', arguments: {}, classification: projectIntentToolClassification('gimpshop.apply_recipe') })),
      replayableBatch: { ...base.replayableBatch!, recipe: { ...base.replayableBatch!.recipe, steps: Array.from({ length: 64 }, () => ({ type: 'apply-photo-action' as const, action: 'denoise' as const })) } },
    });
    let session = createProjectIntentReviewerDecisionSession(full, { kind: 'imported-plan' })!;
    for (const subject of session.subjects) {
      const result = setProjectIntentReviewerNote(session, binding(session), subject.key, '!'.repeat(256));
      expect(result?.kind).toBe('saved');
      if (result?.kind === 'saved') session = result.session;
    }
    const text = serializeProjectIntentReviewSummary(projectIntentReviewSummary(full, { kind: 'imported-plan' }, session));
    expect(new TextEncoder().encode(text).byteLength).toBeLessThanOrEqual(PROJECT_INTENT_REVIEW_SUMMARY_MAX_BYTES);
    const separatorSession = createProjectIntentReviewerDecisionSession(plan(), { kind: 'imported-plan' })!;
    const noted = setProjectIntentReviewerNote(separatorSession, binding(separatorSession), 'capability-gap:gap-private-id', 'keep\u2028this\u2029local');
    expect(noted?.kind).toBe('saved');
    if (noted?.kind === 'saved') {
      const separatorText = serializeProjectIntentReviewSummary(projectIntentReviewSummary(plan(), { kind: 'imported-plan' }, noted.session));
      expect(separatorText).toContain('keep this local');
      expect(separatorText).not.toContain('\u2028');
      expect(separatorText).not.toContain('\u2029');
    }
  });
});
