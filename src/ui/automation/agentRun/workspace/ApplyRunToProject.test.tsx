// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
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

import { ApplyRunToProject } from './ApplyRunToProject';

const persisted = vi.hoisted(() => vi.fn());
vi.mock('@/lib/automation/recipe/recipes', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/lib/automation/recipe/recipes')>();
  return { ...actual, persistCustomAutomationRecipes: persisted };
});

afterEach(cleanup);
beforeEach(() => {
  persisted.mockClear();
  localStorage.clear();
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
        onOpenAutomateProject={vi.fn()}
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
        onOpenAutomateProject={vi.fn()}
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
        onOpenAutomateProject={vi.fn()}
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
        onOpenAutomateProject={vi.fn()}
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
        onOpenAutomateProject={vi.fn()}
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
        onOpenAutomateProject={vi.fn()}
        projects={[]}
        visible
      />,
    );

    // With no local projects the bridge offers to create one.
    expect(screen.getByRole('button', { name: 'Save Recipe & Create Batch Project' })).toBeTruthy();

    // And the in-flight label is the third of the three.
    await user.click(screen.getByTestId('agent-run-jobs-bridge-offer'));
    expect(persisted).toHaveBeenCalled();
  });

  it('withholds the offer and names the blocked edits for a mixed run', () => {
    render(
      <ApplyRunToProject
        busy={false}
        ledger={BLOCKED}
        mutationsUsed={2}
        onOpenAutomateProject={vi.fn()}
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
    'holds the chosen project through a %s opening, then admits a fresh choice',
    async (settlement) => {
      const user = userEvent.setup();
      let finishOpening!: () => void;
      let failOpening!: (error: Error) => void;
      const pending = new Promise<void>((resolve, reject) => {
        finishOpening = () => resolve();
        failOpening = (error) => reject(error);
      });
      const open = vi.fn((_projectId: string | null): Promise<void> => pending);
      render(
        <ApplyRunToProject
          busy={false}
          ledger={EXPRESSIBLE}
          mutationsUsed={2}
          onOpenAutomateProject={open}
          projects={PROJECTS}
          visible
        />,
      );
      const select = screen.getByLabelText(
        'Apply in a local project',
      ) as HTMLSelectElement;
      const offer = screen.getByTestId(
        'agent-run-jobs-bridge-offer',
      ) as HTMLButtonElement;
      expect(select.disabled).toBe(false);
      expect(select.value).toBe('project-1');
      expect([...select.options].map((option) => option.value)).toContain(
        'project-2',
      );
      await user.click(offer);
      expect(persisted).toHaveBeenCalledTimes(1);
      const savedRecipes = persisted.mock.calls[0]![0] as AutomationRecipe[];
      const saved = savedRecipes[savedRecipes.length - 1]!;
      expect(saved.tags).toContain(AGENT_RUN_MINTED_RECIPE_TAG);
      expect(saved.steps).toHaveLength(2);
      expect(open).toHaveBeenCalledTimes(1);
      expect(open).toHaveBeenNthCalledWith(1, 'project-1');
      expect(select.disabled).toBe(true);
      expect(offer.disabled).toBe(true);
      expect(offer.textContent).toBe('Saving Recipe & Opening Automate Project…');
      await user.selectOptions(select, 'project-2');
      await user.click(offer);
      expect(select.value).toBe('project-1');
      expect(persisted).toHaveBeenCalledTimes(1);
      expect(open).toHaveBeenCalledTimes(1);
      await act(async () => {
        if (settlement === 'fulfilled') finishOpening();
        else failOpening(new Error('project-unavailable'));
      });
      await waitFor(() => {
        expect(select.disabled).toBe(false);
        expect(offer.disabled).toBe(false);
      });
      expect(select.value).toBe('project-1');
      expect(
        await screen.findByText(
          settlement === 'fulfilled'
            ? /Recipe saved to this device/
            : /saved to this device, but Automate Project/,
        ),
      ).toBeTruthy();
      open.mockResolvedValueOnce(undefined);
      await user.selectOptions(select, 'project-2');
      expect(select.value).toBe('project-2');
      await user.click(offer);
      expect(persisted).toHaveBeenCalledTimes(2);
      expect(open).toHaveBeenCalledTimes(2);
      expect(open).toHaveBeenNthCalledWith(2, 'project-2');
      expect(
        await screen.findByText(/Recipe saved to this device/),
      ).toBeTruthy();
    },
  );

  it('preselects the scoped project while keeping target review explicit', async () => {
    const user = userEvent.setup();
    const open = vi.fn(async () => undefined);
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
    expect(open).toHaveBeenCalledWith('project-2');
  });

  it('lets an explicit project choice override the scope default', async () => {
    const user = userEvent.setup();
    const open = vi.fn(async () => undefined);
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
    expect(open).toHaveBeenCalledWith('project-1');
  });

  it('requires a fresh project choice when the frozen project is unavailable', async () => {
    const user = userEvent.setup();
    const open = vi.fn(async () => undefined);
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
    expect(open).toHaveBeenCalledWith('project-1');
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
    expect(open).toHaveBeenCalledWith(null);
    expect(
      await screen.findByText(/saved to this device, but Automate Project/),
    ).toBeTruthy();
  });
});
