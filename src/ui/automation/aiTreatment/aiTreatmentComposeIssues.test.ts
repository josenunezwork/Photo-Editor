import { describe, expect, it } from 'vitest';

import { aiTreatmentComposeIssues } from './aiTreatmentComposeIssues';

const ready = {
  companionReady: true,
  connectionChecking: false,
  hasCapabilityGap: false,
  hasComposeError: false,
  hasConsent: true,
  exampleIssue: 'none',
  hasGoal: true,
  hasPlanningRecovery: false,
  hasPreviewableSelectedPhoto: true,
  hasAdvertisedPlanningRoute: true,
  hasSelectedPhoto: true,
  isExampleMode: false,
  planningRouteAvailable: true,
  previewsReady: true,
  representativePreviewAvailable: true,
  unsafeGoalMessage: null,
} as const;

describe('aiTreatmentComposeIssues', () => {
  it('returns no issue when every current requirement is ready', () => {
    expect(aiTreatmentComposeIssues(ready)).toEqual([]);
  });

  it('gives each example state one exact replacement action and keeps unsafe goals first', () => {
    expect(aiTreatmentComposeIssues({ ...ready, isExampleMode: true, exampleIssue: 'missing-original' })[0]).toMatchObject({ kind: 'missing-original', actionLabel: 'Add Original' });
    expect(aiTreatmentComposeIssues({ ...ready, isExampleMode: true, exampleIssue: 'missing-desired' })[0]).toMatchObject({ kind: 'missing-desired', actionLabel: 'Add Desired Result' });
    expect(aiTreatmentComposeIssues({ ...ready, isExampleMode: true, exampleIssue: 'duplicate-local' })[0]).toMatchObject({ kind: 'duplicate-local-examples', actionLabel: 'Replace Desired Result' });
    expect(aiTreatmentComposeIssues({ ...ready, isExampleMode: true, exampleIssue: 'missing-desired', unsafeGoalMessage: 'Remove the secret first.' })[0]).toMatchObject({ kind: 'unsafe-goal', actionLabel: 'Revise Goal' });
  });

  it('uses an honest preview requirement and route-specific connection copy', () => {
    expect(aiTreatmentComposeIssues({ ...ready, representativePreviewAvailable: false, hasPreviewableSelectedPhoto: false })[0]).toMatchObject({ kind: 'open-or-readd-preview-photo' });
    expect(aiTreatmentComposeIssues({ ...ready, planningRouteAvailable: false })[0]).toMatchObject({ kind: 'planning-quality', actionLabel: 'Choose Planning Quality' });
    expect(aiTreatmentComposeIssues({ ...ready, hasAdvertisedPlanningRoute: false, planningRouteAvailable: false })[0]).toMatchObject({ kind: 'connection', actionLabel: 'Recheck Connection' });
  });

  it('lets dedicated compose states outrank ordinary requirements', () => {
    expect(aiTreatmentComposeIssues({ ...ready, hasComposeError: true, unsafeGoalMessage: 'Unsafe.' })[0]?.kind).toBe('compose-error');
    expect(aiTreatmentComposeIssues({ ...ready, hasPlanningRecovery: true })[0]?.kind).toBe('planning-recovery');
    expect(aiTreatmentComposeIssues({ ...ready, hasCapabilityGap: true })[0]?.kind).toBe('capability-gap');
  });

  it('blocks planning while a connection check is in flight', () => {
    expect(aiTreatmentComposeIssues({ ...ready, connectionChecking: true })[0]).toMatchObject({ kind: 'connection-checking', actionLabel: 'Wait for Connection Check' });
  });
});
