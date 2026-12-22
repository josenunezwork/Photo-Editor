import { expect, it } from 'vitest';
import { createInteractiveAgentRunJobPlan } from '@/lib/automation/project/jobs/types';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/index';
import { filterAutomationJobsHistory } from './automationJobsHistoryFilter';

it('finds an Ask run by the name it is shown by and by the name it was shown by before', () => {
  const run = { id: 'run', plan: createInteractiveAgentRunJobPlan() } as unknown as AutomationJobRecord;
  const other = { id: 'other', plan: { ...run.plan, kind: 'recipe', recipeSnapshot: { ...run.plan.recipeSnapshot, name: 'White Catalogue', tags: [] } } } as unknown as AutomationJobRecord;
  for (const query of ['ask run', 'Interactive Agent Run', 'agent']) expect(filterAutomationJobsHistory([run, other], query, []), query).toEqual([run]);
  expect(filterAutomationJobsHistory([run, other], 'white', [])).toEqual([other]);
  // Shown by its plain name only; the stored one is not rewritten.
  expect(run.plan.recipeSnapshot.name).toBe('Interactive Agent Run');
});
