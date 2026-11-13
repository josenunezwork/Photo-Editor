// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import { creativeAssignmentCheckedViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentDispatchResultV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import { AskOptionsCloseContext } from '@/ui/automation/agentRun/creative/partner/askOptionsClose';
import { TasteComparisonLauncher } from './TasteComparisonLauncher';

afterEach(cleanup);

async function launch(result: CreativeAssignmentDispatchResultV1) {
  // A checked draft whose only operation is a whole-photo warmth: one comparable property, so the launcher starts it.
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const draft = await createCreativeAssignmentDraftV1({ assignmentId: checked.assignmentId, branchId: checked.currentDraft!.branchId,
    parentBranchId: checked.currentDraft!.parentBranchId, intentRevision: checked.currentDraft!.intentRevision,
    graph: { ...checked.currentDraft!.graph, regions: [],
      operations: checked.currentDraft!.graph.operations.filter(operation => operation.kind === 'temperature' && operation.scope.kind === 'whole-photo') } });
  const view = { ...checked, currentDraft: draft, actions: { ...checked.actions, 'start-taste': { enabled: true as const } } };
  const closeOptions = vi.fn();
  const onStart = vi.fn(() => result);
  render(<AskOptionsCloseContext.Provider value={closeOptions}><TasteComparisonLauncher view={view} onStart={onStart} /></AskOptionsCloseContext.Provider>);
  fireEvent.click(screen.getByRole('button'));
  expect(onStart).toHaveBeenCalledOnce();
  return closeOptions;
}

describe('TasteComparisonLauncher in More Options', () => {
  it('closes More Options once a comparison has started, because the comparison is then the decision', async () => {
    expect(await launch({ code: 'accepted' })).toHaveBeenCalledOnce();
  });

  it('leaves More Options open when the start is refused, so the reason stays in view', async () => {
    expect(await launch({ code: 'refused', reason: 'stale-attempt' })).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).not.toBe('');
  });
});
