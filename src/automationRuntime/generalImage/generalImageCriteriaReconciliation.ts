import { digestGeneralImageCriteria, digestGeneralImageCriteriaDirection, generalImageCriteriaBaseText, matchesGeneralImageCriteriaRevision, parseGeneralImageCriteriaRevisionProposal, snapshotGeneralImageCriteria } from '@/lib/automation/generalImage/criteriaRevisionProtocol';
import { GENERAL_IMAGE_CRITERIA_REVISION_SCHEMA, type GeneralImageCriteriaRevisionContext, type GeneralImageCriteriaRevisionHistory } from '@/lib/automation/generalImage/criteriaRevisionTypes';
import { GENERAL_IMAGE_LIMITS, type GeneralImageRequirement, type GeneralImageTaskInput } from '@/lib/automation/generalImage/types';

interface CurrentCriteria {
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly input: GeneralImageTaskInput;
  readonly requirements: readonly GeneralImageRequirement[];
  readonly userDirections: readonly string[];
}
interface PendingCriteria {
  readonly taskId: string;
  readonly input: GeneralImageTaskInput;
  readonly previousIntentEpoch: number;
  readonly direction: string;
  readonly previousRequirements: ReturnType<typeof snapshotGeneralImageCriteria>;
  readonly previousUserDirections: readonly string[];
  readonly baseText: string;
}
/** Only a real correction arms this one-use authorization; serialized context cannot recreate it. */
export class GeneralImageCriteriaReconciliation {
  private pending: PendingCriteria | null = null;
  private history: readonly GeneralImageCriteriaRevisionHistory[] = Object.freeze([]);
  hasPending(): boolean { return this.pending !== null; }
  clear(): void { this.pending = null; }
  reset(): void { this.clear(); this.history = Object.freeze([]); }
  arm(current: CurrentCriteria, direction: string): void {
    this.pending = Object.freeze({ taskId: current.taskId, input: current.input, previousIntentEpoch: current.intentEpoch,
      direction, previousRequirements: snapshotGeneralImageCriteria(current.requirements), previousUserDirections: Object.freeze([...current.userDirections]), baseText: generalImageCriteriaBaseText(current.requirements) });
  }
  private matches(pending: PendingCriteria, current: CurrentCriteria): boolean {
    return this.pending === pending && pending.taskId === current.taskId && pending.input === current.input && current.intentEpoch > pending.previousIntentEpoch
      && current.userDirections.includes(pending.direction) && generalImageCriteriaBaseText(current.requirements) === pending.baseText;
  }
  async prepare(current: CurrentCriteria, isCurrent: () => boolean): Promise<GeneralImageCriteriaRevisionContext | null> {
    const pending = this.pending;
    if (!pending || !this.matches(pending, current) || !isCurrent()) return null;
    const [baseCriteriaDigest, directionDigest] = await Promise.all([digestGeneralImageCriteria(current.requirements), digestGeneralImageCriteriaDirection(pending.direction)]);
    return this.matches(pending, current) && isCurrent() ? Object.freeze({ version: GENERAL_IMAGE_CRITERIA_REVISION_SCHEMA, intentEpoch: current.intentEpoch, baseCriteriaDigest, directionDigest, direction: pending.direction }) : null;
  }
  async apply(value: unknown, context: GeneralImageCriteriaRevisionContext, current: CurrentCriteria, isCurrent: () => boolean, commit: (result: Readonly<{ requirements: readonly GeneralImageRequirement[]; history: readonly GeneralImageCriteriaRevisionHistory[] }>) => void): Promise<boolean> {
    const pending = this.pending, proposal = parseGeneralImageCriteriaRevisionProposal(value);
    if (!pending || !proposal || !this.matches(pending, current) || !isCurrent() || !matchesGeneralImageCriteriaRevision(context, proposal, current.requirements)) return false;
    const prepared = await this.prepare(current, isCurrent);
    if (!prepared || prepared.intentEpoch !== context.intentEpoch || prepared.baseCriteriaDigest !== context.baseCriteriaDigest || prepared.directionDigest !== context.directionDigest || prepared.direction !== context.direction) return false;
    const requirements = Object.freeze(current.requirements.map(requirement => {
      const replacement = proposal.updates.find(update => update.requirementId === requirement.id);
      return Object.freeze({ ...requirement, ...(replacement ? { text: replacement.text } : {}), status: 'open' as const, step: null, basis: null });
    }));
    const revisedCriteriaDigest = await digestGeneralImageCriteria(requirements);
    if (!this.matches(pending, current) || !isCurrent()) return false;
    const record: GeneralImageCriteriaRevisionHistory = Object.freeze({ taskId: current.taskId, previousIntentEpoch: pending.previousIntentEpoch, intentEpoch: current.intentEpoch,
      baseCriteriaDigest: prepared.baseCriteriaDigest, revisedCriteriaDigest, directionDigest: prepared.directionDigest, direction: pending.direction,
      previousRequirements: pending.previousRequirements, requirements: snapshotGeneralImageCriteria(requirements), previousUserDirections: pending.previousUserDirections, userDirections: Object.freeze([...current.userDirections]) });
    this.pending = null;
    this.history = Object.freeze([...this.history, record].slice(-GENERAL_IMAGE_LIMITS.maxHistory));
    commit(Object.freeze({ requirements, history: this.history }));
    return true;
  }
}
