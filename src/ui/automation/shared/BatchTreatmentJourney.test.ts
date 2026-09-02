import { describe, expect, it } from 'vitest';

import { batchTreatmentJourneyItems } from './BatchTreatmentJourney';

describe('batchTreatmentJourneyItems', () => {
  it('marks only the active review phase as current', () => {
    expect(batchTreatmentJourneyItems('plan')).toEqual([
      { id: 'scope', label: 'Scope', state: 'complete' },
      { id: 'plan', label: 'Plan', state: 'current' },
      { id: 'test', label: 'Test & Review', state: 'upcoming' },
      { id: 'run', label: 'Run', state: 'upcoming' },
    ]);
  });

  it('shows every review phase as complete when the durable run is current', () => {
    expect(batchTreatmentJourneyItems('run').map((item) => item.state)).toEqual(
      ['complete', 'complete', 'complete', 'current'],
    );
  });

  it('marks the complete journey without leaving an active execution step', () => {
    expect(
      batchTreatmentJourneyItems('run', true).map((item) => item.state),
    ).toEqual(['complete', 'complete', 'complete', 'complete']);
  });
});
