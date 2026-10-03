import type { CreativeAssignmentControllerV1, CreativeAssignmentStageRequestV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { CreativeAssignmentAttemptV1, CreativeAssignmentDraftV1, ProjectContextManifestV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { parseProjectContextManifestV1, parseProjectContextMaterialV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import { withCurrentProjectContextV1 } from '@/lib/library/creativeContinuityDb';
import type { ContextRecoveryControlsV1, ContextRecoveryViewV1, ProjectContextAdmissionV1, ProjectContextControllerOptions, ProjectContextInstallV1, ProjectContextOperationLeaseV1 } from '@/ui/automation/agentRun/creative/partner/context/projectContextController';

/** The saved-record ticket stays private; canonical context alone never opens a storage boundary. */
export function createCreativePartnerContextHostV1(options: Readonly<{
  assignment: () => CreativeAssignmentControllerV1;
  changed: () => void;
}>) {
  type Selection = Readonly<{ manifest: ProjectContextManifestV1; ticket: NonNullable<Parameters<ProjectContextControllerOptions['installContext']>[1]> }>;
  type Acknowledgement = Readonly<{ identity: object; kind: 'included' | 'fresh'; epoch: number; selection: Selection | null }>;
  type Owner = { identity: object; generation: number; prior: Acknowledgement | null; adopted: Acknowledgement | null };
  let selected: Selection | null = null;
  let acknowledgement: Acknowledgement | null = null;
  let operation: Owner | null = null;
  let operationGeneration = 0;
  let disposed = false;
  let epoch = 0;
  const attempts = new WeakMap<CreativeAssignmentAttemptV1, Readonly<{ selection: Selection | null; epoch: number; draft: CreativeAssignmentDraftV1 }>>();
  const recoveryListeners = new Set<() => void>();
  let recoveryView: ContextRecoveryViewV1 = Object.freeze({ retirement: null, busy: false, failure: null, notice: null });
  const current = (held: Selection | null) => !disposed && selected === held;
  const ackCurrent = (held: Acknowledgement | null): held is Acknowledgement => held !== null && !disposed
    && acknowledgement === held && epoch === held.epoch && selected === held.selection;
  const notifyRecovery = (view: ContextRecoveryViewV1) => {
    if (disposed || recoveryView !== view) return;
    for (const listener of recoveryListeners) {
      if (disposed || recoveryView !== view) break;
      listener();
    }
  };
  const stageRecovery = (patch: Partial<ContextRecoveryViewV1>) => {
    recoveryView = Object.freeze({ ...recoveryView, ...patch });
    return recoveryView;
  };
  const publishRecovery = (patch: Partial<ContextRecoveryViewV1>) => notifyRecovery(stageRecovery(patch));
  const invalidate = () => {
    const held = selected;
    if (disposed || (!held && !acknowledgement)) return;
    const invalidatedEpoch = ++epoch;
    selected = null;
    acknowledgement = null;
    if (!held) return;
    const view = stageRecovery({ retirement: Object.freeze({ projectId: held.manifest.projectId }), failure: null, notice: null });
    const stillInvalidated = () => !disposed && epoch === invalidatedEpoch && selected === null && acknowledgement === null;
    try {
      options.assignment().host.notify({ type: 'context-invalidated', manifestDigest: held.manifest.manifestDigest });
    } finally {
      try { if (stillInvalidated()) options.changed(); }
      finally { if (stillInvalidated()) notifyRecovery(view); }
    }
  };
  const installBound = (owner: Owner | null, ...args: Parameters<ProjectContextInstallV1>): ReturnType<ProjectContextInstallV1> => {
    const owned = () => !disposed && (owner ? operation === owner : operation === null);
    if (args[0] === null && disposed) return { code: 'refused', reason: 'cancelled' };
    if (!owned()) return false;
    const assignment = options.assignment(), before = assignment.client.getView();
    const capturedEpoch = epoch, held = selected, capturedAck = acknowledgement;
    const unchanged = () => owned() && epoch === capturedEpoch && selected === held && acknowledgement === capturedAck;
    const adopt = (kind: Acknowledgement['kind']) => {
      const next = Object.freeze({ identity: owner?.identity ?? {}, kind, epoch, selection: selected });
      acknowledgement = next;
      if (owner) owner.adopted = next;
      return next;
    };
    if (args[0] === null) {
      const [, ticket, records, brief, materialValue] = args;
      if (before.publication === 'committing') return { code: 'refused', reason: 'busy' };
      if (before.publication === 'uncertain') return { code: 'refused', reason: 'publication-uncertain' };
      if (args.length !== 5 || ticket !== null || !Array.isArray(records) || records.length !== 0 || brief !== null || materialValue !== null) return { code: 'refused', reason: 'invalid-input' };
      if (!assignment.host.installContext) return { code: 'refused', reason: 'acknowledgement-unavailable' };
      const result = assignment.host.installContext({ type: 'context-installed', manifest: null, material: null });
      if (disposed) return { code: 'refused', reason: 'cancelled' };
      if (!unchanged()) return { code: 'refused', reason: 'stale-context' };
      if (result.code === 'refused') return result;
      epoch++;
      selected = null;
      const adopted = adopt('fresh');
      options.changed();
      if (disposed) return { code: 'refused', reason: 'cancelled' };
      if (!owned() || !ackCurrent(adopted)) return { code: 'refused', reason: 'stale-context' };
      return true;
    }
    if (disposed || before.publication === 'committing' || before.publication === 'uncertain') return false;
    const [manifestValue, ticket,,, materialValue] = args;
    const manifest = parseProjectContextManifestV1(manifestValue), material = manifest && parseProjectContextMaterialV1(materialValue, manifest);
    if (!manifest || !material) return false;
    if (selected?.manifest.manifestDigest === manifest.manifestDigest) {
      const adopted = adopt('included');
      return owned() && ackCurrent(adopted);
    }
    // Only an explicit acknowledgment establishes installation. A coordinator without the
    // acknowledging channel cannot state one, and a generic view change never proves it.
    if (!assignment.host.installContext) return false;
    const result = assignment.host.installContext({ type: 'context-installed', manifest, material });
    if (!unchanged() || result.code === 'refused') return false;
    // Unchanged retains the original selection, epoch and private saved-record ticket.
    if (result.code !== 'unchanged') { epoch++; selected = Object.freeze({ manifest, ticket }); }
    const adopted = adopt('included');
    if (result.code !== 'unchanged') options.changed();
    return owned() && ackCurrent(adopted);
  };
  const beginOperation = (origin: 'local' | 'upper'): ProjectContextOperationLeaseV1 | null => {
    if (disposed || operation) return null;
    const owner: Owner = { identity: {}, generation: ++operationGeneration, prior: acknowledgement, adopted: null };
    operation = owner;
    const isCurrent = () => !disposed && operation === owner;
    let released = false;
    const release: ProjectContextOperationLeaseV1['release'] = completion => {
      if (released || operation !== owner) return false;
      released = true;
      const adopted = owner.adopted;
      const accepted = completion !== null && adopted !== null && adopted.identity === owner.identity && adopted.kind === completion && ackCurrent(adopted);
      operation = null;
      const releasedGeneration = owner.generation;
      publishRecovery(accepted
        ? { busy: false, retirement: null, failure: null, notice: origin === 'upper' && completion === 'fresh' ? 'fresh' : null }
        : { busy: false });
      return accepted && !disposed && operationGeneration === releasedGeneration && operation === null && ackCurrent(adopted);
    };
    const port = Object.freeze({
      installContext: ((...args) => {
        if (!isCurrent()) return false;
        return installBound(owner, ...args);
      }) as ProjectContextInstallV1,
      invalidateContext: () => {
        const held = owner.adopted ?? owner.prior;
        if (!ackCurrent(held)) return;
        if (owner.adopted ? held.identity === owner.identity : isCurrent()) invalidate();
      },
    });
    const lease: ProjectContextOperationLeaseV1 = Object.freeze({ port, isCurrent, release });
    try {
      publishRecovery({ busy: true });
      if (!isCurrent()) { release(null); return null; }
      return lease;
    } catch (error) { release(null); throw error; }
  };
  const admission: ProjectContextAdmissionV1 = Object.freeze({ begin: () => beginOperation('local') });
  const recovery: ContextRecoveryControlsV1 = Object.freeze({
    getView: () => recoveryView,
    subscribe(listener: () => void) { if (disposed) return () => undefined; recoveryListeners.add(listener); return () => { recoveryListeners.delete(listener); }; },
    async startFresh(expected: Parameters<ContextRecoveryControlsV1['startFresh']>[0]) {
      if (disposed || recoveryView.retirement !== expected || operation) return false;
      let lease: ProjectContextOperationLeaseV1 | null = null;
      let completion: 'fresh' | null = null;
      let accepted = false;
      try {
        lease = beginOperation('upper');
        if (!lease || !lease.isCurrent() || recoveryView.retirement !== expected) return false;
        const result = lease.port.installContext(null, null, [], null, null);
        if (!lease.isCurrent() || recoveryView.retirement !== expected) return false;
        if (result === true) completion = 'fresh';
        else publishRecovery({ failure: result, notice: null });
      } finally { if (lease) accepted = lease.release(completion); }
      return accepted;
    },
  });
  const install: ProjectContextInstallV1 = (...args) => installBound(null, ...args);
  return Object.freeze({
    install, invalidate, admission, recovery,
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
    dispose() {
      if (disposed) return;
      const held = selected;
      disposed = true;
      epoch++;
      operationGeneration++;
      operation = null;
      acknowledgement = null;
      selected = null;
      recoveryView = Object.freeze({ ...recoveryView, busy: false });
      recoveryListeners.clear();
      if (held) {
        try { options.assignment().host.notify({ type: 'context-invalidated', manifestDigest: held.manifest.manifestDigest }); }
        finally { options.changed(); }
      }
    },
  });
}
