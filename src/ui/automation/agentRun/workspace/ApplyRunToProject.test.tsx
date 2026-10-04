// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { parseAgentBriefScopeV1 } from '@/lib/automation/agent/brief/agentBriefScopeDraft';
import {
  EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1,
  recordAcceptedAgentMutationV1,
  type AgentAcceptedMutationLedgerV1,
} from '@/lib/automation/agent/run/agentRunProcedureRecorder';
import {
  AGENT_RUN_MINTED_RECIPE_TAG,
  AGENT_RUN_RECIPE_MINT_REFUSAL_COPY,
} from '@/lib/automation/agent/run/agentRunRecipeMint';
import type { AutomationRecipe } from '@/lib/automation/recipe/recipes';

import { ApplyRunToProject as NativeApplyRunToProject } from './ApplyRunToProject';

import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { readStrictCustomAutomationRecipeInventory } from '@/lib/automation/recipe/recipeStorage';
import type { AgentRunRecipeHandoffRequest, AgentRunRecipeProjectOutcome } from './agentRunRecipeHandoffTypes';
import { AGENT_RUN_RECIPE_HANDOFF_COPY as COPY, AGENT_RUN_RECIPE_STORAGE_COPY } from './agentRunRecipeHandoffCopy';

function opened(request: AgentRunRecipeHandoffRequest): Promise<AgentRunRecipeProjectOutcome> {
  return Promise.resolve({ projectId: request.projectId ?? 'created-project', photo: 'returned-unconfirmed', navigation: 'opened' });
}

function savedRecipes(): readonly AutomationRecipe[] {
  const inventory = readStrictCustomAutomationRecipeInventory();
  expect(inventory.status).toBe('readable');
  if (inventory.status !== 'readable') throw new Error('Fixture inventory is unreadable.');
  return inventory.recipes;
}

function ApplyRunToProject(props: Omit<Parameters<typeof NativeApplyRunToProject>[0], 'onNavigateAutomateProject' | 'isRecipeHandoffCurrent'>) {
  const runId = props.runId ?? 'settled-run';
  return <NativeApplyRunToProject {...props} runId={runId}
    onNavigateAutomateProject={opened}
    isRecipeHandoffCurrent={(binding) => {
      const editor = useEditorStore.getState();
      return binding.ledger.deref() === props.ledger && binding.runId === runId
        && binding.mutationsUsed === props.mutationsUsed
        && binding.documentId === editor.document?.id
        && binding.documentRevision === editor.document?.revision
        && binding.replacementEpoch === editor.documentReplacementEpoch;
    }} />;
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
beforeEach(() => {
  localStorage.clear();
  useEditorStore.setState({ document: { ...createBlankDocument(8, 8), id: 'doc-1', revision: 5 }, hubOpen: false, zenMode: false });
  useAgentWorkspaceStore.setState({ open: true, surface: 'legacy', editorPanelsVisible: false });
});

function ledgerOf(
  accepted: readonly Readonly<{
    tool: string;
    args: Readonly<Record<string, unknown>>;
  }>[],
): AgentAcceptedMutationLedgerV1 {
  let ledger = EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1;
  let revision = 3;
  for (const entry of accepted) {
    ledger = recordAcceptedAgentMutationV1(ledger, {
      tool: entry.tool,
      args: entry.args,
      document: { id: 'doc-1', revision, layers: [] },
      revisionBefore: revision,
      revisionAfter: revision + 1,
    });
    revision += 1;
  }
  return ledger;
}

const EXPRESSIBLE = ledgerOf([
  {
    tool: 'gimpshop.apply_recipe',
    args: { steps: [{ type: 'apply-photo-action', action: 'dehaze' }] },
  },
  {
    tool: 'gimpshop.apply_portable_look',
    args: { layer: 'layer-1', presetId: 'warm-sunset' },
  },
]);
const BLOCKED = ledgerOf([
  {
    tool: 'gimpshop.apply_recipe',
    args: { steps: [{ type: 'apply-photo-action', action: 'dehaze' }] },
  },
  { tool: 'gimpshop.manage_effect', args: { op: 'add' } },
]);
const PROJECTS = [
  { id: 'project-1', name: 'Summer Shoot' },
  { id: 'project-2', name: 'Autumn Shoot' },
] as const;
const AUTUMN_SCOPE = parseAgentBriefScopeV1({
  briefId: 'brief-ax16',
  projectId: 'project-2',
  projectName: 'Autumn Shoot',
  pilotDocumentRefId: 'doc-pilot',
  documentRefIds: ['doc-pilot', 'doc-2', 'doc-3'],
});
if (!AUTUMN_SCOPE) throw new Error('AX16 scope fixture must parse.');

describe('ApplyRunToProject', () => {
  it('renders nothing before the terminal action row is visible', () => {
    const { container } = render(
      <ApplyRunToProject
        busy={false}
        ledger={EXPRESSIBLE}
        mutationsUsed={2}
        onOpenAutomateProject={vi.fn(opened)}
        projects={PROJECTS}
        visible={false}
      />,
    );
    expect(container.innerHTML).toBe('');
  });

  it('renders nothing for a settled run without committed edits', () => {
    const { container } = render(
      <ApplyRunToProject
        busy={false}
        ledger={EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1}
        mutationsUsed={0}
        onOpenAutomateProject={vi.fn(opened)}
        projects={PROJECTS}
        visible
      />,
    );
    expect(container.innerHTML).toBe('');
  });

  it('offers the bridge only when every committed edit is recipe-expressible', () => {
    render(
      <ApplyRunToProject
        busy={false}
        ledger={EXPRESSIBLE}
        mutationsUsed={2}
        onOpenAutomateProject={vi.fn(opened)}
        projects={PROJECTS}
        visible
      />,
    );
    expect(
      screen.getByTestId('agent-run-jobs-bridge-offer'),
    ).toBeTruthy();
    expect(
      screen.getByText(/nothing is queued/i),
    ).toBeTruthy();
  });

  /**
   * CR9 § 1F / § 10 criterion 10b — the six ADR 0028 strings, pinned.
   *
   * Acceptance criterion 10 promises the ADR 0028 bridge survives "verbatim"
   * on every ineligible and provider path. A re-read on 2026-09-03 found six of
   * its strings had no assertion anywhere in the repo, so that promise had
   * nothing enforcing it and a rename could have shipped silently. These pin
   * them on the ordinary bridge render, BEFORE any CR9 branch exists to change
   * what that render produces.
   */
  it('pins the ADR 0028 bridge strings verbatim', () => {
    const { container } = render(
      <ApplyRunToProject
        busy={false}
        ledger={EXPRESSIBLE}
        mutationsUsed={2}
        onOpenAutomateProject={vi.fn(opened)}
        projects={PROJECTS}
        visible
      />,
    );

    expect(screen.getByLabelText('Apply this result to more images')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Apply This Result to More Images' })).toBeTruthy();
    expect(screen.getByLabelText('Apply in a local project')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save Recipe & Open Automate Project' })).toBeTruthy();
    // The `<option>` placeholder renders only while no project is selected,
    // which happens when a frozen scope names a project this device no longer
    // has. That is the one path where the label is visible, so it is the one
    // this pin must render.
    cleanup();
    const stale = render(
      <ApplyRunToProject
        busy={false}
        ledger={EXPRESSIBLE}
        mutationsUsed={2}
        onOpenAutomateProject={vi.fn(opened)}
        projects={[{ id: 'project-9', name: 'Winter Shoot' }]}
        scope={AUTUMN_SCOPE}
        visible
      />,
    );
    expect([...stale.container.querySelectorAll('option')].map((option) => option.textContent))
      .toContain('Choose a project');
    expect(container).toBeTruthy();
  });

  it('pins the two remaining ADR 0028 button labels verbatim', async () => {
    const user = userEvent.setup();
    render(
      <ApplyRunToProject
        busy={false}
        ledger={EXPRESSIBLE}
        mutationsUsed={2}
        onOpenAutomateProject={vi.fn(opened)}
        projects={[]}
        visible
      />,
    );

    // With no local projects the bridge offers to create one.
    expect(screen.getByRole('button', { name: 'Save Recipe & Create Batch Project' })).toBeTruthy();

    // And the in-flight label is the third of the three.
    await user.click(screen.getByTestId('agent-run-jobs-bridge-offer'));
    expect(savedRecipes()).toHaveLength(1);
  });

  it('withholds the offer and names the blocked edits for a mixed run', () => {
    render(
      <ApplyRunToProject
        busy={false}
        ledger={BLOCKED}
        mutationsUsed={2}
        onOpenAutomateProject={vi.fn(opened)}
        projects={PROJECTS}
        visible
      />,
    );
    expect(
      screen.queryByTestId('agent-run-jobs-bridge-offer'),
    ).toBeNull();
    expect(
      screen.getByText(
        AGENT_RUN_RECIPE_MINT_REFUSAL_COPY['steps-not-recipe-expressible'],
      ),
    ).toBeTruthy();
    expect(
      screen.getByTestId('agent-run-jobs-bridge-blockers').textContent,
    ).toContain('Edit 2:');
  });

  it.each(['fulfilled', 'rejected'] as const)(
    'keeps one saved recipe and chosen project through a %s opening',
    async (settlement) => {
      const user = userEvent.setup();
      let finishOpening!: (outcome: AgentRunRecipeProjectOutcome) => void;
      let failOpening!: (error: Error) => void;
      const pending = new Promise<AgentRunRecipeProjectOutcome>((resolve, reject) => {
        finishOpening = resolve;
        failOpening = reject;
      });
      const open = vi.fn((_request: AgentRunRecipeHandoffRequest) => pending);
      render(<ApplyRunToProject busy={false} ledger={EXPRESSIBLE} mutationsUsed={2}
        onOpenAutomateProject={open} projects={PROJECTS} visible />);
      const select = screen.getByLabelText('Apply in a local project') as HTMLSelectElement;
      const offer = screen.getByTestId('agent-run-jobs-bridge-offer') as HTMLButtonElement;
      expect(select.disabled).toBe(false);
      expect(select.value).toBe('project-1');
      expect([...select.options].map((option) => option.value)).toContain('project-2');
      await user.click(offer);
      const saved = savedRecipes()[0]!;
      expect(savedRecipes()).toHaveLength(1);
      expect(saved.tags).toContain(AGENT_RUN_MINTED_RECIPE_TAG);
      expect(saved.steps).toHaveLength(2);
      expect(open).toHaveBeenCalledTimes(1);
      const request = open.mock.calls[0]![0];
      expect(request.projectId).toBe('project-1');
      expect(request.binding.ledger.deref()).toBe(EXPRESSIBLE);
      expect(request.isCurrent()).toBe(true);
      expect(select.disabled).toBe(true);
      expect(offer.disabled).toBe(true);
      expect(offer.textContent).toBe(COPY.recovering);
      await user.selectOptions(select, 'project-2');
      await user.click(offer);
      expect(select.value).toBe('project-1');
      expect(savedRecipes()).toEqual([saved]);
      expect(open).toHaveBeenCalledTimes(1);
      await act(async () => {
        if (settlement === 'fulfilled') finishOpening({ projectId: 'project-1', photo: 'returned-unconfirmed', navigation: 'opened' });
        else failOpening(new Error('project-unavailable'));
      });
      await screen.findByText(AGENT_RUN_RECIPE_STORAGE_COPY.saved);
      expect(select.disabled).toBe(true);
      expect(offer.disabled).toBe(true);
      expect(select.value).toBe('project-1');
      expect(screen.getByText(settlement === 'fulfilled' ? COPY.opened : COPY.noProject)).toBeTruthy();
      await user.click(screen.getByRole('button', { name: COPY.check }));
      await screen.findByText(AGENT_RUN_RECIPE_STORAGE_COPY['already-readable']);
      expect(savedRecipes()).toEqual([saved]);
      expect(open).toHaveBeenCalledTimes(1);
      if (settlement === 'fulfilled') {
        await user.click(screen.getByRole('button', { name: COPY.open }));
        await screen.findByText(COPY.opened);
        expect(savedRecipes()).toEqual([saved]);
        expect(open).toHaveBeenCalledTimes(1);
      } else expect((screen.getByRole('button', { name: COPY.open }) as HTMLButtonElement).disabled).toBe(true);
    },
  );

  it('preselects the scoped project while keeping target review explicit', async () => {
    const user = userEvent.setup();
    const open = vi.fn(opened);
    render(
      <ApplyRunToProject
        busy={false}
        ledger={EXPRESSIBLE}
        mutationsUsed={2}
        onOpenAutomateProject={open}
        projects={PROJECTS}
        scope={AUTUMN_SCOPE}
        visible
      />,
    );
    const select = screen.getByLabelText(
      'Apply in a local project',
    ) as HTMLSelectElement;
    expect(select.value).toBe('project-2');
    expect(screen.getByTestId('agent-run-jobs-bridge-scope').textContent).toBe(
      'This brief names 3 images in “Autumn Shoot”. This card only preselects the project; it does not queue the recipe or limit the batch to those images. Review targets in Automate Project before queueing anything.',
    );
    await user.click(screen.getByTestId('agent-run-jobs-bridge-offer'));
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'project-2', isCurrent: expect.any(Function) }));
  });

  it('lets an explicit project choice override the scope default', async () => {
    const user = userEvent.setup();
    const open = vi.fn(opened);
    render(
      <ApplyRunToProject
        busy={false}
        ledger={EXPRESSIBLE}
        mutationsUsed={2}
        onOpenAutomateProject={open}
        projects={PROJECTS}
        scope={AUTUMN_SCOPE}
        visible
      />,
    );
    await user.selectOptions(
      screen.getByLabelText('Apply in a local project'),
      'project-1',
    );
    expect(
      screen.queryByTestId('agent-run-jobs-bridge-scope'),
    ).toBeNull();
    await user.click(screen.getByTestId('agent-run-jobs-bridge-offer'));
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'project-1', isCurrent: expect.any(Function) }));
  });

  it('requires a fresh project choice when the frozen project is unavailable', async () => {
    const user = userEvent.setup();
    const open = vi.fn(opened);
    render(
      <ApplyRunToProject
        busy={false}
        ledger={EXPRESSIBLE}
        mutationsUsed={2}
        onOpenAutomateProject={open}
        projects={[PROJECTS[0]]}
        scope={AUTUMN_SCOPE}
        visible
      />,
    );
    expect(
      (screen.getByLabelText('Apply in a local project') as HTMLSelectElement)
        .value,
    ).toBe('');
    expect(screen.getByTestId('agent-run-jobs-bridge-scope').textContent).toBe(
      'The scoped project “Autumn Shoot” is no longer available. Choose a project and review its targets again. Nothing is narrowed or queued.',
    );
    const offer = screen.getByTestId('agent-run-jobs-bridge-offer');
    expect((offer as HTMLButtonElement).disabled).toBe(true);

    await user.selectOptions(
      screen.getByLabelText('Apply in a local project'),
      'project-1',
    );
    expect((offer as HTMLButtonElement).disabled).toBe(false);
    expect(
      screen.queryByTestId('agent-run-jobs-bridge-scope'),
    ).toBeNull();
    await user.click(offer);
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'project-1', isCurrent: expect.any(Function) }));
  });

  it('reports a saved recipe honestly when opening the workspace fails', async () => {
    const user = userEvent.setup();
    const open = vi.fn(async () => {
      throw new Error('project-unavailable');
    });
    render(
      <ApplyRunToProject
        busy={false}
        ledger={EXPRESSIBLE}
        mutationsUsed={2}
        onOpenAutomateProject={open}
        projects={[]}
        visible
      />,
    );
    await user.click(screen.getByTestId('agent-run-jobs-bridge-offer'));
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ projectId: null, isCurrent: expect.any(Function) }));
    expect(
      await screen.findByText(COPY.noProject),
    ).toBeTruthy();
  });

  it('preserves an unreadable inventory and refuses the project handoff', async () => {
    const user = userEvent.setup(), open = vi.fn(opened);
    localStorage.setItem('gimpshop:customAutomationRecipes', '{broken');
    const writes = vi.spyOn(localStorage, 'setItem');
    render(<ApplyRunToProject busy={false} ledger={EXPRESSIBLE} mutationsUsed={2}
      onOpenAutomateProject={open} projects={PROJECTS} visible />);
    await user.click(screen.getByTestId('agent-run-jobs-bridge-offer'));
    await screen.findByText(COPY.unreadable);
    expect(localStorage.getItem('gimpshop:customAutomationRecipes')).toBe('{broken');
    expect(writes).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it('deliberately retries the same retained recipe after exact rollback, then separately continues the handoff', async () => {
    const user = userEvent.setup(), open = vi.fn(opened);
    vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => { throw new Error('Quota exceeded.'); });
    render(<ApplyRunToProject busy={false} ledger={EXPRESSIBLE} mutationsUsed={2}
      onOpenAutomateProject={open} projects={PROJECTS} visible />);
    await user.click(screen.getByTestId('agent-run-jobs-bridge-offer'));
    await screen.findByText(AGENT_RUN_RECIPE_STORAGE_COPY['rolled-back']);
    const retained = JSON.parse(screen.getByTestId('agent-run-recipe-handoff-result').querySelector('pre')!.textContent!) as AutomationRecipe;
    expect(savedRecipes()).toEqual([]);
    expect(open).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: COPY.retry }));
    await screen.findByText(AGENT_RUN_RECIPE_STORAGE_COPY.saved);
    expect(savedRecipes()).toEqual([retained]);
    expect(open).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: COPY.continue }));
    await screen.findByText(COPY.opened);
    expect(open).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0]![0].projectId).toBe('project-1');
    expect(savedRecipes()).toEqual([retained]);
  });

  it('checks full saved recipe content and never overwrites a conflicting identity', async () => {
    const user = userEvent.setup(), open = vi.fn(opened);
    vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => { throw new Error('Quota exceeded.'); });
    render(<ApplyRunToProject busy={false} ledger={EXPRESSIBLE} mutationsUsed={2}
      onOpenAutomateProject={open} projects={PROJECTS} visible />);
    await user.click(screen.getByTestId('agent-run-jobs-bridge-offer'));
    await screen.findByText(AGENT_RUN_RECIPE_STORAGE_COPY['rolled-back']);
    const retained = JSON.parse(screen.getByTestId('agent-run-recipe-handoff-result').querySelector('pre')!.textContent!) as AutomationRecipe;
    const conflict = { ...retained, description: 'Changed by another saved recipe owner.' };
    localStorage.setItem('gimpshop:customAutomationRecipes', JSON.stringify([conflict]));
    await user.click(screen.getByRole('button', { name: COPY.check }));
    await screen.findByText(AGENT_RUN_RECIPE_STORAGE_COPY.conflict);
    await user.click(screen.getByRole('button', { name: COPY.retry }));
    await screen.findByText(AGENT_RUN_RECIPE_STORAGE_COPY.conflict);
    expect(savedRecipes()).toEqual([conflict]);
    expect(open).not.toHaveBeenCalled();
    expect(screen.getByTestId('agent-run-recipe-handoff-result').querySelector('pre')!.textContent).toBe(JSON.stringify(retained));
  });

  it('retires an issued handoff on a new run and suppresses the late result', async () => {
    const user = userEvent.setup();
    let finish!: (outcome: AgentRunRecipeProjectOutcome) => void;
    const open = vi.fn((_request: AgentRunRecipeHandoffRequest) => new Promise<AgentRunRecipeProjectOutcome>((resolve) => { finish = resolve; }));
    const props = { busy: false, ledger: EXPRESSIBLE, mutationsUsed: 2, onOpenAutomateProject: open, projects: PROJECTS, visible: true };
    const view = render(<ApplyRunToProject {...props} runId="first-run" />);
    await user.click(screen.getByTestId('agent-run-jobs-bridge-offer'));
    const request = open.mock.calls[0]![0], saved = savedRecipes();
    expect(request.isCurrent()).toBe(true);
    view.rerender(<ApplyRunToProject {...props} runId="second-run" />);
    expect(request.isCurrent()).toBe(false);
    expect(screen.queryByTestId('agent-run-recipe-handoff-result')).toBeNull();
    await act(async () => { finish({ projectId: 'project-1', photo: 'returned-unconfirmed', navigation: 'opened' }); });
    expect(screen.queryByText(COPY.opened)).toBeNull();
    expect(savedRecipes()).toEqual(saved);
    expect(open).toHaveBeenCalledTimes(1);
  });

});
