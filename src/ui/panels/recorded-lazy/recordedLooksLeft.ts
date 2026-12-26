/**
 * The looks a person puts on the photo while recording, as they were left. However often one is tuned, weakened, switched
 * off and on or moved over another, it is repeated once, as it is seen when recording stops, and one that is not seen any
 * more is not repeated. A Look that comes with the app stays one step that fits itself to every photo, with what the
 * person changed about it. Read from the layers before and after each command, so it does not matter which slider, menu
 * or key changed them.
 */

import { BUILTIN_LOOK_REVISION, getPreset, instantiateOpPresetNodes, loadCustomPresets, OP_PRESETS, opPresetInstanceKey } from '@/engine/ops/presets';
import { historyRecordedWitnessV1, readHistoryRecipeMintWitnessV1, readHistoryRecordedPayloadV1 } from '@/lib/automation/recipe/historyRecipeMintWitness';
import type { HistoryRecipeRangeV1 } from '@/lib/automation/recipe/historyRecipeRecorder';
import { LOOK_AREA_LAYER_RULES } from '@/lib/automation/recipe/lookArea';
import type { AutomationMintedStepParams } from '@/lib/automation/recipe/recipeTypes';
import type { RecordedLookLeftV1, RecordedLookPartV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { lookPlaceV1, type RecordedHandWorkV1, type RecordedLookPlaceV1, type RecordedLooksV1, type RecordedLookV1 } from '@/lib/automation/recorded/recordedFromHistory';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { Command } from '@/state/history';

import { isUnseen, type RecordedChangeV1 } from './recordedHandWork';

/** A Look that comes with the app, as it was when all of it was last its own. */
interface Worn {
  readonly presetId: string;
  nodes: readonly AdjustmentNode[];
  strength: number;
}

interface Look {
  /** The command that put it on; null when it was there before. */
  readonly put: number | null;
  /** The first command that touched it. */
  readonly turn: number;
  /** Whether the command that put it on says all there is to it. An automatic correction reads its settings from the one photo. */
  readonly isKnown: boolean;
  /** The Look it is a part of. */
  readonly worn: Worn | null;
  /** The last command that says all its settings; null when none does. */
  set: number | null;
  /** As it was last known; null once it was taken off. */
  node: AdjustmentNode | null;
  /** The photo when it got the area it has. */
  on: Document;
}

/** Below this no eye sees one strength from another. */
const FAINT = 1e-3;

const opacityOf = ({ opacity }: AdjustmentNode): number => opacity ?? 1;
/** What a look does, however strong and wherever. */
const settingsOf = ({ params, type }: AdjustmentNode): string => JSON.stringify([type, params]);
const areaOf = ({ area }: AdjustmentNode): string => JSON.stringify(area ?? null);

const looksOn = ({ layers }: Document) => new Map(layers.flatMap((layer) => layer.effects.map((node) => [node.id, { layer, node }] as const)));

/** What a layer does to the picture beside its looks. The eye of an adjustment layer is read when recording stops. */
function layerSettings(layer: Layer): string {
  const keys = (Object.keys(LOOK_AREA_LAYER_RULES) as (keyof Layer)[])
    .filter((key) => key !== 'effects' && LOOK_AREA_LAYER_RULES[key] !== 'harmless' && !(key === 'visible' && layer.type === 'adjustment'));
  return JSON.stringify(keys.map((key) => layer[key] ?? null));
}

/** Those that lie over others than they did. */
function restacked(was: readonly string[], is: readonly string[]): string[] {
  const before = was.filter((id) => is.includes(id)), after = is.filter((id) => was.includes(id));
  return after.filter((id, at) => {
    const under = before.slice(0, before.indexOf(id));
    return under.length !== at || under.some((other) => after.indexOf(other) > at);
  });
}

interface Touched {
  /** The looks put on, by the layer they are on, the lowest first. */
  readonly added: readonly (readonly AdjustmentNode[])[];
  readonly changed: readonly AdjustmentNode[];
  readonly gone: readonly string[];
  /** Over other looks than before, or on another layer. */
  readonly moved: readonly string[];
  /** On an adjustment layer whose own settings changed. */
  readonly styled: readonly string[];
}

/** What a command did to the looks; null when it did more to the photo than that. */
function looksTouchedBy({ after, before }: RecordedChangeV1): Touched | null {
  if (after.width !== before.width || after.height !== before.height) return null;
  const isOver = ({ type }: Layer) => type === 'adjustment';
  const was = new Map(before.layers.map((layer) => [layer.id, layer])), idsOf = (layers: readonly Layer[]) => layers.map(({ id }) => id);
  // What a group does to the looks in it is judged when recording stops (`lookPlaceV1`); one that takes in the photo changes the photo's own layer.
  const under = (layers: readonly Layer[]) => layers.filter((layer) => !isOver(layer) && layer.type !== 'group');
  const isRestyled = (layer: Layer) => { const old = was.get(layer.id); return old !== undefined && old !== layer && layerSettings(old) !== layerSettings(layer); };
  if (idsOf(under(before.layers)).join() !== idsOf(under(after.layers)).join() || under(after.layers).some(isRestyled)) return null;
  // An adjustment layer taken past the photo's own layer changes more or less of the picture.
  const underOf = (layers: readonly Layer[], id: string) => under(layers.slice(0, layers.findIndex((layer) => layer.id === id))).length;
  if (after.layers.some((layer) => isOver(layer) && was.has(layer.id) && underOf(before.layers, layer.id) !== underOf(after.layers, layer.id))) return null;

  const old = looksOn(before), now = looksOn(after);
  const movedLayers = new Set(restacked(idsOf(before.layers.filter(isOver)), idsOf(after.layers.filter(isOver))));
  const common = [...now].filter(([id]) => old.has(id));
  const movedOnLayer = new Set(after.layers.flatMap((layer) => {
    const own = was.get(layer.id);
    return own && own.effects !== layer.effects ? restacked(own.effects.map(({ id }) => id), layer.effects.map(({ id }) => id)) : [];
  }));
  const isSame = (a: AdjustmentNode, b: AdjustmentNode) => a === b || (a.enabled === b.enabled && opacityOf(a) === opacityOf(b) && settingsOf(a) === settingsOf(b) && areaOf(a) === areaOf(b));
  return {
    added: after.layers.map(({ effects }) => effects.filter(({ id }) => !old.has(id))).filter((nodes) => nodes.length > 0),
    changed: common.filter(([id, { node }]) => !isSame(node, old.get(id)!.node)).map(([, { node }]) => node),
    gone: [...old.keys()].filter((id) => !now.has(id)),
    moved: common.filter(([id, { layer }]) => layer.id !== old.get(id)!.layer.id || movedLayers.has(layer.id) || movedOnLayer.has(id)).map(([id]) => id),
    styled: after.layers.filter((layer) => isOver(layer) && isRestyled(layer)).flatMap(({ effects }) => effects.map(({ id }) => id)),
  };
}

/** The Look, one of the app's or a saved one, that a command just put on as these `nodes`. */
function wornOf(nodes: readonly AdjustmentNode[], { after, before }: RecordedChangeV1): Worn | null {
  if (nodes.some(({ area, id }) => area || !id.startsWith('node-preset-'))) return null;
  const presets = [...OP_PRESETS, ...loadCustomPresets()].filter((preset) => preset.nodes.length === nodes.length);
  const layerIds = new Set([after.activeLayerId, before.activeLayerId, ...before.layers.map(({ id }) => id)].filter((id) => id !== null));
  // The parts are named after the photo's revision when the Look was put on, which taps on its strength have since moved on from.
  for (let revision = after.revision - 1; revision >= before.revision; revision -= 1) for (const layerId of layerIds) for (const preset of presets) {
    const made = instantiateOpPresetNodes(preset, opPresetInstanceKey(after.id, revision, layerId, preset.id));
    // Fitting a part to the photo can make it weaker, never stronger, so the strongest one shows how strong the Look is.
    if (made.every(({ id }, at) => id === nodes[at]!.id)) return { presetId: preset.id, nodes, strength: Math.max(...nodes.map((node, at) => opacityOf(node) / opacityOf(made[at]!))) };
  }
  return null;
}

/** How much stronger or weaker all of these are than they were; null when anything else about them changed. */
function shareOf(now: readonly AdjustmentNode[], was: readonly AdjustmentNode[]): number | null {
  const most = was.reduce((best, node, at) => (opacityOf(node) > opacityOf(was[best]!) ? at : best), 0);
  const share = opacityOf(now[most]!) / opacityOf(was[most]!);
  return share > 0 && Number.isFinite(share)
    && now.every((node, at) => settingsOf(node) === settingsOf(was[at]!) && Math.abs(opacityOf(node) - opacityOf(was[at]!) * share) < FAINT) ? share : null;
}

/** What a person changed about a part of a Look; undefined when nothing, and `false` when it cannot be said. */
function partLeft(at: number, now: AdjustmentNode, was: AdjustmentNode): RecordedLookPartV1 | undefined | false {
  if (now.type !== was.type || Object.keys(was.params).some((key) => !(key in now.params))) return false;
  const params = Object.fromEntries(Object.entries(now.params).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(was.params[key])));
  const isFaded = Math.abs(opacityOf(now) - opacityOf(was)) >= FAINT;
  if (Object.keys(params).length === 0 && !isFaded) return undefined;
  return { at, node: { type: now.type, params, ...(isFaded ? { opacity: opacityOf(now) } : {}) } };
}

interface Left extends RecordedLookV1 {
  /** The looks it speaks for. */
  readonly ids: readonly string[];
  readonly turn: number;
}

/**
 * The turn of each look, the lowest first, so that they are drawn as they lie. One made in an area takes its turn on the
 * photo that area was made on, before the crops that came after it; the others go along with those around them.
 */
function turnsOf(looks: readonly Left[], crops: readonly number[]): number[] {
  const frames = looks.map(({ area, turn }) => { const index = area.kind === 'area' ? area.entryIndex : turn; return crops.filter((crop) => crop < index).length; });
  const isFree = (at: number) => looks[at]!.area.kind !== 'area';
  for (let at = frames.length - 2; at >= 0; at -= 1) if (isFree(at)) frames[at] = Math.min(frames[at]!, frames[at + 1]!);
  for (let at = 1; at < frames.length; at += 1) if (isFree(at)) frames[at] = Math.max(frames[at]!, frames[at - 1]!);
  const turns = looks.map(({ turn }, at) => Math.min(Math.max(turn, (crops[frames[at]! - 1] ?? -1) + 1), crops[frames[at]!] ?? Infinity));
  for (const frame of new Set(frames)) {
    const here = frames.flatMap((other, at) => (other === frame ? [at] : [])), inOrder = here.map((at) => turns[at]!).sort((a, b) => a - b);
    here.forEach((at, place) => { turns[at] = inOrder[place]!; });
  }
  return turns;
}

/**
 * The looks that the commands of `range` left on the photo. `changes` holds the photo before and after each command, and
 * `shown` is the photo as it is now. Undefined when a command is not known; each look then repeats as its last command
 * left it.
 */
export function recordedLooksLeftV1(entries: readonly Command[], { endIndex, startIndex }: HistoryRecipeRangeV1, changes: WeakMap<Command, RecordedChangeV1>,
  shown: Document, hands: RecordedHandWorkV1): RecordedLooksV1 | undefined {
  const looks = new Map<string, Look>(), crops: number[] = [];
  const by = new Map<number, Readonly<{ ids: ReadonlySet<string>; isSet: boolean; isStyled: boolean }>>();
  /** Set by a command that did more than that, which speaks for itself. */
  const lost = new Set<string>();
  for (let index = startIndex; index <= endIndex; index += 1) {
    const command = entries[index]!, change = changes.get(command);
    if (!change) return undefined;
    const minted = readHistoryRecipeMintWitnessV1(command.recipeMintWitness, command), key = minted?.lineage.supersedesKey;
    const isSet = minted?.step.type === 'minted-effect-add' || minted?.step.type === 'minted-adjustment-add';
    const kind = readHistoryRecordedPayloadV1(historyRecordedWitnessV1(command), command)?.payload.kind;
    if (kind === 'crop' || kind === 'resize-canvas' || minted?.step.type === 'resize-canvas') crops.push(index);
    const { after, before } = change, now = looksOn(after), old = looksOn(before);
    // What was merged or flattened is in the pixels now.
    const touched = hands.said.has(index) || hands.left.has(index) || command.rasterizedAdjustments ? null : looksTouchedBy(change);
    // Settings that no person gave it, such as an automatic correction's, belong to this photo.
    if (!touched || (!isSet && touched.changed.some((node) => settingsOf((looks.get(node.id)?.node ?? old.get(node.id)!.node)) !== settingsOf(node)))) {
      if (isSet && key) lost.add(key);
      continue;
    }

    const isSetNow = (id: string) => isSet && (key ? key === id : touched.changed.some((node) => node.id === id));
    const ids = new Set([...touched.added.flat().map(({ id }) => id), ...touched.changed.map(({ id }) => id), ...touched.gone, ...touched.moved, ...touched.styled,
      ...(isSet && key && now.has(key) ? [key] : [])]);
    /** A look that is set as well, because the one it was copied from is. */
    const isCopy = (node: AdjustmentNode) => !node.area
      && [...looks.values()].some((look) => look.set !== null && !look.worn && look.node && settingsOf(look.node) === settingsOf(node));
    /** The Look that another took the place of. A photo that never had it misses nothing. */
    let replaced: readonly string[] = [];
    for (const nodes of touched.added) {
      const worn = wornOf(nodes, change);
      if (worn) replaced = touched.gone;
      for (const node of nodes) {
        const isKnown = isSet || worn !== null || isCopy(node);
        looks.set(node.id, { put: index, turn: index, isKnown, worn, set: isKnown && !worn ? index : null, node, on: after });
      }
    }
    for (const id of ids) {
      const { layer, node } = now.get(id) ?? { layer: null, node: null }, was = old.get(id);
      const look = looks.get(id) ?? { put: null, turn: index, isKnown: false, worn: null, set: null, node, on: after };
      if (was && node && (areaOf(was.node) !== areaOf(node) || was.layer.id !== layer.id)) look.on = after;
      if (isSetNow(id)) look.set = index;
      look.node = node;
      looks.set(id, look);
    }
    for (const worn of new Set(touched.changed.flatMap(({ id }) => looks.get(id)!.worn ?? []))) {
      const parts = worn.nodes.flatMap(({ id }) => looks.get(id)!.node ?? []), share = parts.length === worn.nodes.length ? shareOf(parts, worn.nodes) : null;
      if (share !== null) Object.assign(worn, { nodes: parts, strength: worn.strength * share });
    }
    for (const id of replaced) ids.delete(id);
    if (ids.size > 0) by.set(index, { ids, isSet, isStyled: touched.styled.length > 0 });
  }

  const here = looksOn(shown), applied = entries.slice(0, endIndex + 1);
  const isSeen = (id: string): boolean => {
    const now = here.get(id);
    return now !== undefined && now.node.enabled && opacityOf(now.node) > 0 && !isUnseen(now.layer, shown);
  };
  /** The photo before a command that left alone what is selected. */
  const photoBefore = (entry: Command) => { const { after, before } = changes.get(entry) ?? {}; return before?.selection?.data === after?.selection?.data ? before : undefined; };
  const placeOf = (id: string): RecordedLookPlaceV1 => lookPlaceV1(looks.get(id)!.on, id, { document: shown, handWork: hands }, applied, photoBefore)
    ?? { area: { kind: 'inexact', why: 'layer' }, layers: [here.get(id)!.layer] };
  /** One Look with what is left of it. */
  const lookLeft = ({ nodes, presetId, strength }: Worn, first: string, layer: Layer): Left => {
    const ids = nodes.map(({ id }) => id), { put, turn } = looks.get(first)!, seen = ids.filter(isSeen), place = placeOf(first);
    const parts = nodes.map((was, at) => { const { node } = looks.get(was.id)!; return isSeen(was.id) ? node !== null && partLeft(at, node, was) : { at, node: null }; });
    const lying = layer.effects.map(({ id }) => id).filter(isSeen), isWhole = seen.every((id, at) => lying[lying.indexOf(first) + at] === id) && !parts.includes(false);
    const changed = parts.filter((part): part is RecordedLookPartV1 => Boolean(part));
    const look: RecordedLookLeftV1 = {
      ...(strength < 1 - FAINT / 2 ? { strength: Math.round(strength * 1e4) / 1e4 } : {}),
      ...(changed.length > 0 ? { parts: changed } : {}),
      ...(getPreset(presetId) ? { revision: BUILTIN_LOOK_REVISION } : {}),
    };
    return { ids, turn, historyIndex: put!, literal: { type: 'apply-look-preset', presetId }, ...(look.strength !== undefined || look.parts || look.revision !== undefined ? { look } : {}), ...place,
      ...(seen.some((id) => here.get(id)!.node.area) ? { area: { kind: 'inexact', why: 'mask' } } : isWhole ? {} : { area: { kind: 'inexact', why: 'layer' } }) };
  };
  const left: Left[] = [], spoken = new Map<string, Left>();
  for (const layer of shown.layers) for (const { id } of layer.effects) {
    const look = looks.get(id);
    if (!look?.node || lost.has(id) || spoken.has(id) || !isSeen(id)) continue;
    const { node, set, turn, worn } = look, isOver = layer.type === 'adjustment';
    if (!worn && set === null) continue;
    const step: Left = worn ? lookLeft(worn, id, layer) : { ids: [id], turn, historyIndex: set!, ...placeOf(id), literal: {
      type: isOver ? 'minted-adjustment-add' : 'minted-effect-add', op: node.type, scope: isOver ? 'document' : 'layer',
      params: node.params as unknown as AutomationMintedStepParams, opacityBps: Math.round(opacityOf(node) * 10_000),
    } };
    left.push(step);
    for (const own of step.ids) spoken.set(own, step);
  }

  const said = new Set<number>();
  for (const [index, { ids, isSet, isStyled }] of by) {
    const isSaid = (id: string): boolean => {
      const { isKnown, node, put } = looks.get(id)!, step = spoken.get(id);
      if (lost.has(id)) return false;
      if (step) return (put !== index || isKnown) && !(isStyled && step.area.kind === 'inexact');
      // Taken or switched off again: of what was put on while recording nothing is left. One that was there before is missed.
      return (node === null || (here.has(id) && !isSeen(id))) && (isSet || put !== null);
    };
    if ([...ids].every(isSaid)) said.add(index);
  }
  const steps = new Map<number, RecordedLookV1[]>(), turns = turnsOf(left, crops);
  left.forEach(({ ids: _ids, turn: _turn, ...step }, at) => { steps.set(turns[at]!, [...steps.get(turns[at]!) ?? [], step]); });
  return { steps, said };
}
