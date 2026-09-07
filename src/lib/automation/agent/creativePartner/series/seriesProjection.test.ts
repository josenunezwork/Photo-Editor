import { describe, expect, it } from 'vitest';
import { seriesPreparationStateFixtureV1, seriesPublicationJournalFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { projectRecoveredSeriesJournalV1, projectRecoveredSeriesPreparationV1 } from './seriesProjection';

describe('inert series recovery presentation', () => {
  it('projects an interrupted dispatch as uncertainty without mutating the stored fact', async () => {
    const journal = await seriesPublicationJournalFixtureV1();
    const interrupted = { ...journal, targets: journal.targets.map((target, index) => index === 0 ? { ...target, status: 'dispatching', expectedProjectUpdatedAt: journal.manifest.projectUpdatedAt, startedAt: journal.createdAt } : target) };
    const projected = await projectRecoveredSeriesJournalV1(interrupted);
    expect(projected?.status).toBe('uncertain'); expect(projected?.targets[0]?.status).toBe('uncertain');
    expect(interrupted.targets[0]?.status).toBe('dispatching');
  });
  it('does not infer a failed Prepare retry grant from an interrupted native attempt', () => {
    const state = seriesPreparationStateFixtureV1();
    const interrupted = { ...state, status: 'preparing', budget: { ...state.budget, targets: state.budget.targets.map((target, index) => index ? target : { ...target, initialAttemptsSpent: 1 }) },
      targets: state.targets.map((target, index) => index ? target : { documentRefId: target.documentRefId, phase: 'preparing', kind: 'initial', retainedEvidence: null, attemptId: 'interrupted-1' }) };
    expect(projectRecoveredSeriesPreparationV1(interrupted)?.targets[0]).toMatchObject({ phase: 'needs-decision', reason: 'recovery-required' });
    expect(projectRecoveredSeriesPreparationV1(interrupted)?.status).toBe('stopped');
  });
});
