import { describe, expect, it } from 'vitest';
import { creativeAssignmentBriefFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentBriefV1, CreativeAssignmentClauseV1, CreativeAssignmentSupportV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { assignmentUnservedBriefRefusalV1 } from './assignmentScheduling';

function brief(...supports: readonly CreativeAssignmentSupportV1[]): CreativeAssignmentBriefV1 {
  const clauses: CreativeAssignmentClauseV1[] = supports.map((support, index) => ({
    clauseId: `clause-${index}`, wording: `Clause ${index}`, required: true, acceptanceMethod: 'mechanical',
    operation: null, scope: { kind: 'whole-photo' }, support,
    assessment: support === 'executable' ? 'unattempted' : 'unserved', dependsOn: [], conflictsWith: [],
  }));
  return { ...creativeAssignmentBriefFixtureV1(), clauses };
}

describe('unserved brief announcement', () => {
  it('announces unsupported only when every clause is meaning this workflow cannot execute', () => {
    expect(assignmentUnservedBriefRefusalV1(brief('unsupported'))).toBe('unsupported');
    expect(assignmentUnservedBriefRefusalV1(brief('guided'))).toBe('unsupported');
    expect(assignmentUnservedBriefRefusalV1(brief('unsupported', 'guided'))).toBe('unsupported');
  });

  it('never preempts a clarification, a target review or servable work', () => {
    expect(assignmentUnservedBriefRefusalV1(brief('needs-clarification'))).toBeNull();
    expect(assignmentUnservedBriefRefusalV1(brief('needs-target'))).toBeNull();
    expect(assignmentUnservedBriefRefusalV1(brief('unsupported', 'needs-clarification'))).toBeNull();
    expect(assignmentUnservedBriefRefusalV1(brief('unsupported', 'executable'))).toBeNull();
    expect(assignmentUnservedBriefRefusalV1(brief('guided', 'already-satisfied'))).toBeNull();
  });

  it('says nothing about a brief that carries no clauses at all', () => {
    expect(assignmentUnservedBriefRefusalV1(brief())).toBeNull();
  });
});
