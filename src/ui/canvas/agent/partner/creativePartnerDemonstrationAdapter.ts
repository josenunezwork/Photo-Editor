import { createId } from '@/model/Layer';
import type { Command } from '@/state/history';
import type { CreativeAssignmentControllerV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { CreativeAssignmentSourceV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativePartnerNativeEnvironmentV1 } from '@/lib/automation/agent/creative/creativePartnerNativePorts';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { classifyDemonstrationSpanV1, selectDemonstrationSuffixV1, type DemonstrationRefusedV1 } from '@/lib/automation/agent/creativePartner/demonstration/demonstrationSpanClassifier';
import { reconcileDemonstrationGraphV1 } from '@/lib/automation/agent/creativePartner/demonstration/demonstrationInterpretation';
import { createDemonstrationWorkspaceControllerV1, type DemonstrationHistoryListV1, type DemonstrationWorkspacePortV1 } from '@/ui/automation/agentRun/creative/partner/demonstration/demonstrationWorkspaceController';
import type { CreativePartnerCandidateAdapterV1 } from '@/ui/canvas/agent/creativePartnerCandidateAdapter';
import { assignmentFailureV1, demonstrationFailureV1 } from '@/automationRuntime/creativePartner/demonstrationOutcome';

type Native = Pick<CreativePartnerCandidateAdapterV1, 'prepareManualDemonstration' | 'acceptManualDemonstration' | 'recoveryRequired'>;
type PreparedResult = Awaited<ReturnType<Native['prepareManualDemonstration']>>;
type Prepared = Extract<PreparedResult, { code: 'prepared' }>;
export interface CreativePartnerDemonstrationDependenciesV1 {
  /** Retain the original native owner after source invalidation; never re-admit edited pixels. */
  readonly native: () => Native | null;
  readonly readEnvironment: () => CreativePartnerNativeEnvironmentV1 | null;
  readonly subscribeInvalidation: (listener: () => void) => () => void;
  readonly assignment: CreativeAssignmentControllerV1;
  /** Native reconciliation already proved this exact environment; update host anchor only. */
  readonly reconciled: (environment: CreativePartnerNativeEnvironmentV1) => boolean;
}
const demonstrationRefusal = (reason: DemonstrationRefusedV1['reason']) => Object.freeze({ code: 'refused' as const, failure: demonstrationFailureV1(reason) });
const assignmentRefusal = (reason: Parameters<typeof assignmentFailureV1>[0]) => Object.freeze({ code: 'refused' as const, failure: assignmentFailureV1(reason) });
const budget = { maxDepth: 20, maxNodes: 100_000, maxStringCodeUnits: 1_048_576, maxUtf8Bytes: 2_097_152 };
  const same = (a: unknown, b: unknown) => canonicalStableJson(a, budget) === canonicalStableJson(b, budget);
  const sameSource = (a: CreativeAssignmentSourceV1 | null, b: CreativeAssignmentSourceV1) => !!a && same(a, b);
  const ticketCurrent = (prepared: Prepared): boolean | null => { try { return prepared.isCurrent(); } catch { return null; } };

/** Private History/native adapter. UI receives only pixel-free rows and a controlled review. */
export function createCreativePartnerDemonstrationAdapterV1(ports: CreativePartnerDemonstrationDependenciesV1) {
  let listed: { list: DemonstrationHistoryListV1; environment: CreativePartnerNativeEnvironmentV1; model: string; commands: readonly Command[] } | null = null;
  let selected: { native: Native; prepared: Prepared; count: number; selectionId: string; commandIds: readonly string[]; consumed: boolean } | null = null;
  let recoveryRequired = false;
  const recovery = (native: Native | null) => {
    if (native) { try { recoveryRequired ||= 'recoveryRequired' in native && native.recoveryRequired(); } catch { recoveryRequired = true; } }
    return recoveryRequired;
  };
  const commandIds = new WeakMap<Command, string>();
  const idFor = (command: Command) => { let id = commandIds.get(command); if (!id) { id = createId('demonstration-history'); commandIds.set(command, id); } return id; };
  const read = () => { try { return ports.readEnvironment(); } catch { return null; } };
  const listCurrent = () => {
    const live = read(), held = listed;
    return !!live && !!held && live.document === held.environment.document && live.history === held.environment.history
      && live.renderer === held.environment.renderer && live.bridge === held.environment.bridge
      && live.documentEpoch === held.environment.documentEpoch && live.contextGeneration === held.environment.contextGeneration
      && JSON.stringify(live.document) === held.model && live.history.undoStack.length === held.commands.length
      && live.history.undoStack.every((command, index) => command === held.commands[index]) && live.history.redoStack.length === 0;
  };
  const port: DemonstrationWorkspacePortV1 = {
    listHistory() {
      selected = null; listed = null;
      const native = ports.native();
      if (recovery(native)) return assignmentFailureV1('recovery-required');
      const environment = read();
      if (!environment || !native) return null;
      const commands = environment.history.undoStack.slice();
      const rows = commands.slice(-8).reverse().map((command, index) => Object.freeze({ commandId: idFor(command), label: command.label, count: index + 1 }));
      const list = Object.freeze({ listId: createId('demonstration-list'), rows: Object.freeze(rows) });
      listed = { list, environment, model: JSON.stringify(environment.document), commands };
      return list;
    },
    subscribeInvalidation(listener) {
      return ports.subscribeInvalidation(() => { selected = null; listed = null; listener(); });
    },
    async selectHistory(listId, count, signal) {
      selected = null;
      const native = ports.native(), held = listed;
      if (signal.aborted || !native || !held || held.list.listId !== listId || !listCurrent()) return demonstrationRefusal('stale-source');
      if (recovery(native)) return assignmentRefusal('recovery-required');
      if (!held.list.rows.some(row => row.count === count)) return demonstrationRefusal('invalid-selection');
      let prepared: PreparedResult;
      try { prepared = await native.prepareManualDemonstration(count, signal); }
      catch {
        if (signal.aborted || ports.native() !== native || listed !== held || !listCurrent()) return demonstrationRefusal('stale-source');
        return recovery(native) ? assignmentRefusal('recovery-required') : assignmentRefusal('proof-unavailable');
      }
      if (signal.aborted || ports.native() !== native || listed !== held || !listCurrent()) return demonstrationRefusal('stale-source');
      if (recovery(native)) return assignmentRefusal('recovery-required');
      if (prepared.code !== 'prepared') return assignmentRefusal(prepared.reason);
      const currentPrepared = ticketCurrent(prepared);
      if (currentPrepared === null) {
        if (signal.aborted || ports.native() !== native || listed !== held || !listCurrent()) return demonstrationRefusal('stale-source');
        return recovery(native) ? assignmentRefusal('recovery-required') : assignmentRefusal('proof-unavailable');
      }
      if (!currentPrepared || prepared.snapshot.document !== held.environment.document || prepared.snapshot.history !== held.environment.history) return demonstrationRefusal('stale-source');
      selected = { native, prepared, count, selectionId: createId('demonstration-selection'), commandIds: held.commands.slice(-count).map(idFor), consumed: false };
      return { code: 'selected' };
    },
    snapshot() { return selected && ports.native() === selected.native && listCurrent() && ticketCurrent(selected.prepared) === true ? selected.prepared.snapshot : null; },
    async prepare(interpretation, signal) {
      const held = selected;
      if (!held || held.consumed || signal.aborted || ports.native() !== held.native || !listCurrent()) return demonstrationRefusal('stale-source');
      if (recovery(held.native)) return assignmentRefusal('recovery-required');
      const currentPrepared = ticketCurrent(held.prepared);
      if (currentPrepared === null) {
        if (signal.aborted || ports.native() !== held.native || !listCurrent()) return demonstrationRefusal('stale-source');
        return recovery(held.native) ? assignmentRefusal('recovery-required') : assignmentRefusal('proof-unavailable');
      }
      if (!currentPrepared) return demonstrationRefusal('stale-source');
      const selection = selectDemonstrationSuffixV1(held.prepared.snapshot, held.count);
      const classified = 'code' in selection ? selection : classifyDemonstrationSpanV1(selection, held.prepared.snapshot);
      const expectedGraph = reconcileDemonstrationGraphV1(held.prepared.snapshot.graph, interpretation);
      if (classified.code !== 'classified' || !same(classified, interpretation.example) || !expectedGraph) return demonstrationRefusal('invalid-selection');
      const previous = ports.assignment.client.getView();
      if (!sameSource(previous.source, held.prepared.previousSource) || previous.sourceStatus !== 'changed'
        || !previous.currentDraft || !same(previous.currentDraft.graph, held.prepared.snapshot.graph)) return demonstrationRefusal('stale-source');
      const canonicalBaseBranchId = previous.currentDraft.branchId;
      held.consumed = true;
      const acceptance = new AbortController();
      const abortAcceptance = () => acceptance.abort();
      signal.addEventListener('abort', abortAcceptance, { once: true });
      const unsubscribeAcceptance = ports.assignment.client.subscribe(() => {
        if (ports.assignment.client.getView().viewRevision !== previous.viewRevision) acceptance.abort();
      });
      const stoppedAcceptanceOutcome = (): Awaited<ReturnType<DemonstrationWorkspacePortV1['prepare']>> => {
        const view = ports.assignment.client.getView();
        if (!previous.inputContext || view.inputContext !== previous.inputContext || view.source !== previous.source
          || view.currentDraft !== previous.currentDraft || view.sourceStatus !== previous.sourceStatus
          || view.refusal !== 'cancelled' || (view.execution !== 'stopped' && view.execution !== 'stopping')) return demonstrationRefusal('stale-source');
        if (recovery(held.native)) return assignmentRefusal('recovery-required');
        return ticketCurrent(held.prepared) === true ? { code: 'stopped' } : demonstrationRefusal('stale-source');
      };
      let result: Awaited<ReturnType<Native['acceptManualDemonstration']>>;
      try { result = await held.native.acceptManualDemonstration(held.prepared, acceptance.signal); }
      catch {
        const live = read();
        if (signal.aborted || selected !== held || !live || !listCurrent() || ports.native() !== held.native) return demonstrationRefusal('stale-source');
        if (acceptance.signal.aborted) return stoppedAcceptanceOutcome();
        return recovery(held.native) ? assignmentRefusal('recovery-required') : assignmentRefusal('proof-unavailable');
      }
      finally { unsubscribeAcceptance(); signal.removeEventListener('abort', abortAcceptance); }
      const live = read();
      if (signal.aborted || selected !== held || !live || !listCurrent() || ports.native() !== held.native) return demonstrationRefusal('stale-source');
      if (acceptance.signal.aborted) return stoppedAcceptanceOutcome();
      if (recovery(held.native)) return assignmentRefusal('recovery-required');
      if (result.code !== 'reconciled') return assignmentRefusal(result.reason);
      let reconciled = false;
      try { reconciled = ports.reconciled(live); }
      catch { return assignmentRefusal('proof-unavailable'); }
      if (!sameSource(result.source, held.prepared.snapshot.source) || !same(result.graph, expectedGraph) || !reconciled) return demonstrationRefusal('stale-source');
      const reviewId = createId('demonstration-review');
      ports.assignment.host.notify({ type: 'demonstration-ready', demonstration: { reviewId, selectionId: held.selectionId,
        previousSource: held.prepared.previousSource, currentSource: result.source, graph: result.graph,
        baseBranchId: canonicalBaseBranchId, commandIds: held.commandIds } });
      const ready = ports.assignment.client.getView();
      if (ready.decision?.decisionId !== reviewId || !ready.inputContext || !ready.actions['accept-demonstration'].enabled) return demonstrationRefusal('stale-source');
      const accepted = ports.assignment.client.dispatch({ type: 'accept-demonstration', reviewId, context: ready.inputContext });
      if (accepted.code === 'refused') return assignmentRefusal(accepted.reason);
      const acceptedContext = ports.assignment.client.getView().inputContext;
      if (!acceptedContext) return demonstrationRefusal('stale-source');
      return new Promise(resolve => {
        let finished = false;
        let unsubscribe = () => {};
        const finish = (outcome: Awaited<ReturnType<DemonstrationWorkspacePortV1['prepare']>>) => {
          if (finished) return; finished = true; unsubscribe(); signal.removeEventListener('abort', abort); resolve(outcome);
        };
        const current = () => {
          const view = ports.assignment.client.getView();
          return view.inputContext?.intentRevision === acceptedContext.intentRevision
            && view.inputContext.workEpoch === acceptedContext.workEpoch && sameSource(view.source, result.source);
        };
        const abort = () => {
          if (current()) ports.assignment.client.dispatch({ type: 'stop' });
          finish(demonstrationRefusal('stale-source'));
        };
        const check = () => {
          const view = ports.assignment.client.getView();
          if (!current() || view.sourceStatus !== 'current' || !listCurrent() || selected !== held) { finish(demonstrationRefusal('stale-source')); return; }
          if (recovery(held.native)) { finish(assignmentRefusal('recovery-required')); return; }
          if (view.execution === 'stopped') { finish({ code: 'stopped' }); return; }
          if (view.refusal) { finish(assignmentRefusal(view.refusal)); return; }
          if (view.execution === 'paused') return;
          if (view.decision?.kind === 'no-change' && same(view.currentDraft?.graph, result.graph)) finish({ code: 'already-satisfied' });
          else if (view.execution === 'idle' && same(view.currentDraft?.graph, result.graph)) finish({ code: 'proposed' });
        };
        unsubscribe = ports.assignment.client.subscribe(check);
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) abort(); else check();
      });
    },
  };
  const controller = createDemonstrationWorkspaceControllerV1(port);
  return Object.freeze({ ...controller,
    close() { controller.close(); selected = null; listed = null; },
    stop() { controller.stop(); selected = null; },
    dispose() { controller.dispose(); selected = null; listed = null; },
  });
}
