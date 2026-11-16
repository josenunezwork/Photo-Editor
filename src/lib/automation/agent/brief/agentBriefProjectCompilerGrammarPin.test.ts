import { expect, it } from 'vitest';
import { inspectLibraryProjectBriefGoalBlockV1 } from './agentBriefProjectCompiler';
it('treats a constraint as context while still refusing authority and credentials', () => {
  for (const text of ['Do not use api key', 'Bearer abcdefghijklmnopqrstuvwxyz123456']) {
    expect(inspectLibraryProjectBriefGoalBlockV1('Project', { objective: '', keep: [], avoid: [text], successChecks: [], updatedAt: 0 }).ok).toBe(false);
  }
});
