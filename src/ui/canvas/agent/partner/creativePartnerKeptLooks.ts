import type { Document } from '@/model/Document';
import { CREATIVE_ASSIGNMENT_AMOUNT_FIELDS_V1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { readSavedLooksV1 } from '@/lib/automation/agent/creativePartner/keptLookMemory';
import { CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1 } from '@/lib/automation/agent/creativePartner/operationOrder';
import { scaleCreativeAssignmentNodeV1 } from '@/lib/automation/agent/creativePartner/documentUnits';
import { CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import type { CreativeAssignmentCompilerPortV1, CreativeAssignmentNativeIdsV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { CreativeAssignmentBriefV1, CreativeAssignmentGraphV1, CreativeAssignmentOperationV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';

/**
 * A look Ask kept together with a change to the photo's pixels or frame. Such a Keep starts again from the published
 * photo, so the look is part of it; this is what lets a later request change that look instead of laying a second one on.
 */
export interface CreativePartnerKeptLookV1 {
  readonly operation: CreativeAssignmentOperationV1;
  readonly effectId: string;
  /** The area it was kept through, as drafted and as kept. Null for a whole-photo look. */
  readonly area: Readonly<{ regionId: string; maskDigests: readonly string[] }> | null;
  /** Long edge of the photo the look was made for. Its radii stay as they were kept. */
  readonly edge: number;
}

const CARRIED = new Set<string>(CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1.filter(kind => kind !== 'color-fill' && kind !== 'recolor'));
const hasAmount = (operation: CreativeAssignmentOperationV1) => CREATIVE_ASSIGNMENT_AMOUNT_FIELDS_V1[operation.kind]
  .some(field => ((operation as unknown as Readonly<Record<string, number>>)[field] ?? 0) !== 0);
const longEdge = (document: Document) => Math.max(document.width, document.height);
const effectIdsOf = (document: Document) => new Set(document.layers.flatMap(layer => layer.effects.map(effect => effect.id)));

/** The looks Ask kept before this photo was opened. An area is named by its layer; its mask has not been compared yet. */
export function savedKeptLooksV1(document: Document): readonly CreativePartnerKeptLookV1[] {
  return Object.freeze(readSavedLooksV1(document).map(({ operation, effectId, maskedLayerId }) => ({ operation, effectId, edge: longEdge(document),
    area: maskedLayerId === null ? null : { regionId: maskedLayerId, maskDigests: [] } })));
}

/** The looks that sit in the photo just published: this draft's own, and earlier ones it left as they were. */
export function keptLooksAfterV1(input: Readonly<{
  prior: readonly CreativePartnerKeptLookV1[]; graph: CreativeAssignmentGraphV1; ids: CreativeAssignmentNativeIdsV1;
  masks: readonly Readonly<{ region: Readonly<{ regionId: string; maskDigest: string }> }>[]; source: Document; published: Document;
}>): readonly CreativePartnerKeptLookV1[] {
  const { prior, graph, ids, masks, source, published } = input;
  const native = new Map([...ids.globalEffects, ...[...ids.regionAdjustments, ...ids.orderedAdjustments ?? []].flatMap(stage => stage.effects)]
    .map(effect => [effect.instanceId, effect.effectId]));
  const made = graph.operations.filter(operation => CARRIED.has(operation.kind)).map((operation): CreativePartnerKeptLookV1 => {
    const regionId = operation.scope.kind === 'region' ? operation.scope.regionId : null;
    const earlier = prior.find(look => look.operation.instanceId === operation.instanceId);
    return { operation, effectId: native.get(operation.instanceId) ?? '', edge: earlier?.edge ?? longEdge(source),
      area: regionId === null ? null : { regionId, maskDigests: masks.filter(mask => mask.region.regionId === regionId).map(mask => mask.region.maskDigest) } };
  });
  const present = effectIdsOf(published), own = new Set(made.map(look => look.operation.instanceId));
  return Object.freeze([...prior.filter(look => !own.has(look.operation.instanceId)), ...made].filter(look => present.has(look.effectId)));
}

/**
 * Compiles a draft that changes a kept look without the copy of that look already in the photo. The photo's own graph
 * is checked first, so nothing but the kept look's own effect, and a layer it leaves empty, can go.
 */
export function createCreativePartnerKeptLookCompilerV1(compiler: CreativeAssignmentCompilerPortV1,
  keptLooks: () => readonly CreativePartnerKeptLookV1[]): CreativeAssignmentCompilerPortV1 {
  return Object.freeze<CreativeAssignmentCompilerPortV1>({
    compile(input) {
      const compiled = compiler.compile(input);
      const replaced = keptLooks().filter(look => input.graph.operations.some(operation => operation.instanceId === look.operation.instanceId));
      if (compiled.code !== 'compiled' || !replaced.length) return compiled;
      const gone = new Set(replaced.map(look => look.effectId));
      const rescale = new Map([...input.ownedIds.globalEffects,
        ...[...input.ownedIds.regionAdjustments, ...input.ownedIds.orderedAdjustments ?? []].flatMap(stage => stage.effects)].flatMap(effect => {
        const look = replaced.find(value => value.operation.instanceId === effect.instanceId);
        return look ? [[effect.effectId, look.edge / longEdge(input.sourceDocument)] as const] : [];
      }));
      const layers = compiled.document.layers.flatMap(layer => {
        const effects = layer.effects.filter(effect => !gone.has(effect.id)).map(effect => {
          const scale = rescale.get(effect.id);
          if (scale === undefined || scale === 1) return effect;
          const node = structuredClone(effect);
          scaleCreativeAssignmentNodeV1(node, scale);
          return node;
        });
        return layer.type === 'adjustment' && !effects.length && layer.effects.length ? [] : [{ ...layer, effects }];
      });
      const { activeLayerId } = compiled.document;
      return Object.freeze({ ...compiled, document: { ...compiled.document, layers,
        activeLayerId: activeLayerId === null || layers.some(layer => layer.id === activeLayerId) ? activeLayerId : layers[0]!.id } });
    },
    matchesPreparedGraph: compiler.matchesPreparedGraph,
  });
}

/**
 * The graph a request is read against, with the kept looks it could mean in their slots. A look kept on the product
 * is read as a whole-photo one, as the automatic product mask always is; a marked area only sees the looks kept through it.
 */
export function graphWithKeptLooksV1(graph: CreativeAssignmentGraphV1, looks: readonly CreativePartnerKeptLookV1[],
  productRegionIds: ReadonlySet<string>, marked: Readonly<{ regionId: string; maskDigest: string }> | null): CreativeAssignmentGraphV1 {
  // Each operation gets a scope of its own: a graph that shares one object is refused.
  const scope = () => marked ? { kind: 'region' as const, regionId: marked.regionId } : { kind: 'whole-photo' as const };
  const inScope = (operation: CreativeAssignmentOperationV1) => operation.scope.kind === 'region' ? operation.scope.regionId === marked?.regionId : !marked;
  const taken = new Set<string>(graph.operations.filter(inScope).map(operation => operation.kind));
  const held = new Set(graph.operations.map(operation => operation.instanceId));
  const shown: CreativeAssignmentOperationV1[] = [];
  // Newest first: of two kept looks of one kind, the one on top is the one a person means.
  for (const look of [...looks].reverse()) {
    // One slot stays free for what is being asked.
    if (graph.operations.length + shown.length >= 7) break;
    const meant = marked ? look.area?.maskDigests.includes(marked.maskDigest) : !look.area || productRegionIds.has(look.area.regionId);
    if (!meant || taken.has(look.operation.kind) || held.has(look.operation.instanceId)) continue;
    taken.add(look.operation.kind);
    shown.unshift({ ...look.operation, scope: scope() });
  }
  return withOperations(graph, shown);
}

/** `graph` with the kept looks that `like` changes and it does not hold yet, as they were kept and where `like` has them. */
export function graphBeforeKeptLooksV1(graph: CreativeAssignmentGraphV1, like: CreativeAssignmentGraphV1,
  looks: readonly CreativePartnerKeptLookV1[]): CreativeAssignmentGraphV1 {
  const held = new Set(graph.operations.map(operation => operation.instanceId));
  const missing = like.operations.flatMap(operation => {
    const look = held.has(operation.instanceId) ? undefined : looks.find(value => value.operation.instanceId === operation.instanceId);
    return look ? [{ ...look.operation, scope: { ...operation.scope } }] : [];
  });
  const areas = like.regions.filter(region => !graph.regions.some(value => value.regionId === region.regionId)
    && missing.some(operation => operation.scope.kind === 'region' && operation.scope.regionId === region.regionId));
  return withOperations(areas.length ? { ...graph, regions: [...graph.regions, ...areas] } : graph, missing);
}

/** Adds operations in the order a graph lists them; in one kept in the order asked, the kept looks came first. */
function withOperations(graph: CreativeAssignmentGraphV1, shown: readonly CreativeAssignmentOperationV1[]): CreativeAssignmentGraphV1 {
  if (!shown.length) return graph;
  if (graph.operationOrder === 'request') return { ...graph, operations: [...shown, ...graph.operations] };
  const rank = (operation: CreativeAssignmentOperationV1) => operation.scope.kind === 'whole-photo' ? -1
    : graph.regions.findIndex(region => operation.scope.kind === 'region' && region.regionId === operation.scope.regionId);
  const order = CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1;
  return { ...graph, operations: [...graph.operations, ...shown]
    .sort((a, b) => rank(a) - rank(b) || order.indexOf(a.kind) - order.indexOf(b.kind)) };
}

/**
 * Takes the kept looks the request left alone back out: they stay in the photo as they are. Null when the request took
 * one away altogether, which a graph cannot say, or down to nothing, which Keep would read as no change.
 */
export function settleKeptLooksV1<T extends Readonly<{ graph: CreativeAssignmentGraphV1; brief: CreativeAssignmentBriefV1; submittedClauseIds: readonly string[] }>>(
  result: T, before: CreativeAssignmentGraphV1, shown: CreativeAssignmentGraphV1): T | null {
  const held = new Set(before.operations.map(operation => operation.instanceId));
  const lent = shown.operations.filter(operation => !held.has(operation.instanceId));
  if (!lent.length) return result;
  if (lent.some(look => !result.graph.operations.some(operation => operation.instanceId === look.instanceId && hasAmount(operation)))) return null;
  const asked = new Set(result.brief.clauses.filter(clause => result.submittedClauseIds.includes(clause.clauseId)).map(clause => clause.operation?.kind));
  const untouched = new Set(lent.filter(look => !asked.has(look.kind)
    && JSON.stringify(result.graph.operations.find(operation => operation.instanceId === look.instanceId)) === JSON.stringify(look)).map(look => look.instanceId));
  if (!untouched.size) return result;
  const { operationOrder, ...graph } = result.graph;
  const operations = graph.operations.filter(operation => !untouched.has(operation.instanceId));
  return { ...result, graph: { ...graph, operations,
    ...(operationOrder && (operations.length > 1 || before.operationOrder) ? { operationOrder } : {}) } };
}
