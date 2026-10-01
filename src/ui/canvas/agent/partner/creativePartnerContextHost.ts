import type { CreativeAssignmentControllerV1, CreativeAssignmentStageRequestV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { CreativeAssignmentAttemptV1, CreativeAssignmentDraftV1, ProjectContextManifestV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { parseProjectContextManifestV1, parseProjectContextMaterialV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import { withCurrentProjectContextV1 } from '@/lib/library/creativeContinuityDb';
import type { ProjectContextControllerOptions } from '@/ui/automation/agentRun/creative/partner/context/projectContextController';

/** The saved-record ticket stays private; canonical context alone never opens a storage boundary. */
export function createCreativePartnerContextHostV1(options: Readonly<{
  assignment: () => CreativeAssignmentControllerV1;
  changed: () => void;
}>) {
  type Selection = Readonly<{ manifest: ProjectContextManifestV1; ticket: NonNullable<Parameters<ProjectContextControllerOptions['installContext']>[1]> }>;
  let selected: Selection | null = null;
  let disposed = false;
  let epoch = 0;
  const attempts = new WeakMap<CreativeAssignmentAttemptV1, Readonly<{ selection: Selection | null; epoch: number; draft: CreativeAssignmentDraftV1 }>>();
  const current = (held: Selection | null) => !disposed && selected === held;
  const install: ProjectContextControllerOptions['installContext'] = (...args) => {
    if (args[0] === null && disposed) return { code: 'refused', reason: 'cancelled' };
    const assignment = options.assignment(), before = assignment.client.getView();
    if (args[0] === null) {
      const [, ticket, records, brief, materialValue] = args;
      if (before.publication === 'committing') return { code: 'refused', reason: 'busy' };
      if (before.publication === 'uncertain') return { code: 'refused', reason: 'publication-uncertain' };
      if (args.length !== 5 || ticket !== null || !Array.isArray(records) || records.length !== 0 || brief !== null || materialValue !== null) return { code: 'refused', reason: 'invalid-input' };
      if (!assignment.host.installContext) return { code: 'refused', reason: 'acknowledgement-unavailable' };
      const capturedEpoch = epoch;
      const held = selected;
      const result = assignment.host.installContext({ type: 'context-installed', manifest: null, material: null });
      if (disposed) return { code: 'refused', reason: 'cancelled' };
      if (epoch !== capturedEpoch || selected !== held) return { code: 'refused', reason: 'stale-context' };
      if (result.code === 'refused') return result;
      const clearedEpoch = ++epoch;
      selected = null;
      options.changed();
      if (disposed) return { code: 'refused', reason: 'cancelled' };
      if (epoch !== clearedEpoch || selected !== null) return { code: 'refused', reason: 'stale-context' };
      return true;
    }
    if (disposed || before.publication === 'committing' || before.publication === 'uncertain') return false;
    const [manifestValue, ticket,,, materialValue] = args;
    const manifest = parseProjectContextManifestV1(manifestValue), material = manifest && parseProjectContextMaterialV1(materialValue, manifest);
    if (!manifest || !material) return false;
    if (selected?.manifest.manifestDigest === manifest.manifestDigest) return true;
    // Only an explicit acknowledgment establishes installation. A coordinator without the
    // acknowledging channel cannot state one, and a generic view change never proves it.
    if (!assignment.host.installContext) return false;
    const capturedEpoch = epoch;
    const result = assignment.host.installContext({ type: 'context-installed', manifest, material });
    if (disposed || epoch !== capturedEpoch || result.code === 'refused') return false;
    // `unchanged` means the canonical selection was byte-equal and no view was produced, so
    // this host keeps the private ticket it already holds rather than adopting a new one.
    if (result.code === 'unchanged') return true;
    epoch++; selected = Object.freeze({ manifest, ticket }); options.changed(); return true;
  };
  const invalidate = () => {
    if (!selected) return;
    const digest = selected.manifest.manifestDigest;
    epoch++; selected = null;
    options.assignment().host.notify({ type: 'context-invalidated', manifestDigest: digest }); options.changed();
  };
  return Object.freeze({
    install, invalidate,
    contextIsCurrent(manifest: ProjectContextManifestV1 | null) {
      return !disposed && (manifest === null ? selected === null : selected?.manifest.manifestDigest === manifest.manifestDigest);
    },
    register(request: CreativeAssignmentStageRequestV1 & { draft: CreativeAssignmentDraftV1 }): boolean {
      if (disposed || (request.brief.context?.manifestDigest ?? null) !== (selected?.manifest.manifestDigest ?? null)) return false;
      attempts.set(request.attempt, Object.freeze({ selection: selected, epoch, draft: request.draft })); return true;
    },
    capturePublicationContext(attempt: CreativeAssignmentAttemptV1, draft: CreativeAssignmentDraftV1) {
      const held = attempts.get(attempt);
      if (!held || held.draft.branchId !== draft.branchId || held.draft.graphDigest !== draft.graphDigest || held.epoch !== epoch || !current(held.selection)) return null;
      const selection = held.selection;
      const isCurrent = () => held.epoch === epoch && current(selection);
      return Object.freeze({ manifestDigest: selection?.manifest.manifestDigest ?? null,
        isCurrent,
        withPublication(action: () => unknown) {
          if (!isCurrent()) return undefined;
          if (!selection) return action();
          return withCurrentProjectContextV1(selection.ticket, selection.manifest.manifestDigest, () => isCurrent() ? action() : undefined);
        },
      });
    },
    async contextDispatch(digest: string, action: () => boolean): Promise<boolean> {
      const held = selected;
      if (!held || !current(held) || held.manifest.manifestDigest !== digest) return false;
      const result = await withCurrentProjectContextV1(held.ticket, digest, () => current(held) && action());
      return result.status === 'action-ran' && result.value === true;
    },
    dispose() { invalidate(); disposed = true; },
  });
}
