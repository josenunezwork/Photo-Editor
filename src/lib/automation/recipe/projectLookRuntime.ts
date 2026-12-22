import type { ProjectLookExecutableRecipeV1, ProjectLookVersionPreparationV1 } from '@/lib/automation/recipe/libraryVersionOutput';
import {
  type AutomationRunGuard,
  type AutomationRuntime,
  type AutomationStepRunResult,
  type LibraryVersionOutputCapabilityV1,
  type ProjectLookExecutionResultV1,
  runAutomationRecipeWhileExclusive,
} from '@/lib/automation/recipe/runtime';
import type { AutomationTransientDocumentLease } from '@/lib/automation/agent/canvasPort';

/**
 * Runs one target's closed look and installs its edited head.
 *
 * Every guard here is ordered around one claim: a head is replaced only after
 * this exact document actually changed, under the exact reservation minted for
 * it, inside the exact lease it was edited in.
 */
export async function runProjectLookExecutableRecipeV1(
  executable: ProjectLookExecutableRecipeV1,
  runtime: AutomationRuntime,
  lease: AutomationTransientDocumentLease,
  preparation: ProjectLookVersionPreparationV1,
  capability: LibraryVersionOutputCapabilityV1,
  guard?: AutomationRunGuard,
  stepObserver?: (step: AutomationStepRunResult) => Promise<void> | void
): Promise<ProjectLookExecutionResultV1> {
  // 1. The sink, the reservation and the lease must all name one document.
  //    Three separate stores agreeing is the only thing that makes the commit
  //    below attributable to this run. (The recipe's own digest is proved by
  //    the caller, before the transient document opens, so the closed compiler
  //    stays out of this precached module's graph.)
  if (capability.target.projectId !== preparation.projectId
    || capability.target.documentRefId !== preparation.documentRefId
    || preparation.state !== 'prepared') {
    throw new Error('This rollout target does not match its prepared Library version.');
  }
  guard?.assertActive();
  lease.mutationAuthority.assertActive();

  // 3. The mutations, through the ordinary loop, with the ordinary
  //    fail-closed-on-witnessed-no-op rule.
  const run = await runAutomationRecipeWhileExclusive(
    executable.recipe,
    runtime,
    {},
    guard,
    undefined,
    stepObserver,
    lease.mutationAuthority
  );

  // 4. The sink's own checkpoint, in the same position the export arm's is:
  //    before the external side effect, so a Stop observed while the recipe
  //    was running cannot be overtaken by a durable write.
  await guard?.checkpoint?.();
  guard?.assertActive();
  lease.mutationAuthority.assertActive();

  // 5. A head replacement must correspond to a real change. Without this, a
  //    recipe whose every step no-opped would still install a "new" head and
  //    spend the person's version slot on nothing.
  const changed = run.steps.some((step) => step.outcome?.sideEffect === 'document'
    && step.outcome.status === 'applied'
    && step.outcome.documentRevisionBefore !== step.outcome.documentRevisionAfter);
  if (!changed) {
    throw new Error('This rollout target produced no changed document revision, so no Library version was installed.');
  }

  const witness = runtime.editor.getDocumentWitness?.();
  if (!witness || witness.documentId !== lease.documentId) {
    throw new Error('This rollout lost its leased document before the Library version was installed.');
  }

  const libraryVersion = await capability.commitPreparedHead({ document: witness, lease, preparation });

  // 6. The Library write may already be durable, so renew the fence the way
  //    the export arm does after a committed download: a cancellation observed
  //    now must not be reported as "nothing happened".
  await guard?.checkpoint?.({ afterExternalSideEffect: true });

  if (libraryVersion.state !== 'committed'
    || libraryVersion.versionId !== preparation.versionId
    || libraryVersion.priorTileId !== preparation.priorTileId
    || libraryVersion.documentRefId !== preparation.documentRefId
    || libraryVersion.projectId !== preparation.projectId) {
    throw new Error('The Library commit receipt does not match this target’s prepared version.');
  }
  return { run, libraryVersion };
}
