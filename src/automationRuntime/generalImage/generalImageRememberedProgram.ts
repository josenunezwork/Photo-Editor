import { layerProgramCarriesRect, parseLayerProgram } from '@/lib/automation/generalImage/layerProgramContract';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from '@/lib/automation/generalImage/layerProgramCopy';
import type { Layer, LayerProgram, MatteExpr, NamedPartQuery, PartAtlas, PartRef } from '@/lib/automation/generalImage/layerProgramTypes';
import { mapMattePartRefs } from '@/lib/automation/generalImage/matteExpr';

const comparableWords = (text: string) => (text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(' ');

function requestedWholeProductExposure(goal: string): number | null {
  const request = /^(?:please\s+)?(brighten|darken)\s+(?:the\s+)?(?:(?:entire|whole)\s+)?product\s+by\s+([+-]?\d+(?:\.\d+)?)\s*ev\b(.*)$/isu.exec(goal.trim());
  if (!request) return null;
  const action = request[1]!.toLowerCase();
  const amount = request[2]!;
  const exposure = Number(amount);
  if (!Number.isFinite(exposure) || exposure === 0
    || (action === 'brighten' ? exposure < 0 : amount.startsWith('+'))) return null;

  // Other instructions need grounding unless they describe the exposure node or preserve pixels outside its matte.
  const constraints = request[3]!.trim().replace(/^[.,;]\s*/u, '').replace(/[.!?]+$/u, '').trim();
  const implementation = /^use\s+(?:an?\s+)?(?:(?:editable|non[- ]destructive)\s+)?exposure\s+(?:layer|adjustment(?:\s+layer)?)$/iu;
  const preservation = /^(?:keep|leave)\s+(?:the\s+)?(?:backdrop|background|(?:rest|remainder)\s+of\s+(?:the\s+)?(?:photo|image))\s+(?:unchanged|untouched|intact)$/iu;
  if (constraints && !constraints.split(/\s*(?:[.;,](?:\s*and\b)?|\band\b)\s*/iu)
    .every(clause => implementation.test(clause) || preservation.test(clause))) return null;
  return action === 'darken' ? -Math.abs(exposure) : exposure;
}

/** The current scene's reliable product mask establishes a whole-product target for an unqualified exposure request. */
export function confirmedRecipeGrounding(program: LayerProgram, atlas: PartAtlas, goal: string): ReadonlyMap<string, PartRef> {
  const confirmed = new Map<string, PartRef>();
  const exposure = requestedWholeProductExposure(goal);
  const [layer, ...additionalLayers] = [...program.pre, ...program.post];
  if (exposure === null || additionalLayers.length || program.reframe !== null || layer?.kind !== 'adjust'
    || layer.node.type !== 'exposure' || layer.node.params.exposure !== exposure
    || !('part' in layer.where) || !['product', 'subject', 'foreground'].includes(layer.where.part)) return confirmed;
  const part = atlas.getPartMeta?.(layer.where);
  if (part?.kind === 'product' && part.reliable && atlas.isReliable(layer.where)) confirmed.set(layer.id, layer.where);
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
      say: COPY.rememberedStep(index + 1),
    })),
    attempts: [],
  }, { allowRect: layerProgramCarriesRect(program) });
}
