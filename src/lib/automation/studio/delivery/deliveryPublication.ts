/**
 * Turning a delivery plan into publication requests (DT7).
 *
 * Every deliverable is an editable document, and it becomes one through the path
 * that already exists: a person selects it, a one-use activation is minted, the
 * checked executor verifies the prepared snapshot, and a **new** unsaved document
 * is opened (ADR 0037). DT7 does not widen that by a millimetre. What it adds is
 * only that there is now more than one thing to select.
 *
 * A `DeliveryPublicationRequestV1` is therefore **inert data**: an ordered list of
 * the deliverables a person may publish, each carrying the adapted specification
 * and its compiled plan, and nothing else. It holds no capability, no document
 * handle, no source pixels, no activation and no function. Holding one grants
 * exactly what holding a `DesignCandidateSpecV2` grants: nothing.
 *
 * Two consequences are worth stating because a reader will otherwise assume the
 * opposite:
 *
 * - **One request is not one publication.** The list is a menu. Publishing three
 *   deliverables is three separate human selections through three separate
 *   one-use activations, each producing its own new document. There is no batch
 *   publish, because a batch publish would be a single gesture authorising three
 *   mutations, which is the authority shape ADR 0037 exists to refuse.
 * - **Refused deliverables are absent, not present-and-disabled.** A request that
 *   listed something unpublishable would invite a caller to try, and the failure
 *   would then surface from inside the executor, which is the wrong place for
 *   "this was never produced".
 */
import type { DesignMaterializationPlanV2 } from '@/lib/automation/studio/candidates/v2/compilerV2';
import type { DesignCandidateSpecV2 } from '@/lib/automation/studio/grammar/designSpecV2';
import type { DeliverableClassIdV1 } from './deliverableCatalogue';
import type { DeliveryFlagIdV1, DeliveryPlanV1 } from './deliveryPlan';

export const DELIVERY_PUBLICATION_V1 = 'delivery-publication-request-v1' as const;

/**
 * The publication kind every Studio receipt carries and DT7 does not change.
 * Re-stated here as a literal so a reader of this module can see that a
 * deliverable lands exactly where a candidate lands: a new, unsaved, editable
 * tab — never a replacement, never a flattened copy.
 */
export const DELIVERY_PUBLICATION_KIND_V1 = 'new-unsaved-editable-tab' as const;

export interface DeliveryPublicationItemV1 {
  readonly classId: DeliverableClassIdV1;
  readonly label: string;
  readonly documentTitle: string;
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  readonly spec: DesignCandidateSpecV2;
  readonly plan: DesignMaterializationPlanV2;
  readonly flags: readonly DeliveryFlagIdV1[];
}

export interface DeliveryPublicationRequestV1 {
  readonly version: typeof DELIVERY_PUBLICATION_V1;
  readonly kind: 'delivery-publication-request-v1';
  readonly publicationKind: typeof DELIVERY_PUBLICATION_KIND_V1;
  readonly sourceSpecDigest: string;
  readonly items: readonly DeliveryPublicationItemV1[];
  /** Planned deliverables that are NOT offered, with the reason, so none vanish silently. */
  readonly withheld: readonly Readonly<{
    readonly classId: DeliverableClassIdV1;
    readonly reason: 'refused';
  }>[];
}

/**
 * A document title for one deliverable.
 *
 * The direction's own words plus the class label, because a tab strip with three
 * tabs called "Untitled" is not a delivery matrix. Truncated on a whole word
 * boundary where possible, since the direction is up to 240 characters.
 */
export function deliveryDocumentTitleV1(direction: string, label: string): string {
  const trimmed = direction.trim().replace(/\s+/gu, ' ');
  const short = trimmed.length <= 48 ? trimmed : (() => {
    const cut = trimmed.slice(0, 48);
    const lastSpace = cut.lastIndexOf(' ');
    return lastSpace >= 24 ? cut.slice(0, lastSpace) : cut;
  })();
  return short.length > 0 ? `${short} — ${label}` : label;
}

export function buildDeliveryPublicationRequestV1(plan: DeliveryPlanV1): DeliveryPublicationRequestV1 {
  const items: DeliveryPublicationItemV1[] = [];
  const withheld: Array<Readonly<{ classId: DeliverableClassIdV1; reason: 'refused' }>> = [];
  for (const entry of plan.entries) {
    if (entry.outcome.kind !== 'planned') {
      withheld.push(Object.freeze({ classId: entry.classId, reason: 'refused' as const }));
      continue;
    }
    items.push(Object.freeze({
      classId: entry.classId,
      label: entry.deliverableClass.label,
      documentTitle: deliveryDocumentTitleV1(entry.outcome.spec.rationale.direction, entry.deliverableClass.label),
      canvasWidth: entry.outcome.plan.canvasWidth,
      canvasHeight: entry.outcome.plan.canvasHeight,
      spec: entry.outcome.spec,
      plan: entry.outcome.plan,
      flags: entry.outcome.flags,
    }));
  }
  return Object.freeze({
    version: DELIVERY_PUBLICATION_V1,
    kind: DELIVERY_PUBLICATION_V1 as 'delivery-publication-request-v1',
    publicationKind: DELIVERY_PUBLICATION_KIND_V1,
    sourceSpecDigest: plan.sourceSpecDigest,
    items: Object.freeze(items),
    withheld: Object.freeze(withheld),
  });
}
