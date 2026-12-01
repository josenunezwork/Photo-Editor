import { compositeDetailTransferPatch } from './detailTransfer';
import { compositeMatteEdge, estimateMatteEdge } from './matteEdge';
import { exactMatteScope, groundedMarkWriteScope, limitWriteAlpha } from './matteWriteScope';
import { detectRecolorHardware } from './recolorMaterial';
import { recolorDiffuseSurface, type PhysicalRecolorOptions } from './recolorPhysics';
import type { Layer, LayerProgram, MatteExpr, MatteWriteScope, PartAtlas, PartRef, Raster, RgbCrop, Source } from './layerProgramTypes';
import { normalizeRecolorSubject, readRecolorRequest, type RecolorTarget } from './targetColorResolver';

const HARDWARE_LABEL = /\b(?:handles?|locks?|hinges?|latches?|fasteners?|screws?|knobs?|trim)\b/iu;

export interface RecolorLayerSettings extends PhysicalRecolorOptions {
  readonly refineEdge: boolean;
}

function positiveTargets(where: MatteExpr): readonly PartRef[] {
  if ('part' in where || 'pick' in where) return [where];
  if ('union' in where) return where.union.flatMap(positiveTargets);
  if ('intersect' in where) return where.intersect.flatMap(positiveTargets);
  if ('minus' in where) return positiveTargets(where.minus[0]);
  return [];
}

function namesForTarget(ref: PartRef, atlas: PartAtlas): readonly string[] {
  if (!atlas.isReliable(ref)) return [];
  const meta = atlas.getPartMeta?.(ref);
  return ['part' in ref ? ref.part : `pick ${ref.pick}`, meta?.id, meta?.label]
    .filter((name): name is string => Boolean(name)).map(normalizeRecolorSubject);
}

/** Bind compound instructions only when every recolour layer and clause can be accounted for. */
export function resolveProgramRecolorTargets(
  program: Pick<LayerProgram, 'pre' | 'post'>,
  atlas: PartAtlas,
  goalForLayer: (layerId: string) => string | undefined,
): ReadonlyMap<string, RecolorTarget> {
  const layersByGoal = new Map<string, Layer[]>();
  for (const layer of [...program.pre, ...program.post]) {
    if (layer.kind !== 'patch' || !('op' in layer.source) || layer.source.op !== 'recolor-surface') continue;
    const goal = goalForLayer(layer.id);
    if (!goal) continue;
    const siblings = layersByGoal.get(goal);
    if (siblings) siblings.push(layer);
    else layersByGoal.set(goal, [layer]);
  }

  const targets = new Map<string, RecolorTarget>();
  for (const [goal, layers] of layersByGoal) {
    const request = readRecolorRequest(goal);
    if (!request) continue;
    if (request.shared) {
      for (const layer of layers) targets.set(layer.id, request.shared);
      continue;
    }
    const { clauses } = request;
    if (clauses.length < 2 || clauses.some(clause => !clause.target)) continue;
    const bindings = layers.map(layer => {
      const refs = positiveTargets(layer.where);
      const matches = refs.map(ref => {
        const names = namesForTarget(ref, atlas);
        const matching = clauses.filter(clause => names.includes(clause.subject));
        return matching.length === 1 ? matching[0] : undefined;
      });
      const first = matches[0];
      return first && matches.every(match => match === first) ? first : undefined;
    });
    if (bindings.some(binding => !binding) || new Set(bindings).size !== clauses.length) continue;
    for (const [index, layer] of layers.entries()) targets.set(layer.id, bindings[index]!.target!);
  }
  return targets;
}

export function physicalRecolorSettings(source: Source, swatch: RecolorTarget | null, hasEdge: boolean): RecolorLayerSettings | null {
  if (!swatch || !('op' in source) || source.op !== 'recolor-surface') return null;
  const params = (source.params ?? {}) as Readonly<Record<string, unknown>>;
  return {
    target: swatch.rgb,
    finish: swatch.finish,
    strength: typeof params.strength === 'number' && Number.isFinite(params.strength) ? params.strength : 1,
    protectHardware: params.protectHardware !== false,
    refineEdge: hasEdge && params.unmixEdges !== false,
  };
}

/** Grounded people, labels, and fittings stay byte-identical across both raster grids. */
export function physicalRecolorWriteScope(
  layer: Layer, atlas: PartAtlas, protectHardware: boolean, previous?: MatteWriteScope,
): MatteWriteScope | undefined {
  const targeted = new Set(positiveTargets(layer.where).map(ref =>
    atlas.getPartMeta?.(ref)?.id ?? ('part' in ref ? ref.part : undefined)));
  const protectedParts = (atlas.listPartMeta?.() ?? []).filter(part => part.reliable && !targeted.has(part.id) &&
    (['person', 'occluder', 'glass-pane', 'label', 'logo', 'mark', 'text'].includes(part.kind)
      || (protectHardware && (part.kind === 'hardware' || part.kind === 'product-subpart' && HARDWARE_LABEL.test(part.label)))));
  // Resolve each exclusion on its own native tile. A working-grid union can
  // have a nonempty bounding box that overlooks a thin part only seen natively.
  const exclusions = (expr: MatteExpr): readonly MatteWriteScope[] =>
    'union' in expr ? expr.union.flatMap(exclusions) : [exactMatteScope(expr, atlas, true)];
  const scopes = [
    ...(previous ? [previous] : []),
    ...protectedParts.map(part => exactMatteScope({ part: part.id }, atlas, true)),
    ...(layer.protect ? exclusions(layer.protect) : []),
  ];
  const exact = groundedMarkWriteScope(layer.where, undefined, atlas, true);
  return exact ? (...args) => scopes.reduce((limit, scope) => limitWriteAlpha(limit, scope(...args)), exact(...args)) : previous;
}

export function renderPhysicalRecolor(
  destination: Raster, crop: RgbCrop, alpha: Uint8Array, settings: RecolorLayerSettings,
) {
  const keep = settings.protectHardware ? detectRecolorHardware(crop, alpha) : null;
  const allowed = keep ? alpha.map((value, i) => keep[i] ? 0 : value) : alpha;
  // Fit inside the approved contour. A zero weight is never eligible, even if the
  // colour on the other side looks like the same material.
  const fitted = settings.refineEdge ? estimateMatteEdge(crop, allowed, allowed, false, true) : null;
  const solverAlpha = fitted ? allowed.map((value, i) => fitted.fitted[i] && !fitted.fraction[i] ? 0
    : fitted.separated[i] ? 255 : value) : allowed;
  const patch = recolorDiffuseSurface(fitted?.foreground ?? crop, solverAlpha, settings, keep);
  if (fitted && patch.data !== crop.data && patch.data !== fitted.foreground.data) {
    for (let i = 0; i < alpha.length; i++) {
      if (!fitted.separated[i] || !allowed[i]) continue;
      compositeMatteEdge(crop.data, fitted.foreground.data, patch.data, patch.data, i * 4, fitted.fraction[i]! / 255);
    }
  }
  const writes = solverAlpha.map(value => value ? 255 : 0);
  const composited = compositeDetailTransferPatch({
    destination, roi: crop.roi, alpha: writes, band: null, patch, workingSource: null, detail: 'none',
  });
  return { raster: composited.raster, changedPixels: composited.changedPixels, patch, alpha: writes, allowed };
}
