import { describe, expect, it } from 'vitest';

import { PROJECT_SERIES_CONTINUATION_COPY } from '@/ui/automation/agentRun/project/projectSeriesContinuationCopy';
import { PROJECT_SERIES_MANIFEST_COPY } from '@/ui/automation/agentRun/project/projectSeriesManifestCopy';
import { PROJECT_MANAGEMENT_COPY } from '@/ui/automation/shared/automationProjectManagementCopy';

describe('background work is a run, listed in Activity', () => {
  it.each([
    ['project management', PROJECT_MANAGEMENT_COPY],
    ['series plan', PROJECT_SERIES_MANIFEST_COPY],
    ['series continuation', PROJECT_SERIES_CONTINUATION_COPY],
  ])('never says job in the %s copy', (_name, copy) => {
    const lines = Object.values(copy).filter((line): line is string => typeof line === 'string');
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.filter((line) => /\bjobs?\b/iu.test(line))).toEqual([]);
  });

  it('sends an unconfirmed submission to Activity before another set is prepared', () => {
    expect(PROJECT_SERIES_MANIFEST_COPY.uncertain).toBe('Submission could not be confirmed. Check Activity before preparing another set.');
  });
});
