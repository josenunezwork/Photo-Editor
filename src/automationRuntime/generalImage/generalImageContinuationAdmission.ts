import { generalImageContinuationBase, generalImageContinuationRefusal, isGeneralImageContinuationAction, type GeneralImageContinuationAdmission, type GeneralImageContinuationBase } from '@/lib/automation/generalImage/continuationAdmission';
import type { GeneralImageAsset, GeneralImageProposal } from '@/lib/automation/generalImage/types';

interface ContinuationScope {
  readonly permission: GeneralImageAsset | null;
  readonly regions: string;
  readonly bases: Readonly<Partial<Record<GeneralImageContinuationBase, string>>>;
}

type Refusal = GeneralImageContinuationAdmission['refusals'][number];
const REPEAT = 'This repeats an action already attempted on the same base and edit area. Use a different approach.';

function actionPayload(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(actionPayload);
  if (typeof value !== 'object' || value === null) return typeof value === 'string' ? value.trim() : value;
  return Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right))
    .filter(([key]) => key !== 'explanation' && key !== 'requirementIds' && key !== 'strategy')
    .map(([key, member]) => [key, actionPayload(member)]));
}

/** Refusals belong to the input pixels and edit area that caused them, even when a newer draft arrives. */
export class GeneralImageContinuationAdmissionLedger {
  #records = new Map<GeneralImageContinuationBase, { permission: GeneralImageAsset | null; regions: string; identity: string; attempted: Set<string>; refusals: Map<Refusal['action'], string> }>();

  #record(scope: ContinuationScope, base: GeneralImageContinuationBase) {
    const identity = scope.bases[base];
    if (identity === undefined) return undefined;
    const prior = this.#records.get(base);
    if (prior?.identity === identity && prior.permission?.rgbaBase64 === scope.permission?.rgbaBase64 && prior.regions === scope.regions) return prior;
    const record = { permission: scope.permission, regions: scope.regions, identity, attempted: new Set<string>(), refusals: new Map<Refusal['action'], string>() };
    this.#records.set(base, record);
    return record;
  }

  snapshot(scope: ContinuationScope): GeneralImageContinuationAdmission {
    const bases = Object.keys(scope.bases) as GeneralImageContinuationBase[];
    return { bases, refusals: bases.flatMap(base => [...(this.#record(scope, base)?.refusals ?? [])].map(([action, reason]) => ({ base, action, reason }))) };
  }

  admit(scope: ContinuationScope, proposal: GeneralImageProposal, rejectRepeats: boolean): string | undefined {
    const base = generalImageContinuationBase(proposal);
    if (!isGeneralImageContinuationAction(proposal.kind)) return undefined;
    if (rejectRepeats) {
      const refused = generalImageContinuationRefusal(this.snapshot(scope), base, proposal.kind);
      if (refused) return refused;
    }
    const record = this.#record(scope, base);
    if (!record) return undefined;
    const payload = JSON.stringify(actionPayload(proposal));
    if (rejectRepeats && record.attempted.has(payload)) {
      this.refuse(scope, proposal, REPEAT);
      return REPEAT;
    }
    record.attempted.add(payload);
    return undefined;
  }

  refuse(scope: ContinuationScope, proposal: GeneralImageProposal, reason: string): void {
    const base = generalImageContinuationBase(proposal);
    if (isGeneralImageContinuationAction(proposal.kind)) this.#record(scope, base)?.refusals.set(proposal.kind, reason.slice(0, 240));
  }

  reset(): void { this.#records.clear(); }
}
