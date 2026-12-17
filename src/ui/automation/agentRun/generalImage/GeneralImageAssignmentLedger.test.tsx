// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { GeneralImageCandidate, GeneralImageRequirement, GeneralImageTaskJournalEntry, GeneralImageTaskSummary } from '@/lib/automation/generalImage/types';
import { GeneralImageActivityTimeline } from './GeneralImageActivityTimeline';
import { GeneralImageAssignmentLedger } from './GeneralImageAssignmentLedger';
import { GENERAL_IMAGE_LEDGER_COPY as COPY } from './generalImageLedgerCopy';

afterEach(cleanup);
const candidate: GeneralImageCandidate = { id: 'candidate-1', pixels: { width: 1, height: 1, rgbaBase64: 'AAAAAA==' }, summary: 'Measured only', measurement: { changedPixels: 1, totalPixels: 1, meanAbsoluteDelta: 1, maxOutsideMaskDelta: null, opaquePixels: 1 }, hardChecks: 'passed', review: 'accepted', reviewSummary: 'Accepted', reviewRevision: 3, requirementIds: ['keep'], metRequirementIds: ['replace'] };
const requirements: readonly GeneralImageRequirement[] = [{ id: 'replace', text: 'Replace the old sign.', status: 'met', step: null, basis: 'model' }, { id: 'keep', text: 'Keep the stone texture.', status: 'open', step: null, basis: null }, { id: 'done', text: 'Retain the result.', status: 'kept', step: 1, basis: 'human' }];
describe('GeneralImageAssignmentLedger', () => {
  it('shows fresh candidate claims, active work, and immutable kept receipts', () => { render(<GeneralImageAssignmentLedger requirements={requirements} activeRequirementIds={['keep']} candidates={[candidate]} selectedCandidate={candidate} incumbentCandidateId={candidate.id} steps={[{ step: 1, taskId: 'task-1', candidateId: candidate.id, candidateDigest: 'digest', requirementIds: ['replace'], basis: 'human', form: 'overlay', historyEntryId: 'history-1', layerId: 'layer-1', binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, changedPixels: 3, previewDataUrl: 'data:image/png;base64,AAAA' }]} intentRevision={3} pendingDirection={null} />); expect(screen.getByText(COPY.met)).toBeTruthy(); expect(screen.getByText(COPY.attempting)).toBeTruthy(); expect(screen.getByText(COPY.workingResult)).toBeTruthy(); expect(screen.getByRole('img', { name: COPY.stepPreview(1) }).getAttribute('src')).toContain('data:image/png'); expect(screen.getByText(COPY.showStepDetails(1))).toBeTruthy(); expect(screen.getByRole('region', { name: COPY.keptSteps }).textContent).toContain(COPY.changedPixels(3)); });
  it('distinguishes locally verified method proof from model visual review', () => {
    const visual: GeneralImageRequirement = { id: 'replace', text: 'Change the background.', status: 'met', step: null, basis: 'model', proof: { kind: 'visual' } };
    const method: GeneralImageRequirement = { id: 'method', text: 'Test a reusable method.', status: 'met', step: null, basis: 'host', proof: { kind: 'method-tested', visualRequirementIds: ['replace'] } };
    render(<GeneralImageAssignmentLedger requirements={[visual, method]} activeRequirementIds={[]} candidates={[candidate]} selectedCandidate={candidate} incumbentCandidateId={candidate.id} steps={[]} intentRevision={3} pendingDirection={null} />);
    expect(screen.getByText(COPY.modelBasis)).toBeTruthy();
    expect(screen.getByText(COPY.localMethodProof)).toBeTruthy();
    expect(screen.getByText(COPY.localProofMet)).toBeTruthy();
  });

  it('does not show old local method proof as current for a stale candidate', () => {
    const method: GeneralImageRequirement = { id: 'method', text: 'Test a reusable method.', status: 'met', step: null, basis: 'host', proof: { kind: 'method-tested', visualRequirementIds: ['replace'] } };
    render(<GeneralImageAssignmentLedger requirements={[method]} activeRequirementIds={[]} candidates={[candidate]} selectedCandidate={candidate} incumbentCandidateId={candidate.id} steps={[]} intentRevision={4} pendingDirection={null} />);
    expect(screen.queryByText(COPY.localProofMet)).toBeNull();
    expect(screen.getByText(COPY.metNeedsReview)).toBeTruthy();
  });

  it('keeps an unreviewed candidate distinct from an outdated model review', () => {
    const unreviewed: GeneralImageCandidate = { ...candidate, review: 'unreviewed', reviewRevision: null, metRequirementIds: [] };
    render(<GeneralImageAssignmentLedger requirements={requirements.map(requirement => ({ ...requirement, status: 'open', basis: null, step: null }))} activeRequirementIds={[]} candidates={[unreviewed]} selectedCandidate={unreviewed} incumbentCandidateId={null} steps={[]} intentRevision={0} pendingDirection={null} />);
    expect(screen.queryByText(COPY.staleReview)).toBeNull();
    expect(screen.queryByText(COPY.met)).toBeNull();
  });
  it('does not present old selected-candidate claims as current after a direction changes intent', () => { render(<GeneralImageAssignmentLedger requirements={requirements} activeRequirementIds={[]} candidates={[candidate]} selectedCandidate={candidate} incumbentCandidateId={null} steps={[]} intentRevision={4} pendingDirection={{ text: 'Keep it warmer.', queuedAt: 1 }} />); expect(screen.queryByText(COPY.met)).toBeNull(); expect(screen.getByText(COPY.metNeedsReview)).toBeTruthy(); expect(screen.getByText(COPY.staleReview)).toBeTruthy(); });
  it('says which result is selected in plain words with the status glyph, not a bordered pill', () => {
    const { container } = render(<GeneralImageAssignmentLedger requirements={requirements} activeRequirementIds={[]} candidates={[candidate]} selectedCandidate={candidate} incumbentCandidateId="candidate-1" steps={[]} intentRevision={0} pendingDirection={null} />);
    const said = container.querySelector('[data-general-image-ledger-selected]')!;
    expect(said.className).not.toMatch(/\bborder\b|rounded/u);
    expect(said.tagName).toBe('SPAN');
    expect(COPY.historicalReceipts).toBe('Earlier kept steps are a record, not a check of this photo.');
  });
  it('shows selected alternate evidence without borrowing the incumbent claims', () => { const alternate: GeneralImageCandidate = { ...candidate, id: 'candidate-2', metRequirementIds: ['keep'] }; render(<GeneralImageAssignmentLedger requirements={requirements.map(requirement => ({ ...requirement, status: 'open', basis: null, step: null }))} activeRequirementIds={[]} candidates={[candidate, alternate]} selectedCandidate={alternate} incumbentCandidateId={candidate.id} steps={[]} intentRevision={3} pendingDirection={null} />); expect(screen.getByText(COPY.selectedAlternate)).toBeTruthy(); expect(screen.getByText(COPY.met)).toBeTruthy(); expect(screen.queryByText(COPY.workingResult)).toBeNull(); expect(screen.getAllByText(COPY.open)).toHaveLength(2); });
  it('keeps historical receipts visible without using their claims as current proof', () => { render(<GeneralImageAssignmentLedger requirements={requirements} activeRequirementIds={[]} candidates={[candidate]} selectedCandidate={null} incumbentCandidateId={candidate.id} steps={[{ step: 1, taskId: 'task-1', candidateId: candidate.id, candidateDigest: 'digest', requirementIds: ['replace'], basis: 'human', form: 'overlay', historyEntryId: 'history-1', layerId: 'layer-1', binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, changedPixels: 3, previewDataUrl: null }]} intentRevision={3} pendingDirection={null} />); expect(screen.getByText(COPY.historicalReceipts)).toBeTruthy(); expect(screen.queryByText(COPY.met)).toBeNull(); expect(screen.getByText(COPY.metNeedsReview)).toBeTruthy(); });
  it('keeps an explicit human Keep current only for its exact selected candidate', () => { const keptRequirement: GeneralImageRequirement = { id: 'done', text: 'Retain the result.', status: 'kept', step: 1, basis: 'human' }; const humanKept = { ...candidate, review: 'unreviewed' as const, reviewRevision: null, metRequirementIds: [] }; const otherCandidate = { ...candidate, id: 'candidate-2', metRequirementIds: [] }; const steps = [{ step: 1, taskId: 'task-1', candidateId: humanKept.id, candidateDigest: 'digest', requirementIds: ['done'], basis: 'human' as const, form: 'overlay' as const, historyEntryId: 'history-1', layerId: 'layer-1', binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, changedPixels: 3, previewDataUrl: null }]; const rendered = render(<GeneralImageAssignmentLedger requirements={[keptRequirement]} activeRequirementIds={[]} candidates={[humanKept, otherCandidate]} selectedCandidate={humanKept} incumbentCandidateId={null} steps={steps} intentRevision={3} pendingDirection={null} />); expect(screen.getByText(COPY.kept(1))).toBeTruthy(); rendered.rerender(<GeneralImageAssignmentLedger requirements={[keptRequirement]} activeRequirementIds={[]} candidates={[humanKept, otherCandidate]} selectedCandidate={otherCandidate} incumbentCandidateId={null} steps={steps} intentRevision={3} pendingDirection={null} />); expect(screen.queryByText(COPY.kept(1))).toBeNull(); expect(screen.getByText(COPY.open)).toBeTruthy(); });
});
const entries: readonly GeneralImageTaskJournalEntry[] = Array.from({ length: 10 }, (_value, index) => ({ sequence: index + 1, stage: 'plan', summary: `Observable event ${String(index + 1)}`, at: 1_700_000_000_000 + index, event: 'plan', taskId: 'task-1', step: 1 }));
const tasks: readonly GeneralImageTaskSummary[] = [{ taskId: 'task-1', step: 1, outcome: 'published', startedAt: 1, endedAt: 2, modelCalls: 2, experiments: 1, inspections: 0, candidates: 1, keptStep: 1, lateResultsIgnored: 1 }];
it('does not expose exception text in activity failures', () => {
  const failure = { ...entries[0]!, event: 'failure' as const, summary: 'RAW_PROVIDER_ERROR 409' };
  render(<GeneralImageActivityTimeline entries={[failure]} tasks={[]} />);
  expect(document.body.textContent).not.toContain(failure.summary);
});
it('draws each requirement on its status ring and orbits only the one being attempted', () => {
  const { container } = render(<GeneralImageAssignmentLedger requirements={requirements} activeRequirementIds={['keep']} candidates={[candidate]} selectedCandidate={candidate} incumbentCandidateId={candidate.id} steps={[]} intentRevision={3} pendingDirection={null} />);
  const states = Array.from(container.querySelectorAll('[data-ask-status-glyph]')).map(node => node.getAttribute('data-ask-status-glyph'));
  expect(states.filter(state => state === 'pending')).toHaveLength(1);
  expect(states).toContain('met');
});
describe('GeneralImageActivityTimeline', () => { it('shows the newest eight receipts first, then expands and presents factual task outcomes', () => { render(<GeneralImageActivityTimeline entries={entries} tasks={tasks} />); const list = screen.getByRole('list', { name: COPY.activity }); expect(list.children).toHaveLength(8); expect(screen.getByText('Observable event 10', { exact: true })).toBeTruthy(); expect(screen.queryByText('Observable event 1', { exact: true })).toBeNull(); fireEvent.click(screen.getByRole('button', { name: COPY.showEarlier(2) })); expect(list.children).toHaveLength(10); expect(screen.getByText(COPY.taskOutcome(1, 'kept'))).toBeTruthy(); expect(screen.getByText(COPY.lateResults(1))).toBeTruthy(); }); });
