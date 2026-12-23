import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { creativePartnerDocumentModelV1 } from '@/ui/canvas/agent/creativePartnerSelectionContext';
import { reviewedSelectionAlpha8DigestV1 } from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import { CREATIVE_ASSIGNMENT_AMOUNT_FIELDS_V1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { keptLookKeyV1, keptProductMaskIsUntouchedV1, layersAskMayChangeV1, readSavedLooksV1, withLayerFingerprintV1 } from '@/lib/automation/agent/creativePartner/keptLookMemory';
import { CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1 } from '@/lib/automation/agent/creativePartner/operationOrder';
import { parseCreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import { scaleCreativeAssignmentNodeV1 } from '@/lib/automation/agent/creativePartner/documentUnits';
import { CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import type { CreativeAssignmentCompiledV1, CreativeAssignmentCompilerPortV1, CreativeAssignmentNativeIdsV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { CreativeAssignmentBriefV1, CreativeAssignmentGraphV1, CreativeAssignmentOperationV1, CreativeAssignmentRegionV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';

/**
 * A look Ask kept together with a change to the photo's pixels or frame. Such a Keep starts again from the published
 * photo, so the look is part of it; this is what lets a later request change that look instead of laying a second one on.
 */
export interface CreativePartnerKeptLookV1 {
  readonly operation: CreativeAssignmentOperationV1;
  readonly effectId: string;
  /** The area it was kept through, as drafted and as kept, or the product Ask found by itself. Null for a whole-photo look. */
  readonly area: Readonly<{ maskDigests: readonly string[]; product: boolean }> | null;
  /** Long edge of the photo the look was made for. Its radii stay as they were kept. */
  readonly edge: number;
}

const CARRIED = new Set<string>(CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1.filter(kind => kind !== 'color-fill' && kind !== 'recolor'));
const hasAmount = (operation: CreativeAssignmentOperationV1) => CREATIVE_ASSIGNMENT_AMOUNT_FIELDS_V1[operation.kind]
  .some(field => ((operation as unknown as Readonly<Record<string, number>>)[field] ?? 0) !== 0);
const longEdge = (document: Document) => Math.max(document.width, document.height);

/**
 * What Ask may change of the photo a session works on, asked afresh by every route: a request, its draft and its Keep.
 * It lives and dies with the adapter, so a reopened photo, another tab or Continue From This Photo starts from the
 * document alone. `readMask` gives an adjustment layer's mask as stored, with its value in every fourth byte.
 */
export function createCreativePartnerKeptLookMemoryV1(readMask: (layer: Layer) => Readonly<{ width: number; height: number; data: ArrayLike<number> }> | null) {
  let looks: readonly CreativePartnerKeptLookV1[] = [], left: ReadonlyMap<string, Layer> = new Map();
  let answer: Readonly<{ document: Document; free: ReadonlySet<string>; looks: readonly CreativePartnerKeptLookV1[] }> | null = null;
  const masks = new Map<string, boolean>();
  // The adapter refuses its work once a mask changes, so each is read once.
  const maskIsAsks = (layer: Layer) => {
    const known = masks.get(layer.id);
    if (known !== undefined) return known;
    const mask = readMask(layer), alpha8 = mask && new Uint8Array(mask.width * mask.height);
    if (mask && alpha8) for (let index = 0; index < alpha8.length; index++) alpha8[index] = mask.data[index * 4]!;
    const digest = mask && alpha8 && reviewedSelectionAlpha8DigestV1(mask.width, mask.height, alpha8);
    const own = !!digest && keptProductMaskIsUntouchedV1(layer.id, digest);
    masks.set(layer.id, own);
    return own;
  };
  const read = (document: Document) => {
    if (answer?.document === document) return answer;
    const free = layersAskMayChangeV1(document, left, id => maskIsAsks(document.layers.find(layer => layer.id === id)!));
    const known = new Set(looks.map(look => look.effectId));
    const saved = readSavedLooksV1(document, new Set([...free].filter(id => !left.has(id)))).filter(look => !known.has(look.effectId))
      .map(({ operation, effectId, maskedLayerId }): CreativePartnerKeptLookV1 => ({ operation, effectId, edge: longEdge(document),
        area: maskedLayerId === null ? null : { product: true, maskDigests: [] } }));
    const within = new Set(document.layers.flatMap(layer => free.has(layer.id) ? layer.effects.map(effect => effect.id) : []));
    answer = { document, free, looks: Object.freeze([...saved, ...looks.filter(look => within.has(look.effectId))]) };
    return answer;
  };
  return Object.freeze({
    looksIn: (document: Document) => read(document).looks,
    /** The layers Ask may change (`layersAskMayChangeV1`). */
    freeIn: (document: Document) => read(document).free,
    /** After a Keep that replaced the photo: `own` are its looks. Layers it added, or carried on untouched, are as Ask left them. */
    rebase(source: Document, published: Document, own: (prior: readonly CreativePartnerKeptLookV1[]) => readonly CreativePartnerKeptLookV1[]) {
      const { free, looks: prior } = read(source), before = new Set(source.layers.map(layer => layer.id));
      // Ids carry the fingerprint of the layer, so a look left alone in one that changed has a new one.
      const now = new Map(published.layers.flatMap(layer => layer.effects.map(effect => [keptLookKeyV1(effect.id), effect.id] as const)));
      looks = own(prior).flatMap(look => { const effectId = now.get(keptLookKeyV1(look.effectId)); return effectId ? [{ ...look, effectId }] : []; });
      left = new Map(published.layers.filter(layer => free.has(layer.id) || !before.has(layer.id)).map(layer => [layer.id, structuredClone(layer)]));
      answer = null;
    },
  });
}

/** The ids Ask made a Keep with, as the published photo has them: each effect's carries the fingerprint of its layer. */
export function idsAsKeptV1(ids: CreativeAssignmentNativeIdsV1, published: Document): CreativeAssignmentNativeIdsV1 {
  const now = new Map(published.layers.flatMap(layer => layer.effects.map(effect => [keptLookKeyV1(effect.id), effect.id] as const)));
  const effects = (made: CreativeAssignmentNativeIdsV1['globalEffects']) => made.map(effect => ({ ...effect, effectId: now.get(keptLookKeyV1(effect.effectId)) ?? effect.effectId }));
  return { ...ids, globalEffects: effects(ids.globalEffects), regionAdjustments: ids.regionAdjustments.map(stage => ({ ...stage, effects: effects(stage.effects) })),
    ...(ids.orderedAdjustments ? { orderedAdjustments: ids.orderedAdjustments.map(stage => ({ ...stage, effects: effects(stage.effects) })) } : {}) };
}
/** A document as text, whoever changed a look last: a value moved by hand leaves the fingerprint behind. */
export const keptLookModelV1 = (document: Document): string => creativePartnerDocumentModelV1({ ...document,
  layers: document.layers.map(layer => ({ ...layer, effects: layer.effects.map(effect => ({ ...effect, id: keptLookKeyV1(effect.id) })) })) });

const FRAMING = new Set<string>(['crop', 'straighten', 'frame-subject', 'floor-shadow']);
/**
 * Whether a graph's version of a kept look goes where that look is: over the whole photo, over the product Ask found by
 * itself, or over the very same marked area. A live selection narrows a whole-photo look, and a new frame cuts a mask
 * or comes before the look; neither says the same thing as the kept one, so the new look goes beside it.
 */
export function keptLookFitsV1(look: CreativePartnerKeptLookV1, graph: CreativeAssignmentGraphV1, selected: boolean,
  automatic: (region: CreativeAssignmentRegionV1) => boolean): boolean {
  const at = graph.operations.findIndex(value => value.instanceId === look.operation.instanceId), scope = graph.operations[at]?.scope;
  if (!scope || scope.kind !== 'region') return !!scope && !look.area && !selected
    && !(graph.operationOrder === 'request' && graph.operations.slice(0, at).some(value => value.kind === 'crop' || value.kind === 'straighten'));
  const region = graph.regions.find(value => value.regionId === scope.regionId);
  return !!region && !!look.area && !graph.operations.some(value => FRAMING.has(value.kind))
    && (look.area.product && automatic(region) || look.area.maskDigests.includes(region.maskDigest));
}

/** The looks of the photo just published: this draft's own, and earlier ones it left as they were. */
export function keptLooksAfterV1(input: Readonly<{
  prior: readonly CreativePartnerKeptLookV1[]; graph: CreativeAssignmentGraphV1; ids: CreativeAssignmentNativeIdsV1;
  masks: readonly Readonly<{ region: Readonly<{ regionId: string; maskDigest: string }> }>[]; source: Document;
  automatic: (region: CreativeAssignmentRegionV1) => boolean;
}>): readonly CreativePartnerKeptLookV1[] {
  const { prior, graph, ids, masks, source, automatic } = input;
  const native = new Map([...ids.globalEffects, ...[...ids.regionAdjustments, ...ids.orderedAdjustments ?? []].flatMap(stage => stage.effects)]
    .map(effect => [effect.instanceId, effect.effectId]));
  const made = graph.operations.filter(operation => CARRIED.has(operation.kind)).map((operation): CreativePartnerKeptLookV1 => {
    const regionId = operation.scope.kind === 'region' ? operation.scope.regionId : null;
    const earlier = prior.find(look => look.operation.instanceId === operation.instanceId);
    return { operation, effectId: native.get(operation.instanceId) ?? '', edge: earlier?.edge ?? longEdge(source),
      area: regionId === null ? null : { product: graph.regions.some(region => region.regionId === regionId && automatic(region)), maskDigests: masks.filter(mask => mask.region.regionId === regionId).map(mask => mask.region.maskDigest) } };
  });
  const own = new Set(made.map(look => look.operation.instanceId));
  return Object.freeze([...prior.filter(look => !own.has(look.operation.instanceId)), ...made]);
}

/**
 * Compiles a draft that changes a kept look with the new value where that look is, so no layer moves or goes. The
 * graph is compiled as if the look were new, checked as such, and only then is its effect put in the kept one's place;
 * a new layer that leaves empty is not added. Every layer Ask wrote in then gets the fingerprint of what it holds.
 * `settleMisplacedLooksV1` keeps looks that do not fit out of a graph; one that still has them would count them twice.
 */
export function createCreativePartnerKeptLookCompilerV1(compiler: CreativeAssignmentCompilerPortV1,
  memory: Pick<ReturnType<typeof createCreativePartnerKeptLookMemoryV1>, 'looksIn' | 'freeIn'>, automatic: (region: CreativeAssignmentRegionV1) => boolean): CreativeAssignmentCompilerPortV1 {
  /** A compiled draft before its looks were put in place, and where they went. A copy of the draft keeps its resource plan. */
  const asNew = new WeakMap<object, Readonly<{ compiled: CreativeAssignmentCompiledV1; places: string }>>();
  return Object.freeze<CreativeAssignmentCompilerPortV1>({
    compile(input) {
      const compiled = compiler.compile(input);
      if (compiled.code !== 'compiled') return compiled;
      const named = new Set(input.graph.operations.map(operation => operation.instanceId));
      const changed = memory.looksIn(input.sourceDocument).filter(look => named.has(look.operation.instanceId));
      if (changed.some(look => !keptLookFitsV1(look, input.graph, compiled.document.selection !== null, automatic))) return { code: 'refused', reason: 'unsupported' };
      const { document } = compiled, before = new Set(input.sourceDocument.layers.map(layer => layer.id));
      const made = new Map([...input.ownedIds.globalEffects,
        ...[...input.ownedIds.regionAdjustments, ...input.ownedIds.orderedAdjustments ?? []].flatMap(stage => stage.effects)].map(effect => [effect.instanceId, effect.effectId]));
      const nodes = new Map(document.layers.flatMap(layer => layer.effects.map(effect => [effect.id, effect] as const)));
      const placed = new Map(changed.flatMap(look => {
        const node = nodes.get(made.get(look.operation.instanceId) ?? '');
        if (!node || !nodes.has(look.effectId)) return [];
        const { selection: _selection, ...next } = structuredClone(node), { selection } = nodes.get(look.effectId)!, scale = look.edge / longEdge(input.sourceDocument);
        if (scale !== 1) scaleCreativeAssignmentNodeV1(next, scale);
        return [[look.effectId, { ...next, ...(selection ? { selection } : {}) }] as const];
      }));
      const moved = new Set([...placed.values()].map(node => node.id)), movedKeys = new Set([...moved].map(keptLookKeyV1));
      const free = memory.freeIn(input.sourceDocument), own = new Set(made.values());
      const layers = document.layers.flatMap((layer, index) => {
        const effects = layer.effects.filter(effect => !moved.has(effect.id)).map(effect => placed.get(effect.id) ?? effect);
        if (!effects.length && layer.effects.length && !before.has(layer.id)) return [];
        // In a layer of the person's only Ask's new effects are marked, so it stays theirs.
        const whole = !before.has(layer.id) || free.has(layer.id);
        return [effects.some(effect => own.has(effect.id)) ? withLayerFingerprintV1({ ...layer, effects }, index === 0 && layer.type === 'raster', id => whole || own.has(id)) : { ...layer, effects }];
      });
      const kept = new Set(layers.map(layer => layer.id));
      const touched = layers.filter(layer => layer.effects.some(effect => movedKeys.has(keptLookKeyV1(effect.id)))).map(layer => layer.id);
      const resourcePlan = Object.freeze(compiled.resourcePlan.filter(resource => kept.has(resource.targetLayerId)));
      asNew.set(resourcePlan, { compiled, places: JSON.stringify([...placed.keys()]) });
      return Object.freeze({ ...compiled, resourcePlan, proofStages: Object.freeze(compiled.proofStages.filter(stage => kept.has(stage.adjustmentLayerId))),
        affectedLayerIds: Object.freeze([...new Set([...touched, ...compiled.affectedLayerIds.filter(id => kept.has(id))])]),
        document: { ...document, layers } });
    },
    matchesPreparedGraph(preview, committed, remap) {
      const from = asNew.get(preview.resourcePlan), to = asNew.get(committed.resourcePlan);
      if (!from && !to) return compiler.matchesPreparedGraph(preview, committed, remap);
      return !!from && !!to && from.places === to.places && compiler.matchesPreparedGraph(from.compiled, to.compiled, remap);
    },
  });
}

/** One graph cannot sharpen and blur the same place. */
const CLASHES: Readonly<Partial<Record<CreativeAssignmentOperationV1['kind'], CreativeAssignmentOperationV1['kind']>>> = { sharpen: 'gaussian-blur', 'gaussian-blur': 'sharpen' };

/**
 * The graph a request is read against, with the kept looks it could mean in their slots. A look kept on the product
 * is read as a whole-photo one, as the automatic product mask always is; a marked area only sees the looks kept through it.
 * Of two looks one graph cannot hold together the older is left out, and any kind in `leaveOut`.
 */
export function graphWithKeptLooksV1(graph: CreativeAssignmentGraphV1, looks: readonly CreativePartnerKeptLookV1[],
  marked: Readonly<{ regionId: string; maskDigest: string }> | null, leaveOut: readonly CreativeAssignmentOperationV1['kind'][] = []): CreativeAssignmentGraphV1 {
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
    const meant = marked ? look.area?.maskDigests.includes(marked.maskDigest) : !look.area || look.area.product;
    if (!meant || leaveOut.includes(look.operation.kind) || taken.has(look.operation.kind) || taken.has(CLASHES[look.operation.kind] ?? '') || held.has(look.operation.instanceId)) continue;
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

/** Adds operations in the order a graph lists them; in one kept in the order asked, a look asked for now comes last. */
function withOperations(graph: CreativeAssignmentGraphV1, shown: readonly CreativeAssignmentOperationV1[]): CreativeAssignmentGraphV1 {
  if (!shown.length) return graph;
  if (graph.operationOrder === 'request') return { ...graph, operations: [...graph.operations, ...shown] };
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

/**
 * The one place that decides whether a kept look a finished draft changes is changed where it is. By now the scope and
 * the order are known, whatever the draft was before, so every request and every follow-up passes here. A look that no
 * longer fits stays as it was kept, and the draft holds only what was asked on top of it: the kept part is taken off
 * again, so no value counts twice. `before` is the draft the request started from; a look it changed and that is now
 * gone was taken down to nothing, unless the request went back to what was there (`undone`). Null when what is left
 * cannot be laid on top, as less sharpening than was kept.
 */
export function settleMisplacedLooksV1<T extends Readonly<{ graph: CreativeAssignmentGraphV1; brief: CreativeAssignmentBriefV1 }>>(
  result: T, before: CreativeAssignmentGraphV1, looks: readonly CreativePartnerKeptLookV1[],
  staysBeside: (graph: CreativeAssignmentGraphV1, instanceId: string) => boolean, undone: boolean): T | null {
  const { graph } = result, named = new Map(looks.map(look => [look.operation.instanceId, look.operation]));
  const ids = new Set([...before.operations, ...graph.operations].map(operation => operation.instanceId));
  const onTop = (operation: CreativeAssignmentOperationV1, asked: 0 | 1): CreativeAssignmentOperationV1 | null | undefined => {
    const { instanceId, scope, ...value } = operation, fields = CREATIVE_ASSIGNMENT_AMOUNT_FIELDS_V1[operation.kind];
    const now = value as unknown as Readonly<Record<string, number>>, kept = named.get(instanceId) as unknown as Readonly<Record<string, number>>;
    const rest = Object.fromEntries(fields.map(field => [field, (now[field] ?? 0) * asked - (kept[field] ?? 0)]));
    if (fields.every(field => rest[field] === 0)) return undefined;
    const parsed = parseCreativeAssignmentOperationValueV1({ ...value, ...rest });
    let id = `beside-${instanceId}`;
    while (ids.has(id)) id = `beside-${id}`;
    ids.add(id);
    return parsed && { ...parsed, instanceId: id, scope: { ...scope } } as CreativeAssignmentOperationV1;
  };
  const replaced = new Map<CreativeAssignmentOperationV1, CreativeAssignmentOperationV1 | undefined>(), added: CreativeAssignmentOperationV1[] = [];
  for (const operation of graph.operations) {
    if (!named.has(operation.instanceId) || !staysBeside(graph, operation.instanceId)) continue;
    const rest = onTop(operation, 1);
    if (rest === null) return null;
    replaced.set(operation, rest);
  }
  const present = new Set(graph.operations.map(operation => operation.instanceId));
  if (!undone) for (const operation of before.operations) {
    if (!named.has(operation.instanceId) || present.has(operation.instanceId)) continue;
    const rest = onTop(operation, 0);
    if (!rest) return null;
    added.push(rest);
  }
  if (!replaced.size && !added.length) return result;
  const operations = graph.operations.flatMap(operation => replaced.has(operation) ? replaced.get(operation) ?? [] : [operation]);
  const sameSlot = (a: Pick<CreativeAssignmentOperationV1, 'scope'>, b: Pick<CreativeAssignmentOperationV1, 'scope'>) => JSON.stringify(a.scope) === JSON.stringify(b.scope);
  const clauses = result.brief.clauses.map(clause => {
    const from = [...replaced].find(([operation, rest]) => rest && clause.operation?.kind === operation.kind && sameSlot(clause, operation))?.[1];
    if (!from) return clause;
    const { instanceId: _id, scope: _scope, ...operation } = from;
    return { ...clause, operation };
  });
  return { ...result, graph: withOperations({ ...graph, operations }, added), brief: { ...result.brief, clauses } };
}
