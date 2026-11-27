import { parseLayerProgram } from '@/lib/automation/generalImage/layerProgramContract';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from '@/lib/automation/generalImage/layerProgramCopy';
import type { Layer, LayerProgram, MatteExpr, NamedPartQuery, PartAtlas, PartRef } from '@/lib/automation/generalImage/layerProgramTypes';
import { mapMattePartRefs } from '@/lib/automation/generalImage/matteExpr';
import { groundingNoun, hasGroundingAttributes, parseGroundingAttributes } from '@/lib/automation/generalImage/groundingConfirmation';

const comparableWords = (text: string) => (text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(' ');

/** The current scene's reliable product mask establishes a whole-product target for an unqualified exposure request. */
export function confirmedRecipeGrounding(program: LayerProgram, atlas: PartAtlas, goal: string): ReadonlyMap<string, PartRef> {
  const confirmed = new Map<string, PartRef>();
  const noun = groundingNoun(goal);
  if (noun !== 'product' || hasGroundingAttributes(parseGroundingAttributes({ noun, goal }))) return confirmed;
  for (const layer of [...program.pre, ...program.post]) {
    if (layer.kind !== 'adjust' || layer.node.type !== 'exposure' || !('part' in layer.where)) continue;
    const part = atlas.getPartMeta?.(layer.where);
    if (part?.kind === 'product' && part.reliable && atlas.isReliable(layer.where)) confirmed.set(layer.id, layer.where);
  }
  return confirmed;
}

/** Binds reusable operations to the current request before they can enter a model turn. */
export function projectRememberedLayerProgram(program: LayerProgram, taskId: string, goal: string): LayerProgram | null {
  const layers = [...program.pre, ...program.post];
  const layerIds = new Map(layers.map((layer, index) => [layer.id, `remembered-layer-${index + 1}`]));
  if (layers.some(layer => layer.kind === 'patch' && (
    'asset' in layer.source || 'generative' in layer.source || (layer.over !== undefined && !layerIds.has(layer.over))
  ))) return null;

  const partIds = new Map(program.queries.map((entry, index) => [entry.id, `remembered-part-${index + 1}`]));
  const mapPart = (ref: PartRef): PartRef => {
    const bound = 'part' in ref ? partIds.get(ref.part) : undefined;
    return bound ? { part: bound } : ref;
  };
  const mapMatte = (expr: MatteExpr) => mapMattePartRefs(expr, mapPart);

  const currentPhrase = ` ${comparableWords(goal)} `;
  const queries: NamedPartQuery[] = [];
  for (const { id, query } of program.queries) {
    const boundId = partIds.get(id)!;
    if (query.kind === 'find') {
      const noun = comparableWords(query.noun);
      if (!noun || !currentPhrase.includes(` ${noun} `)) return null;
      queries.push({
        id: boundId,
        query: { kind: 'find', noun, count: query.count, ...(query.within ? { within: mapPart(query.within) } : {}) },
      });
    } else if (query.kind === 'auto-hardware' || query.kind === 'interior-holes') {
      queries.push({ id: boundId, query: { kind: query.kind, inside: mapPart(query.inside) } });
    } else if (query.kind === 'auto-people') {
      queries.push({ id: boundId, query });
    } else {
      return null;
    }
  }

  const mapLayer = (layer: Layer): Layer => ({
    ...layer,
    id: layerIds.get(layer.id)!,
    where: mapMatte(layer.where),
    ...(layer.protect ? { protect: mapMatte(layer.protect) } : {}),
    ...(layer.kind === 'patch' && layer.over ? { over: layerIds.get(layer.over)! } : {}),
  });
  return parseLayerProgram({
    programId: taskId,
    sourceSha256: program.sourceSha256,
    steerEpoch: program.steerEpoch,
    queries,
    pre: program.pre.map(mapLayer),
    reframe: program.reframe?.kind === 'frame' && program.reframe.subject
      ? { ...program.reframe, subject: mapMatte(program.reframe.subject) }
      : program.reframe,
    post: program.post.map(mapLayer),
    intent: program.intent.map((intent, index) => ({
      id: `remembered-intent-${index + 1}`,
      layerId: layerIds.get(intent.layerId) ?? 'reframe',
      say: intent.say.trim() || goal.trim() || COPY.rememberedStep(index + 1),
    })),
    attempts: [],
  });
}
