import { splitOpVersionedParams } from '@/engine/ops/registry';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { creativePartnerDocumentModelV1 } from '@/ui/canvas/agent/creativePartnerSelectionContext';
import { reviewedSelectionAlpha8DigestV1 } from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import { CREATIVE_ASSIGNMENT_AMOUNT_FIELDS_V1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { keptProductMaskIsUntouchedV1, layersAskMayChangeV1, readSavedLooksV1, withLayerFingerprintV1 } from '@/lib/automation/agent/creativePartner/keptLookMemory';
import { CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1 } from '@/lib/automation/agent/creativePartner/operationOrder';
import { creativeAssignmentFieldRangesV1, parseCreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import { scaleCreativeAssignmentNodeV1 } from '@/lib/automation/agent/creativePartner/documentUnits';
import { CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import type { CreativeAssignmentCompiledV1, CreativeAssignmentCompilerPortV1, CreativeAssignmentNativeIdsV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { CreativeAssignmentBriefV1, CreativeAssignmentGraphV1, CreativeAssignmentOperationV1, CreativeAssignmentRefusedV1, CreativeAssignmentRegionV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';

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
      // A look kept inside a selection stays as it is there: a later request gets a look of its own beside it.
      const now = new Set(published.layers.flatMap(layer => layer.effects.filter(effect => !effect.area).map(effect => effect.id)));
      looks = own(prior).filter(look => now.has(look.effectId));
      left = new Map(published.layers.filter(layer => free.has(layer.id) || !before.has(layer.id)).map(layer => [layer.id, structuredClone(layer)]));
      answer = null;
    },
  });
}

type EffectIdV1 = CreativeAssignmentNativeIdsV1['globalEffects'][number];
const withEffectIds = (ids: CreativeAssignmentNativeIdsV1, idOf: (effect: EffectIdV1) => string): CreativeAssignmentNativeIdsV1 => {
  const effects = (made: readonly EffectIdV1[]) => made.map(effect => ({ ...effect, effectId: idOf(effect) }));
  return { ...ids, globalEffects: effects(ids.globalEffects), regionAdjustments: ids.regionAdjustments.map(stage => ({ ...stage, effects: effects(stage.effects) })),
    ...(ids.orderedAdjustments ? { orderedAdjustments: ids.orderedAdjustments.map(stage => ({ ...stage, effects: effects(stage.effects) })) } : {}) };
};
/** The ids of a draft's effects: one that changes a kept look keeps that look's id. */
export function idsInPlaceV1(ids: CreativeAssignmentNativeIdsV1, graph: CreativeAssignmentGraphV1, looks: readonly CreativePartnerKeptLookV1[]): CreativeAssignmentNativeIdsV1 {
  const now = new Map(graph.operations.flatMap(operation => {
    const look = looks.find(value => answersV1(operation, value));
    return look ? [[operation.instanceId, look.effectId] as const] : [];
  }));
  return now.size ? withEffectIds(ids, effect => now.get(effect.instanceId) ?? effect.effectId) : ids;
}
/** While a draft is compiled as if its looks were new, one that changes a kept look needs an id beside it. */
const asNewId = (effectId: string) => `${effectId}-new`;
const idsAsNew = (ids: CreativeAssignmentNativeIdsV1, inPlace: ReadonlySet<string>) =>
  withEffectIds(ids, ({ effectId }) => inPlace.has(effectId) ? asNewId(effectId) : effectId);
/** A document as text, whoever changed a look last: a value moved by hand leaves the fingerprint behind. */
export const keptLookModelV1 = (document: Document): string => creativePartnerDocumentModelV1({ ...document,
  layers: document.layers.map(layer => ({ ...layer, effects: layer.effects.map(({ asLeft: _asLeft, ...effect }) => effect) })) });

const FRAMING = new Set<string>(['crop', 'straighten', 'frame-subject', 'floor-shadow']);
/**
 * Whether operation `at` of a graph goes where that look is: over the whole photo, over the product Ask found by
 * itself, or over the very same marked area. A live selection narrows a whole-photo look, and a new frame cuts a mask
 * or comes before the look; neither says the same thing as the kept one, so the new look goes beside it.
 */
export function keptLookFitsV1(look: CreativePartnerKeptLookV1, graph: CreativeAssignmentGraphV1, at: number, selected: boolean,
  automatic: (region: CreativeAssignmentRegionV1) => boolean): boolean {
  const scope = graph.operations[at]?.scope;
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
  const made = graph.operations.filter(operation => CARRIED.has(operation.kind)).map((drafted): CreativePartnerKeptLookV1 => {
    const regionId = drafted.scope.kind === 'region' ? drafted.scope.regionId : null;
    const earlier = prior.find(look => answersV1(drafted, look));
    const operation = earlier ? { ...inPlaceV1(drafted, earlier), instanceId: earlier.operation.instanceId } : drafted;
    return { operation, effectId: native.get(drafted.instanceId) ?? '', edge: earlier?.edge ?? longEdge(source),
      area: regionId === null ? null : { product: graph.regions.some(region => region.regionId === regionId && automatic(region)), maskDigests: masks.filter(mask => mask.region.regionId === regionId).map(mask => mask.region.maskDigest) } };
  });
  const own = new Set(made.map(look => look.operation.instanceId));
  return Object.freeze([...prior.filter(look => !own.has(look.operation.instanceId)), ...made]);
}

/** The settings of `next` under the hidden rules `kept` was made with: changing a look moves its amounts, never the rule it is drawn by. */
const withRuleOf = (kept: AdjustmentNode, next: AdjustmentNode) => ({ ...splitOpVersionedParams(next.type, next.params).settings,
  ...splitOpVersionedParams(kept.type, kept.params).versioned }) as AdjustmentNode['params'];

/**
 * The one place a kept look is lent to a draft. A graph holds only what the draft adds (`settleKeptLooksV1` names the
 * look each part answers), so talk, steps and Undo know nothing of kept looks. Here the two are added up, compiled as if
 * the look were new, checked as such, and the effect is put in the kept one's place, so no layer moves or goes; a new
 * layer that leaves empty is not added. Every layer Ask wrote in then gets the fingerprint of what it holds.
 */
export function createCreativePartnerKeptLookCompilerV1(compiler: CreativeAssignmentCompilerPortV1,
  memory: Pick<ReturnType<typeof createCreativePartnerKeptLookMemoryV1>, 'looksIn' | 'freeIn'>, automatic: (region: CreativeAssignmentRegionV1) => boolean): CreativeAssignmentCompilerPortV1 {
  /** A compiled draft before its looks were put in place, and where they went. A copy of the draft keeps its resource plan. */
  const asNew = new WeakMap<object, Readonly<{ compiled: CreativeAssignmentCompiledV1; places: string; inPlace: ReadonlySet<string> }>>();
  return Object.freeze<CreativeAssignmentCompilerPortV1>({
    compile(input) {
      let misplaced = false;
      const looks = memory.looksIn(input.sourceDocument), changed: (readonly [CreativePartnerKeptLookV1, string])[] = [];
      const operations = input.graph.operations.map((operation, at) => {
        const look = looks.find(value => answersV1(operation, value));
        if (!look) return operation;
        if (!keptLookFitsV1(look, input.graph, at, input.anchorDocument.selection !== null, automatic)) misplaced = true;
        changed.push([look, operation.instanceId]);
        return inPlaceV1(operation, look);
      });
      if (misplaced) return { code: 'refused', reason: 'unsupported' };
      const inPlace = new Set(changed.map(([look]) => look.effectId)), ownedIds = idsAsNew(input.ownedIds, inPlace);
      const compiled = compiler.compile(changed.length ? { ...input, ownedIds, graph: { ...input.graph, operations } } : input);
      if (compiled.code !== 'compiled') return compiled;
      const { document } = compiled, before = new Set(input.sourceDocument.layers.map(layer => layer.id));
      const made = new Map([...ownedIds.globalEffects,
        ...[...ownedIds.regionAdjustments, ...ownedIds.orderedAdjustments ?? []].flatMap(stage => stage.effects)].map(effect => [effect.instanceId, effect.effectId]));
      const nodes = new Map(document.layers.flatMap(layer => layer.effects.map(effect => [effect.id, effect] as const)));
      const placed = new Map(changed.flatMap(([look, instanceId]) => {
        const node = nodes.get(made.get(instanceId) ?? '');
        if (!node || !nodes.has(look.effectId)) return [];
        const { selection: _selection, ...next } = structuredClone(node), kept = nodes.get(look.effectId)!, { selection } = kept, scale = look.edge / longEdge(input.sourceDocument);
        if (scale !== 1) scaleCreativeAssignmentNodeV1(next, scale);
        next.params = withRuleOf(kept, next);
        return [[look.effectId, { ...next, id: look.effectId, ...(selection ? { selection } : {}) }] as const];
      }));
      const moved = new Set([...placed.keys()].map(asNewId)), free = memory.freeIn(input.sourceDocument), own = new Set([...made.values(), ...placed.keys()]);
      const layers = document.layers.flatMap((layer, index) => {
        const effects = layer.effects.filter(effect => !moved.has(effect.id)).map(effect => placed.get(effect.id) ?? effect);
        if (!effects.length && layer.effects.length && !before.has(layer.id)) return [];
        // In a layer of the person's only Ask's new effects are marked, so it stays theirs.
        const whole = !before.has(layer.id) || free.has(layer.id);
        return [effects.some(effect => own.has(effect.id)) ? withLayerFingerprintV1({ ...layer, effects }, index === 0 && layer.type === 'raster', id => whole || own.has(id)) : { ...layer, effects }];
      });
      const kept = new Set(layers.map(layer => layer.id));
      const touched = layers.filter(layer => layer.effects.some(effect => placed.has(effect.id))).map(layer => layer.id);
      const resourcePlan = Object.freeze(compiled.resourcePlan.filter(resource => kept.has(resource.targetLayerId)));
      asNew.set(resourcePlan, { compiled, places: JSON.stringify([...placed.keys()]), inPlace });
      return Object.freeze({ ...compiled, resourcePlan, proofStages: Object.freeze(compiled.proofStages.filter(stage => kept.has(stage.adjustmentLayerId))),
        affectedLayerIds: Object.freeze([...new Set([...touched, ...compiled.affectedLayerIds.filter(id => kept.has(id))])]),
        affectedEffectIds: Object.freeze(compiled.affectedEffectIds.map(id => [...placed.keys()].find(kept => asNewId(kept) === id) ?? id)),
        document: { ...document, layers } });
    },
    matchesPreparedGraph(preview, committed, remap) {
      const from = asNew.get(preview.resourcePlan), to = asNew.get(committed.resourcePlan);
      if (!from && !to) return compiler.matchesPreparedGraph(preview, committed, remap);
      return !!from && !!to && from.places === to.places && compiler.matchesPreparedGraph(from.compiled, to.compiled,
        { from: idsAsNew(remap.from, from.inPlace), to: idsAsNew(remap.to, to.inPlace) });
    },
  });
}

type Amounts = Readonly<Record<string, number>>;
type Interpretation = CreativeAssignmentRefusedV1 | Readonly<{ code: 'interpreted'; graph: CreativeAssignmentGraphV1; brief: CreativeAssignmentBriefV1; submittedClauseIds: readonly string[] }>;
const sameScope = (a: CreativeAssignmentOperationV1['scope'], b: CreativeAssignmentOperationV1['scope']) =>
  a.kind === b.kind && (a.kind !== 'region' || b.kind === 'region' && a.regionId === b.regionId);

/**
 * How an operation says which kept look it changes: `more-<look>` adds to that look; the look's own id, used only for
 * less of it than was kept, stands for the whole of it. Any other id is a look of its own.
 */
const MORE = 'more-';
const answersV1 = (operation: CreativeAssignmentOperationV1, look: CreativePartnerKeptLookV1) =>
  operation.instanceId === look.operation.instanceId || operation.instanceId === MORE + look.operation.instanceId;

/** `operation` with `share` of the kept look's amounts added, held inside what the effect can do. Null when there is no such value. */
function withKeptAmounts(operation: CreativeAssignmentOperationV1, look: CreativePartnerKeptLookV1, share: 1 | -1): CreativeAssignmentOperationV1 | null {
  const { instanceId, scope, ...value } = operation, fields = CREATIVE_ASSIGNMENT_AMOUNT_FIELDS_V1[operation.kind];
  const now = value as unknown as Amounts, kept = look.operation as unknown as Amounts, ranges = creativeAssignmentFieldRangesV1('local')[operation.kind];
  const parsed = parseCreativeAssignmentOperationValueV1({ ...value, ...Object.fromEntries(fields.map(field => {
    const range = ranges?.find(([name]) => name === field), sum = (now[field] ?? 0) + share * (kept[field] ?? 0);
    return [field, share === 1 && range ? Math.min(range[2], Math.max(range[1], sum)) : sum];
  })) });
  return parsed && { ...parsed, instanceId, scope: { ...scope } } as CreativeAssignmentOperationV1;
}
/** What a kept look becomes under an operation that answers it. */
const inPlaceV1 = (operation: CreativeAssignmentOperationV1, look: CreativePartnerKeptLookV1): CreativeAssignmentOperationV1 =>
  operation.instanceId === look.operation.instanceId ? operation : withKeptAmounts(operation, look, 1) ?? operation;
/** A radius or a place cannot be added up, so the two must share it. */
const sameShape = (operation: CreativeAssignmentOperationV1, look: CreativePartnerKeptLookV1) => {
  const amounts = new Set<string>(CREATIVE_ASSIGNMENT_AMOUNT_FIELDS_V1[operation.kind]);
  const shape = ({ instanceId: _id, scope: _scope, ...value }: CreativeAssignmentOperationV1) =>
    JSON.stringify(Object.entries(value).filter(([field]) => !amounts.has(field)).sort(([a], [b]) => a < b ? -1 : 1));
  return shape(operation) === shape(look.operation);
};

/**
 * The one place that decides which kept look each part of a finished draft changes. By now its scope and order are
 * known, whatever it was before, so every request passes here. A part that goes exactly where a look of its kind was
 * kept changes that look, no further than the effect goes; any other lies on top. A look taken below its kept value
 * cannot be laid on top, so moving it is refused: null.
 */
export function settleKeptLooksV1<T extends Exclude<Interpretation, CreativeAssignmentRefusedV1>>(result: T, looks: readonly CreativePartnerKeptLookV1[],
  fits: (look: CreativePartnerKeptLookV1, graph: CreativeAssignmentGraphV1, at: number) => boolean): T | null {
  if (!looks.length) return result;
  const { graph } = result, ids = new Set(graph.operations.map(operation => operation.instanceId)), taken = new Set<string>();
  const changed = new Map<CreativeAssignmentOperationV1, CreativeAssignmentOperationV1 | null>();
  const alone = (look: string) => { let id = `beside-${look}`; while (ids.has(id)) id = `beside-${id}`; ids.add(id); return id; };
  for (const [at, operation] of graph.operations.entries()) {
    const whole = looks.find(look => look.operation.instanceId === operation.instanceId);
    if (whole) {
      if (fits(whole, graph, at)) continue;
      const rest = withKeptAmounts(operation, whole, -1);
      if (!rest) return null;
      changed.set(operation, hasAmount(rest) ? { ...rest, instanceId: alone(whole.operation.instanceId) } : null);
      continue;
    }
    // Newest first: of two kept looks of one kind, the one on top is the one a person means.
    const look = [...looks].reverse().find(value => value.operation.kind === operation.kind && !taken.has(value.effectId) && fits(value, graph, at));
    const sum = look && sameShape(operation, look) ? withKeptAmounts(operation, look, 1) : null, more = sum && look && withKeptAmounts(sum, look, -1);
    // At nothing the look would be gone, and at its limit unchanged; neither is anything to keep. What an Undo left at nothing goes with it.
    if (more && sum && look && hasAmount(sum) && (hasAmount(more) || !hasAmount(operation))) {
      taken.add(look.effectId);
      if (operation.instanceId !== MORE + look.operation.instanceId || JSON.stringify(more) !== JSON.stringify(operation)) changed.set(operation, { ...more, instanceId: MORE + look.operation.instanceId });
    } else if (operation.instanceId.startsWith(MORE)) changed.set(operation, { ...operation, instanceId: alone(operation.instanceId.slice(MORE.length)) });
  }
  if (!changed.size) return result;
  const operations = graph.operations.flatMap(operation => changed.has(operation) ? changed.get(operation) ?? [] : [operation]);
  const clauses = result.brief.clauses.flatMap(clause => {
    const to = clause.support !== 'executable' || !clause.operation ? undefined
      : [...changed].find(([operation]) => operation.kind === clause.operation!.kind && sameScope(clause.scope, operation.scope));
    if (!to) return [clause];
    if (!to[1]) return [];
    const { instanceId: _id, scope: _scope, ...operation } = to[1];
    return [{ ...clause, operation }];
  });
  const { operationOrder, ...rest } = graph;
  return { ...result, graph: { ...rest, operations, ...(operationOrder && operations.length ? { operationOrder } : {}) }, brief: { ...result.brief, clauses } };
}

/** One graph cannot sharpen and blur the same place. */
const CLASHES: Readonly<Partial<Record<CreativeAssignmentOperationV1['kind'], CreativeAssignmentOperationV1['kind']>>> = { sharpen: 'gaussian-blur', 'gaussian-blur': 'sharpen' };

/**
 * Reads a request on a photo with kept looks: asking again for one goes on from there, where a first request is
 * measured from the photo. The looks the draft says nothing of are shown to the reader and nobody else. What it adds
 * to one becomes a part of the draft like any other, and one it left alone goes back out, with whatever was said of its
 * kind before. Less of a look that cannot go below nothing (a sharpening) is the only one to keep the look's own id.
 * A request that takes a look away or to nothing, or cannot change it any further, is read as if nothing were kept.
 */
export function readWithKeptLooksV1<T extends Interpretation>(graph: CreativeAssignmentGraphV1, brief: CreativeAssignmentBriefV1, looks: readonly CreativePartnerKeptLookV1[],
  marked: Readonly<{ regionId: string; maskDigest: string }> | null, read: (graph: CreativeAssignmentGraphV1) => T): T {
  const scope = marked ? { kind: 'region' as const, regionId: marked.regionId } : { kind: 'whole-photo' as const };
  const lentWithout = (leaveOut?: string) => {
    const taken = new Set<string>(graph.operations.filter(operation => sameScope(operation.scope, scope)).map(operation => operation.kind));
    const lent = new Map<string, CreativePartnerKeptLookV1>();
    // Newest first: of two kept looks of one kind, the one on top is the one a person means.
    for (const look of [...looks].reverse()) {
      const { kind, instanceId } = look.operation;
      // One slot stays free for what is being asked.
      if (graph.operations.length + lent.size >= 7) break;
      if (kind === leaveOut || taken.has(kind) || taken.has(CLASHES[kind] ?? '') || !(marked ? look.area?.maskDigests.includes(marked.maskDigest) : !look.area || look.area.product)) continue;
      taken.add(kind); lent.set(instanceId, look);
    }
    return lent;
  };
  const attempt = (lent: ReadonlyMap<string, CreativePartnerKeptLookV1>): T | null => {
    // Each operation gets a scope of its own: a graph that shares one object is refused.
    const result = lent.size ? read(withOperations(graph, [...lent.values()].map(look => ({ ...look.operation, scope: { ...scope } })))) : null;
    if (result?.code !== 'interpreted') return null;
    const submitted = new Set(result.submittedClauseIds), alone = new Set<string>(), added = new Map<string, CreativeAssignmentOperationV1>();
    for (const [id, look] of lent) {
      const { kind } = look.operation, now = result.graph.operations.find(operation => operation.instanceId === id);
      if (!now || !hasAmount(now)) return null;
      const more = withKeptAmounts(now, look, -1), asked = result.brief.clauses.some(clause => submitted.has(clause.clauseId) && clause.operation?.kind === kind && sameScope(clause.scope, scope));
      if (more && !hasAmount(more)) { if (asked) return null; alone.add(kind); } else added.set(id, more ? { ...more, instanceId: MORE + id } : now);
    }
    const operations = result.graph.operations.flatMap(operation => added.get(operation.instanceId) ?? (lent.has(operation.instanceId) ? [] : [operation]));
    const values = new Map<string, CreativeAssignmentOperationV1>([...added.values()].map(operation => [operation.kind, operation]));
    const clauses = result.brief.clauses.flatMap(clause => {
      if (!clause.operation || !sameScope(clause.scope, scope)) return [clause];
      if (alone.has(clause.operation.kind)) return brief.clauses.filter(value => value.clauseId === clause.clauseId);
      const value = clause.support === 'executable' ? values.get(clause.operation.kind) : undefined;
      if (!value) return [clause];
      const { instanceId: _id, scope: _scope, ...operation } = value;
      return [{ ...clause, operation }];
    });
    const { operationOrder, ...rest } = result.graph;
    return { ...result, graph: { ...rest, operations, ...(operationOrder && (operations.length > 1 || graph.operationOrder) ? { operationOrder } : {}) },
      brief: { ...result.brief, clauses } };
  };
  const lent = lentWithout();
  // Asking for a blur leaves a kept sharpening out, and the other way round.
  return attempt(lent) ?? [...lent.values()].map(look => look.operation.kind).filter(kind => kind in CLASHES).map(kind => attempt(lentWithout(kind))).find(result => result) ?? read(graph);
}

/** Going back to a step restores its values; whether each adds to a kept look or stands for it is restored with them. */
export function withStepIdsV1<T extends Interpretation>(result: T, step: CreativeAssignmentGraphV1): T {
  if (result.code !== 'interpreted') return result;
  const operations = result.graph.operations.map(operation => {
    const then = step.operations.find(value => value.kind === operation.kind && sameScope(value.scope, operation.scope));
    return then && then.instanceId !== operation.instanceId ? { ...operation, instanceId: then.instanceId } : operation;
  });
  return new Set(operations.map(operation => operation.instanceId)).size === operations.length
    ? { ...result, graph: { ...result.graph, operations } } : result;
}

/**
 * `graph` with a kept look that `like` holds less of and it does not mention, as it was kept and where `like` has it:
 * what is compared with `like` must say the same looks. A graph without room for it stays as it is.
 */
export function graphBeforeKeptLooksV1(graph: CreativeAssignmentGraphV1, like: CreativeAssignmentGraphV1,
  looks: readonly CreativePartnerKeptLookV1[]): CreativeAssignmentGraphV1 {
  const missing = like.operations.flatMap(operation => {
    const look = looks.find(value => value.operation.instanceId === operation.instanceId);
    return look && !graph.operations.some(value => value.instanceId === operation.instanceId || value.kind === operation.kind && sameScope(value.scope, operation.scope))
      ? [{ ...look.operation, scope: { ...operation.scope } }] : [];
  });
  const areas = like.regions.filter(region => !graph.regions.some(value => value.regionId === region.regionId)
    && missing.some(operation => operation.scope.kind === 'region' && operation.scope.regionId === region.regionId));
  if (graph.operations.length + missing.length > 8 || graph.regions.length + areas.length > 3) return graph;
  return withOperations(areas.length ? { ...graph, regions: [...graph.regions, ...areas] } : graph, missing);
}

/** Adds operations in the order a graph lists them; in one kept in the order asked, a look asked for now comes last. */
function withOperations(graph: CreativeAssignmentGraphV1, shown: readonly CreativeAssignmentOperationV1[]): CreativeAssignmentGraphV1 {
  if (!shown.length) return graph;
  const operations = [...graph.operations, ...shown], order = CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1;
  if (graph.operationOrder === 'request') return { ...graph, operations };
  const rank = (operation: CreativeAssignmentOperationV1) => operation.scope.kind === 'whole-photo' ? -1
    : graph.regions.findIndex(region => operation.scope.kind === 'region' && region.regionId === operation.scope.regionId);
  return { ...graph, operations: operations.sort((a, b) => rank(a) - rank(b) || order.indexOf(a.kind) - order.indexOf(b.kind)) };
}
