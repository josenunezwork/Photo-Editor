/**
 * The delivery matrix (DT7): one selected direction, several named sizes.
 *
 * Given a compiled V2 specification and a list of deliverable classes, this
 * produces one adapted specification and one materialization plan PER CLASS, by
 * reflowing the design onto each class's media canvas and compiling it through
 * DT1's compiler unchanged. Every deliverable is therefore an ordinary V2
 * candidate: editable, measurable, and publishable through the same checked path
 * as the original. Nothing here flattens, rasterizes, publishes, or acquires
 * anything — it returns data.
 *
 * ## Per-class refusal, whole-matrix refusal
 *
 * Two failures are distinguished on purpose. An invalid reflow record is invalid
 * INPUT, so the whole call refuses. A class that cannot be produced — an A2
 * poster at 300 dpi is 35 megapixels and the preparer stops at 4.19 — is a
 * per-class OUTCOME, recorded with its code and its overage, because a poster
 * that will not fit must not silently take the two social adaptations down with
 * it. `plannedCount` and `refusedCount` are both reported so a caller cannot read
 * "8 entries" as "8 deliverables".
 *
 * ## No new authority
 *
 * The publication path is unchanged: human selection, one-use activation, checked
 * executor, NEW document (ADR 0037). A delivery plan is a list of candidates a
 * person may then select, one at a time, through that path. Holding one grants
 * nothing; the plan cannot open a document any more than a spec can.
 */
import type { Sha256Hex } from '@/lib/automation/core/digest';
import {
  compileDesignCandidateV2,
  type DesignCompileRefusalCodeV2,
  type DesignMaterializationPlanV2,
} from '@/lib/automation/studio/candidates/v2/compilerV2';
import type { DesignCopySourceV2, DesignResolutionContextV2 } from '@/lib/automation/studio/grammar/designResolutionV2';
import { digestDesignCandidateSpecV2, type DesignCandidateSpecV2 } from '@/lib/automation/studio/grammar/designSpecV2';
import {
  deliverableClassV1,
  deliverableGeometryV1,
  deliverableProducibilityV1,
  type DeliverableClassIdV1,
  type DeliverableClassV1,
  type DeliverableGeometryV1,
  type DeliverableProducibilityV1,
} from './deliverableCatalogue';
import {
  bindDesignReflowSpecV2,
  digestDesignReflowSpecV2,
  type DesignReflowBindingCodeV1,
  type DesignReflowSpecV2,
} from './reflowSpecV2';
import { reflowDesignSpecV2, type DesignReflowRefusalCodeV2 } from './reflowV2';

export const DELIVERY_PLAN_V1 = 'delivery-plan-v1' as const;

/**
 * What a caller has to look at before shipping this deliverable.
 *
 * Flags are facts about HOW the deliverable was produced, not measurements of
 * how good it is — the measurements are the manifest's findings. They exist
 * because "reflowed on a default nobody declared" and "reflowed exactly as
 * authored" produce identical pixels and are not the same thing.
 */
export type DeliveryFlagIdV1 =
  | 'no-reflow-record'
  | 'undeclared-reflow'
  | 'elements-dropped'
  | 'aspect-changed'
  | 'substrate-pending';

export const DELIVERY_FLAG_IDS_V1: readonly DeliveryFlagIdV1[] = Object.freeze([
  'no-reflow-record', 'undeclared-reflow', 'elements-dropped', 'aspect-changed', 'substrate-pending',
]);

export const DELIVERY_FLAG_LEGEND_V1: Readonly<Record<DeliveryFlagIdV1, string>> = Object.freeze({
  'no-reflow-record': 'no reflow behaviour was declared for this design at all; every element used the default',
  'undeclared-reflow': 'one or more elements had no declared reflow behaviour and reflowed proportionally',
  'elements-dropped': 'one or more elements were omitted by a declared dropAt threshold',
  'aspect-changed': 'the deliverable aspect differs from the source design aspect',
  'substrate-pending': 'the compiler recorded a substrate gap (gradient, stroke or baseline fallback) at this size',
});

export type DeliverableRefusalCodeV1 =
  | 'over-preparation-limit'
  | DesignReflowRefusalCodeV2
  | DesignCompileRefusalCodeV2;

export type DeliverableOutcomeV1 =
  | Readonly<{
    readonly kind: 'planned';
    readonly spec: DesignCandidateSpecV2;
    readonly plan: DesignMaterializationPlanV2;
    readonly droppedElementIds: readonly string[];
    readonly undeclaredElementIds: readonly string[];
    readonly flags: readonly DeliveryFlagIdV1[];
    /** What frames were scaled by (contain ratio) x 10000. */
    readonly geometryScaleBp: number;
    /** What type effectively scaled by (min-edge ratio) x 10000. */
    readonly typeScaleBp: number;
  }>
  | Readonly<{
    readonly kind: 'refused';
    readonly code: DeliverableRefusalCodeV1;
    readonly elementId: string | null;
  }>;

export interface DeliveryPlanEntryV1 {
  readonly classId: DeliverableClassIdV1;
  readonly deliverableClass: DeliverableClassV1;
  readonly geometry: DeliverableGeometryV1;
  readonly producibility: DeliverableProducibilityV1;
  readonly outcome: DeliverableOutcomeV1;
}

export interface DeliveryPlanV1 {
  readonly version: typeof DELIVERY_PLAN_V1;
  readonly kind: 'delivery-plan-v1';
  /** The digest of the ORIGINAL design; every entry is an adaptation of it. */
  readonly sourceSpecDigest: Sha256Hex;
  /** Digest of the reflow record actually applied, or `null` when there was none. */
  readonly reflowDigest: Sha256Hex | null;
  readonly entries: readonly DeliveryPlanEntryV1[];
  readonly plannedCount: number;
  readonly refusedCount: number;
}

export type DeliveryPlanRefusalCodeV1 =
  | 'no-classes'
  | 'duplicate-class'
  | 'unknown-class'
  // `bound` is the success arm of the binding result and is not a refusal.
  | Exclude<DesignReflowBindingCodeV1, 'bound'>;

export type BuildDeliveryPlanResultV1 =
  | Readonly<{ readonly code: 'planned'; readonly plan: DeliveryPlanV1 }>
  | Readonly<{ readonly code: DeliveryPlanRefusalCodeV1; readonly elementId: string | null }>;

function planRefusal(code: DeliveryPlanRefusalCodeV1, elementId: string | null = null): BuildDeliveryPlanResultV1 {
  return Object.freeze({ code, elementId });
}

function refusedEntry(
  entryClass: DeliverableClassV1,
  code: DeliverableRefusalCodeV1,
  elementId: string | null,
): DeliveryPlanEntryV1 {
  return Object.freeze({
    classId: entryClass.id,
    deliverableClass: entryClass,
    geometry: deliverableGeometryV1(entryClass),
    producibility: deliverableProducibilityV1(entryClass),
    outcome: Object.freeze({ kind: 'refused' as const, code, elementId }),
  });
}

/**
 * Build a delivery plan.
 *
 * `reflow` is the sidecar record (`DesignReflowSpecV2` as unparsed data), or
 * `null`. Passing `null` is legal and every deliverable then carries
 * `no-reflow-record` — the honest state before anybody has authored behaviour,
 * as opposed to an inferred behaviour that would look authored.
 *
 * `brief`, `context` and `hasDocumentSource` are handed straight to DT1's
 * compiler, unchanged, so an adaptation resolves its colours, fonts and copy
 * against exactly the same brand kit and brief as the original. Resolving an
 * adaptation against a different kit would make it a different design wearing the
 * same name, which is the failure ADR 0040's `resolutionDigest` exists to expose.
 */
export async function buildDeliveryPlanV1(input: Readonly<{
  readonly spec: DesignCandidateSpecV2;
  readonly reflow: unknown;
  readonly classIds: readonly string[];
  readonly brief: DesignCopySourceV2 | null;
  readonly context: DesignResolutionContextV2;
  readonly hasDocumentSource: boolean;
}>): Promise<BuildDeliveryPlanResultV1> {
  if (input.classIds.length === 0) return planRefusal('no-classes');
  const seen = new Set<string>();
  const classes: DeliverableClassV1[] = [];
  for (const id of input.classIds) {
    if (seen.has(id)) return planRefusal('duplicate-class');
    seen.add(id);
    // The catalogue is closed, so an id outside it is invalid input rather than
    // an unproducible deliverable. Synthesising an entry for it would mean
    // inventing a geometry and a producibility verdict for a class that does not
    // exist — numbers describing nothing, which is worse than a refusal.
    const entryClass = deliverableClassV1(id);
    if (!entryClass) return planRefusal('unknown-class');
    classes.push(entryClass);
  }

  const sourceSpecDigest = await digestDesignCandidateSpecV2(input.spec);

  let reflow: DesignReflowSpecV2 | null = null;
  let reflowDigest: Sha256Hex | null = null;
  if (input.reflow !== null) {
    const bound = bindDesignReflowSpecV2(input.spec, sourceSpecDigest, input.reflow);
    if (bound.code !== 'bound') return planRefusal(bound.code, bound.elementId);
    reflow = bound.reflow;
    reflowDigest = await digestDesignReflowSpecV2(bound.reflow);
  }

  const entries: DeliveryPlanEntryV1[] = [];
  for (const entryClass of classes) {
    const producibility = deliverableProducibilityV1(entryClass);
    if (producibility.code !== 'producible') {
      entries.push(refusedEntry(entryClass, 'over-preparation-limit', null));
      continue;
    }
    const geometry = deliverableGeometryV1(entryClass);
    const reflowed = reflowDesignSpecV2({
      spec: input.spec,
      reflow,
      targetWidth: geometry.mediaWidthPx,
      targetHeight: geometry.mediaHeightPx,
    });
    if (reflowed.code !== 'reflowed') {
      entries.push(refusedEntry(entryClass, reflowed.code, reflowed.elementId));
      continue;
    }
    const compiled = await compileDesignCandidateV2({
      spec: reflowed.outcome.spec,
      brief: input.brief,
      context: input.context,
      hasDocumentSource: input.hasDocumentSource,
    });
    if (compiled.code !== 'compiled') {
      entries.push(refusedEntry(entryClass, compiled.code, compiled.elementId));
      continue;
    }
    const flags: DeliveryFlagIdV1[] = [];
    if (reflow === null) flags.push('no-reflow-record');
    if (reflowed.outcome.undeclaredElementIds.length > 0) flags.push('undeclared-reflow');
    if (reflowed.outcome.droppedElementIds.length > 0) flags.push('elements-dropped');
    if (reflowed.outcome.aspectChanged) flags.push('aspect-changed');
    if (compiled.plan.substratePending.length > 0) flags.push('substrate-pending');
    entries.push(Object.freeze({
      classId: entryClass.id,
      deliverableClass: entryClass,
      geometry,
      producibility,
      outcome: Object.freeze({
        kind: 'planned' as const,
        spec: reflowed.outcome.spec,
        plan: compiled.plan,
        droppedElementIds: reflowed.outcome.droppedElementIds,
        undeclaredElementIds: reflowed.outcome.undeclaredElementIds,
        flags: Object.freeze(flags),
        geometryScaleBp: reflowed.outcome.geometryScaleBp,
        typeScaleBp: reflowed.outcome.typeScaleBp,
      }),
    }));
  }

  const plannedCount = entries.filter((entry) => entry.outcome.kind === 'planned').length;
  return Object.freeze({
    code: 'planned' as const,
    plan: Object.freeze({
      version: DELIVERY_PLAN_V1,
      kind: DELIVERY_PLAN_V1 as 'delivery-plan-v1',
      sourceSpecDigest,
      reflowDigest,
      entries: Object.freeze(entries),
      plannedCount,
      refusedCount: entries.length - plannedCount,
    }),
  });
}
