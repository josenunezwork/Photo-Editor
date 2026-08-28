import { useMemo, useState } from 'react';

import {
  parseAgentBriefScopeV1,
  type AgentBriefScopeV1,
} from '@/lib/agentBriefScopeDraft';
import type { AgentAcceptedMutationLedgerV1 } from '@/lib/automation/agent/agentRunProcedureRecorder';
import {
  AGENT_RUN_RECIPE_MINT_REFUSAL_COPY,
  agentRunRecipeMintBlockerSummaryV1,
  mintAgentRunRecipeV1,
} from '@/lib/automation/agent/agentRunRecipeMint';
import {
  BUILT_IN_AUTOMATION_RECIPES,
  automationRecipeWithUniqueId,
  loadCustomAutomationRecipes,
  persistCustomAutomationRecipes,
} from '@/lib/automation/recipe/recipes';

/**
 * ADR 0028 — the settled-run → Jobs bridge offer ("Apply this result to more
 * images"). Terminal-row control that mints one settled run's committed edits
 * into a reusable automation recipe draft, saves it into the device-local
 * custom recipe library (the same library the Automate Project workspace's
 * "Choose a recipe" list reads live), and asks the workspace to open the
 * existing project-batch flow.
 *
 * Saving and opening is the end of this control's authority: nothing is
 * queued, and the Automate Project workspace still requires its own project
 * review, target selection, test photo, and explicit queue gesture. When any
 * committed edit cannot be expressed as a recipe step, the offer is withheld
 * and the mint's closed refusal copy names each blocked edit instead.
 */
export function ApplyRunToProject({
  busy,
  ledger,
  mutationsUsed,
  onOpenAutomateProject,
  projects,
  scope = null,
  visible,
}: {
  readonly busy: boolean;
  readonly ledger: AgentAcceptedMutationLedgerV1;
  /** The run's consumed mutation-authority count (the workspace counter). */
  readonly mutationsUsed: number;
  /**
   * Adds the reviewed current document to the chosen (or a new) project and
   * opens the existing Automate Project workspace. Never queues anything.
   */
  readonly onOpenAutomateProject: (
    projectId: string | null,
  ) => Promise<void> | void;
  readonly projects: readonly { readonly id: string; readonly name: string }[];
  /** AX16 — optional until the deferred Project Library entry point is wired. */
  readonly scope?: AgentBriefScopeV1 | null;
  readonly visible: boolean;
}) {
  const [projectChoice, setProjectChoice] = useState('');
  const [applying, setApplying] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const mint = useMemo(
    () => mintAgentRunRecipeV1(ledger, { mutationsUsed }),
    [ledger, mutationsUsed],
  );
  const frozenScope = useMemo(
    () => parseAgentBriefScopeV1(scope),
    [scope],
  );
  const scopedProjectIsCurrent = Boolean(
    frozenScope &&
      projects.some((project) => project.id === frozenScope.projectId),
  );
  const projectChoiceIsCurrent = projects.some(
    (project) => project.id === projectChoice,
  );
  const selectedProjectId =
    (projectChoiceIsCurrent ? projectChoice : null) ??
    (frozenScope
      ? scopedProjectIsCurrent
        ? frozenScope.projectId
        : null
      : (projects[0]?.id ?? null));
  const showFrozenScope = Boolean(
    frozenScope &&
      (!projectChoiceIsCurrent ||
        selectedProjectId === frozenScope.projectId),
  );
  if (!visible) return null;
  // A run without committed edits has nothing to bridge; stay silent rather
  // than explaining an offer that could never have existed.
  if (mint.status === 'refused' && mint.reason === 'no-committed-mutations')
    return null;

  const apply = async () => {
    if (
      mint.status !== 'minted' ||
      busy ||
      applying ||
      (projects.length > 0 && !selectedProjectId)
    )
      return;
    setApplying(true);
    setFeedback(null);
    let saved = false;
    try {
      const existing = loadCustomAutomationRecipes();
      const unique = automationRecipeWithUniqueId(mint.recipe, [
        ...BUILT_IN_AUTOMATION_RECIPES,
        ...existing,
      ]);
      persistCustomAutomationRecipes([...existing, unique]);
      saved = true;
      await onOpenAutomateProject(selectedProjectId);
      setFeedback(
        'Recipe saved to this device and Automate Project opened. Nothing is queued until you review targets, test one photo, and queue it there.',
      );
    } catch {
      setFeedback(
        saved
          ? "The recipe was saved to this device, but Automate Project could not be opened. Open a project's automation from the Hub to continue."
          : 'The recipe could not be saved. Nothing was changed or queued.',
      );
    } finally {
      setApplying(false);
    }
  };

  return (
    <section
      aria-label="Apply this result to more images"
      className="mt-2 rounded border border-border bg-panel p-3"
      data-testid="agent-run-jobs-bridge"
    >
      <h3 className="text-[13px] font-medium text-primary">
        Apply This Result to More Images
      </h3>
      {mint.status === 'minted' ? (
        <>
          <p className="mt-2 text-[12px] text-secondary">
            This run’s {mint.stepCount} committed{' '}
            {mint.stepCount === 1 ? 'edit' : 'edits'} can be saved as one
            reusable batch recipe, in run order. The current image joins the
            chosen project so the batch is tested against the result you just
            reviewed.
          </p>
          <p className="mt-2 text-[11px] leading-5 text-muted">
            Saving and opening ends here: nothing is queued. The Automate
            Project workspace still requires its own project review, target
            selection, test photo, and queue action.
          </p>
          {frozenScope && showFrozenScope ? (
            <p
              className="mt-2 rounded border border-accent bg-accent-surface p-2 text-[11px] leading-5 text-primary"
              data-testid="agent-run-jobs-bridge-scope"
            >
              {scopedProjectIsCurrent ? (
                <>
                  This brief names {frozenScope.documentRefIds.length}{' '}
                  {frozenScope.documentRefIds.length === 1
                    ? 'image'
                    : 'images'}{' '}
                  in “{frozenScope.projectName}”. This card only preselects the
                  project; it does not queue the recipe or limit the batch to
                  those images. Review targets in Automate Project before
                  queueing anything.
                </>
              ) : (
                <>
                  The scoped project “{frozenScope.projectName}” is no longer
                  available. Choose a project and review its targets again.
                  Nothing is narrowed or queued.
                </>
              )}
            </p>
          ) : null}
          {projects.length > 0 ? (
            <>
              <label
                className="mt-2 block text-[11px] text-secondary"
                htmlFor="agent-run-jobs-bridge-project"
              >
                Apply in a local project
              </label>
              <select
                className="focus-ring mt-1 min-h-11 w-full rounded border border-border bg-panel px-2 text-[12px] text-primary"
                id="agent-run-jobs-bridge-project"
                onChange={(event) => setProjectChoice(event.currentTarget.value)}
                value={selectedProjectId ?? ''}
              >
                {!selectedProjectId ? (
                  <option disabled value="">
                    Choose a project
                  </option>
                ) : null}
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </select>
            </>
          ) : null}
          <button
            className="focus-ring mt-2 min-h-11 w-full rounded border border-border bg-input px-2 text-[12px] text-primary hover:bg-hover disabled:opacity-45"
            data-testid="agent-run-jobs-bridge-offer"
            disabled={
              busy ||
              applying ||
              (projects.length > 0 && !selectedProjectId)
            }
            onClick={() => void apply()}
            type="button"
          >
            {applying
              ? 'Saving Recipe & Opening Automate Project…'
              : projects.length > 0
                ? 'Save Recipe & Open Automate Project'
                : 'Save Recipe & Create Batch Project'}
          </button>
        </>
      ) : (
        <>
          <p className="mt-2 text-[12px] text-secondary">
            {AGENT_RUN_RECIPE_MINT_REFUSAL_COPY[mint.reason]}
          </p>
          {mint.blockers.length > 0 ? (
            <ul
              aria-label="Edits that blocked the batch recipe"
              className="mt-2 space-y-1"
              data-testid="agent-run-jobs-bridge-blockers"
            >
              {mint.blockers.map((blocker) => (
                <li
                  className="rounded border border-border bg-panel px-2 py-1 text-[10px] leading-4 text-muted"
                  key={blocker.step}
                >
                  {agentRunRecipeMintBlockerSummaryV1(blocker)}
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
      {feedback ? (
        <p className="mt-2 text-[11px] text-muted" role="status">
          {feedback}
        </p>
      ) : null}
    </section>
  );
}
