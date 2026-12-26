import type {
  GeneralImageAsset, GeneralImageCandidate, GeneralImageDelivery, GeneralImageDeliveryGateResult,
  GeneralImagePixels, GeneralImageTaskInput, GeneralImageTaskView,
} from '@/lib/automation/generalImage/types';
import {
  GENERAL_IMAGE_DELIVERY_NO_GATE, GENERAL_IMAGE_NO_GATE_PASSING_CANDIDATE_COPY, generalImageBestGatePassingPick,
  generalImageDeliveryGateError, generalImageDeliveryRank,
} from './generalImageBestEffortDelivery';
import { attachGeneralImageDeliveryGateNotes, checkedGeneralImageDeliveryGateResult, readGeneralImageDeliveryGateNotes, readGeneralImageDeliveryGatePeopleMeta } from './generalImageWorkerDeliveryGate';
import type { GeneralImageTaskControllerOptions } from './generalImageTaskOptions';

type DeadlineDelivery = Readonly<{ taskId: string; candidateId: string }>;
/**
 * What the check of products and people means for a result. The two holds show it and leave Keep to the person alone:
 * its people could not be checked, or it was paid for and the check doubts it or could not run.
 */
export type GeneralImageGateDisposition = 'pass' | 'hold-people-unchecked' | 'hold-paid-doubt' | 'fail';
const PEOPLE_UNCHECKED_NOTE = 'people could not be checked';

function onlyUncheckedPeople(gate: GeneralImageDeliveryGateResult): boolean {
  if (gate.measured.includes('person-identity')) return false;
  const meta = readGeneralImageDeliveryGatePeopleMeta(gate);
  const unchecked = meta?.peopleUnchecked === true || gate.failures.includes(PEOPLE_UNCHECKED_NOTE)
    || (gate.pass && meta?.sourceDetectedPerson === true);
  return unchecked && gate.failures.every(failure => failure === 'person-identity' || failure === PEOPLE_UNCHECKED_NOTE);
}

interface DeliveryPorts {
  readonly view: () => GeneralImageTaskView;
  readonly input: () => GeneralImageTaskInput | null;
  readonly disposed: () => boolean;
  readonly emit: () => void;
  readonly deadlineDelivery: () => DeadlineDelivery | null;
  readonly setDeadlineDelivery: (value: DeadlineDelivery | null) => void;
  readonly targets: ReadonlyMap<string, GeneralImageAsset>;
  readonly masks: ReadonlyMap<string, GeneralImageAsset | null>;
  /** The results a picture was paid for: a doubt never puts one of them away (draft ADR askkeep). */
  readonly paid: ReadonlySet<string>;
}

export function createGeneralImageTaskDelivery(
  deliveryGate: NonNullable<GeneralImageTaskControllerOptions['deliveryPolicy']>['gate'],
  gateVetoesAccept: boolean,
  ports: DeliveryPorts,
) {
  const abort = new AbortController();
  const assetForRole = (input: GeneralImageTaskInput, role: 'source' | 'mask') => input.assets.find(asset => asset.role === role) ?? null;
  const gateResults = new WeakMap<GeneralImagePixels, GeneralImageDeliveryGateResult | Promise<GeneralImageDeliveryGateResult>>();
  const wholePhotoTone = new WeakSet<GeneralImagePixels>();
  const candidateTargetMask = (candidate: GeneralImageCandidate, mask: GeneralImageAsset | null): GeneralImageAsset | null =>
    ports.targets.get(candidate.id) ?? ports.masks.get(candidate.id) ?? mask;

  const deliveryGateDisposition = (
    candidate: GeneralImageCandidate,
    gate: GeneralImageDeliveryGateResult | null,
  ): GeneralImageGateDisposition => {
    if (!deliveryGate || gate === null) return 'pass';
    if (onlyUncheckedPeople(gate)) return 'hold-people-unchecked';
    if (gate.pass) return 'pass';
    return ports.paid.has(candidate.id) ? 'hold-paid-doubt' : 'fail';
  };

  const requiresKeepGate = (candidate: GeneralImageCandidate): boolean =>
    candidate.upscale === true || (deliveryGate !== undefined && (candidate.frame !== undefined || gateVetoesAccept));

  const keepGateStatus = (candidate: GeneralImageCandidate) => {
    if (!requiresKeepGate(candidate)) return null;
    const result = gateResults.get(candidate.pixels);
    return result === undefined || result instanceof Promise ? 'pending' : deliveryGateDisposition(candidate, result);
  };

  const GATE_PENDING: GeneralImageDeliveryGateResult = Object.freeze({
    pass: false,
    failures: Object.freeze(['gate-pending']),
    measured: Object.freeze([]),
  });
  const checkedGate = (value: unknown): GeneralImageDeliveryGateResult =>
    gateVetoesAccept
      ? checkedGeneralImageDeliveryGateResult(value)
      : value !== null && typeof value === 'object' && typeof (value as { pass?: unknown }).pass === 'boolean'
        ? (value as GeneralImageDeliveryGateResult)
        : generalImageDeliveryGateError('invalid gate result');

  const gateOf = (candidate: GeneralImageCandidate): GeneralImageDeliveryGateResult | Promise<GeneralImageDeliveryGateResult> => {
    const known = gateResults.get(candidate.pixels);
    if (known !== undefined) return known;
    if (candidate.upscale) return generalImageDeliveryGateError('missing upscale result');
    if (!deliveryGate) return GENERAL_IMAGE_DELIVERY_NO_GATE;
    let value: GeneralImageDeliveryGateResult | Promise<GeneralImageDeliveryGateResult>;
    try {
      const input = ports.input();
      const source = input ? assetForRole(input, 'source') : null;
      const { taskId, intentRevision } = ports.view();
      if (!input || !taskId || !source) return generalImageDeliveryGateError('no task');
      const deliveryTarget = candidateTargetMask(candidate, assetForRole(input, 'mask'));
      const decideGate = (raw: unknown): GeneralImageDeliveryGateResult => {
        const gate = checkedGate(raw);
        if (!wholePhotoTone.has(candidate.pixels) || !onlyUncheckedPeople(gate)) return gate;
        // Delivery and headless Keep both consume this decision. Keep the unchecked result visible as a note.
        return attachGeneralImageDeliveryGateNotes(
          Object.freeze({ pass: true, failures: Object.freeze([]), measured: gate.measured }),
          [...readGeneralImageDeliveryGateNotes(gate), PEOPLE_UNCHECKED_NOTE],
        );
      };
      const result: unknown = deliveryGate(candidate, {
        taskId,
        intentEpoch: intentRevision,
        source,
        target: deliveryTarget,
        signal: abort.signal,
      });
      value =
        typeof (result as { then?: unknown } | null)?.then === 'function'
          ? Promise.resolve(result).then(decideGate, generalImageDeliveryGateError)
          : decideGate(result);
    } catch (error) {
      value = generalImageDeliveryGateError(error);
    }
    gateResults.set(candidate.pixels, value);
    if (value instanceof Promise) {
      const pending = value;
      void pending.then(result => {
        if (gateResults.get(candidate.pixels) === pending) {
          gateResults.set(candidate.pixels, result);
          if (ports.disposed()) return;
          const current = ports.view().candidates.find(entry => entry.pixels === candidate.pixels);
          if (!current) return;
          if (requiresKeepGate(current)) ports.emit();
        }
      });
    }
    return value;
  };

  const settledGate = (candidate: GeneralImageCandidate): GeneralImageDeliveryGateResult => {
    const result = gateOf(candidate);
    if (!(result instanceof Promise)) return result;
    return GATE_PENDING;
  };

  const deliveryOf = (
    candidate: GeneralImageCandidate,
    basis: GeneralImageDelivery['basis'],
    stopReason: string | null,
    pick?: Readonly<{ rank: readonly number[]; gate: GeneralImageDeliveryGateResult }>,
  ): GeneralImageDelivery => {
    const gate = pick?.gate ?? (gateVetoesAccept ? settledGate(candidate) : GENERAL_IMAGE_DELIVERY_NO_GATE);
    const notes = readGeneralImageDeliveryGateNotes(gate);
    return Object.freeze({
      candidateId: candidate.id,
      basis,
      source: 'controller' as const,
      stopReason,
      gate,
      rank: Object.freeze([...(pick?.rank ?? generalImageDeliveryRank(candidate, ports.view().intentRevision) ?? [])]),
      ...(notes.length > 0 ? { notes: Object.freeze([...notes]) } : {}),
    });
  };

  const enforceTerminalGateSelection = (next: Partial<GeneralImageTaskView>): Partial<GeneralImageTaskView> => {
    if (!deliveryGate) return next;
    const deadlineDelivery = ports.deadlineDelivery();
    const candidates = next.candidates ?? ports.view().candidates;
    const selectedId = next.selectedCandidateId !== undefined ? next.selectedCandidateId : ports.view().selectedCandidateId;
    const selected = selectedId === null ? null : candidates.find(entry => entry.id === selectedId) ?? null;
    if (!gateVetoesAccept && next.phase === 'ready' && next.terminalReason === 'accepted') return next;
    if (selected === null) {
      const hardPassed = candidates.filter(entry => entry.hardChecks === 'passed');
      const allFailedGate =
        hardPassed.length > 0
        && hardPassed.every(entry => {
          const g = settledGate(entry);
          return !g.failures.includes('gate-pending') && deliveryGateDisposition(entry, g) === 'fail';
        });
      if (!allFailedGate || next.phase === 'failed' || next.phase === 'unsupported') return next;
      const unmetBase = next.unmet ?? ports.view().unmet;
      const unmet = unmetBase.includes(GENERAL_IMAGE_NO_GATE_PASSING_CANDIDATE_COPY)
        ? unmetBase
        : Object.freeze([...unmetBase, GENERAL_IMAGE_NO_GATE_PASSING_CANDIDATE_COPY]);
      const summary =
        next.summary !== undefined && next.summary.trim().length > 0
          ? next.summary
          : ports.view().summary.trim().length > 0
            ? ports.view().summary
            : GENERAL_IMAGE_NO_GATE_PASSING_CANDIDATE_COPY;
      return { ...next, unmet, summary };
    }
    const gate = settledGate(selected);
    if (deliveryGateDisposition(selected, gate) !== 'fail') return next;
    const fallback = generalImageBestGatePassingPick(
      candidates.filter(candidate => candidate.reviewRevision === ports.view().intentRevision),
      ports.view().intentRevision,
      { gate: settledGate },
    );
    const clearedDelivery =
      next.delivery?.candidateId === selected.id || (next.delivery === undefined && ports.view().delivery?.candidateId === selected.id)
        ? { delivery: null }
        : {};
    if (fallback !== null) {
      const taskId = ports.view().taskId;
      if (deadlineDelivery?.candidateId === selected.id && taskId !== null) {
        ports.setDeadlineDelivery({ taskId, candidateId: fallback.candidate.id });
      }
      return {
        ...next,
        ...clearedDelivery,
        ...(next.phase === 'ready' ? { phase: 'partial' as const } : {}),
        selectedCandidateId: fallback.candidate.id,
      };
    }
    if (deadlineDelivery?.candidateId === selected.id) ports.setDeadlineDelivery(null);
    const unmetBase = next.unmet ?? ports.view().unmet;
    const unmet = unmetBase.includes(GENERAL_IMAGE_NO_GATE_PASSING_CANDIDATE_COPY)
      ? unmetBase
      : Object.freeze([...unmetBase, GENERAL_IMAGE_NO_GATE_PASSING_CANDIDATE_COPY]);
    const summary =
      next.phase === 'failed' || next.phase === 'unsupported'
        ? next.summary
        : next.summary !== undefined && next.summary.trim().length > 0
          ? next.summary
          : GENERAL_IMAGE_NO_GATE_PASSING_CANDIDATE_COPY;
    return {
      ...next,
      ...(next.phase === 'ready' ? { phase: 'partial' as const } : {}),
      selectedCandidateId: null,
      delivery: null,
      unmet,
      ...(summary !== undefined ? { summary } : {}),
    };
  };

  return {
    registerWholePhotoTone: (pixels: GeneralImagePixels) => { wholePhotoTone.add(pixels); },
    deliveryGateDisposition,
    requiresKeepGate,
    keepGateStatus,
    gateOf,
    settledGate,
    deliveryOf,
    enforceTerminalGateSelection,
    lookup: (pixels: GeneralImagePixels) => gateResults.get(pixels),
    remember: (pixels: GeneralImagePixels, gate: GeneralImageDeliveryGateResult) => { gateResults.set(pixels, gate); },
    dispose: () => abort.abort(),
  };
}
