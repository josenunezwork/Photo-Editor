import type { Document } from '@/model/Document';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { Command, HistoryState } from '@/state/history';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { readHistoryRecipeMintTransitionV1 } from '@/lib/automation/recipe/historyRecipeMintWitness';
import type { CreativeAssignmentNativeIdsV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { CreativeAssignmentGraphV1, CreativeAssignmentOperationV1, CreativeAssignmentOperationValueV1, CreativeAssignmentSourceV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { parseCreativeAssignmentGraphV1, parseCreativeAssignmentSourceV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import { mapCreativeAssignmentTreatmentV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';

export type DemonstrationValueV1 = Extract<CreativeAssignmentOperationValueV1, { kind: 'exposure' | 'temperature' }>;
export type DemonstrationRefusalV1 = 'invalid-selection' | 'busy' | 'stale-source' | 'missing-provenance' | 'foreign-edit' | 'unsupported-span' | 'unsupported-value';
export type DemonstrationRefusedV1 = Readonly<{ code: 'refused'; reason: DemonstrationRefusalV1 }>;

/** Host-only live inputs. These references never enter the presentation DTO. */
export interface DemonstrationSourceSnapshotV1 {
  readonly document: Document;
  readonly history: HistoryState;
  readonly source: CreativeAssignmentSourceV1;
  readonly settled: boolean;
  readonly graph: CreativeAssignmentGraphV1;
  readonly ownedIds: CreativeAssignmentNativeIdsV1;
}
export interface DemonstrationSelectionV1 {
  readonly document: Document;
  readonly history: HistoryState;
  readonly source: CreativeAssignmentSourceV1;
  readonly commands: readonly Command[];
}
export interface DemonstrationClassifiedV1 {
  readonly code: 'classified';
  readonly source: CreativeAssignmentSourceV1;
  readonly instanceId: string;
  readonly scope: CreativeAssignmentOperationV1['scope'];
  readonly before: DemonstrationValueV1;
  readonly after: DemonstrationValueV1;
  readonly commandCount: number;
  readonly changed: boolean;
}

const budget = Object.freeze({ maxDepth: 20, maxNodes: 100_000, maxStringCodeUnits: 1_048_576, maxUtf8Bytes: 2_097_152 });
const canonical = (value: unknown): string => canonicalStableJson(value, budget);
const refuse = (reason: DemonstrationRefusalV1): DemonstrationRefusedV1 => Object.freeze({ code: 'refused', reason });

/** Called only in response to explicit history selection, never by a passive edit observer. */
export function selectDemonstrationSuffixV1(snapshot: DemonstrationSourceSnapshotV1, count: number): DemonstrationSelectionV1 | DemonstrationRefusedV1 {
  const source = parseCreativeAssignmentSourceV1(snapshot.source);
  if (!source || !Number.isSafeInteger(count) || count < 1 || count > 8 || count > snapshot.history.undoStack.length) return refuse('invalid-selection');
  if (!snapshot.settled || snapshot.history.redoStack.length !== 0) return refuse('busy');
  return Object.freeze({ document: snapshot.document, history: snapshot.history, source,
    commands: Object.freeze(snapshot.history.undoStack.slice(-count)) });
}

function nativeLocations(ids: CreativeAssignmentNativeIdsV1, instanceId: string): readonly Readonly<{ layerId: string; effectId: string }>[] {
  return [
    ...ids.globalEffects.filter(row => row.instanceId === instanceId).map(row => ({ layerId: ids.adjustmentLayerId ?? ids.baseLayerId, effectId: row.effectId })),
    ...ids.regionCarriers.flatMap(carrier => [...carrier.inheritedEffects, ...carrier.localEffects]
      .filter(row => row.instanceId === instanceId).map(row => ({ layerId: carrier.layerId, effectId: row.effectId }))),
  ];
}

function nodeAt(document: Document, layerId: string, effectId: string): AdjustmentNode | null {
  const layers = document.layers.filter(layer => layer.id === layerId);
  if (layers.length !== 1) return null;
  const nodes = layers[0].effects.filter(node => node.id === effectId);
  return nodes.length === 1 ? nodes[0] : null;
}

function valueOf(node: AdjustmentNode): DemonstrationValueV1 | null {
  let value: DemonstrationValueV1;
  if (node.type === 'exposure' && typeof node.params.exposure === 'number') {
    const integer = Math.round(node.params.exposure * 1000);
    if (integer / 1000 !== node.params.exposure) return null;
    value = { kind: 'exposure', exposureMilliEv: integer };
  } else if (node.type === 'color-temperature' && typeof node.params.temperature === 'number') {
    const integer = Math.round(node.params.temperature * 1000);
    if (integer / 1000 !== node.params.temperature) return null;
    value = { kind: 'temperature', temperaturePermille: integer, tintPermille: 0 };
  } else return null;
  const mapped = mapCreativeAssignmentTreatmentV1(value, node.id);
  // Reverse mapping accepts only values exactly reproduced by CP06. Rounding is never applied.
  return mapped && canonical(mapped.params) === canonical(node.params) && node.enabled && (node.opacity ?? 1) === 1
    ? Object.freeze(value) : null;
}

function structureWithoutValue(document: Document, layerId: string, effectId: string): string {
  const { revision: _revision, embeddedColorProfile: _profile, ...metadata } = document;
  return canonical({ ...metadata, layers: document.layers.map(layer => ({ ...layer,
    effects: layer.effects.map(node => layer.id === layerId && node.id === effectId ? { ...node, params: null } : node),
  })) });
}

/**
 * No command replay, pixel capture, graph mutation or authority minting. Even a trusted step
 * called operator-add-effect must prove that only an existing owned value actually changed.
 */
export function classifyDemonstrationSpanV1(selection: DemonstrationSelectionV1, current: DemonstrationSourceSnapshotV1): DemonstrationClassifiedV1 | DemonstrationRefusedV1 {
  try {
    if (!current.settled || current.history.redoStack.length !== 0) return refuse('busy');
    const source = parseCreativeAssignmentSourceV1(current.source);
    const graph = parseCreativeAssignmentGraphV1(current.graph);
    if (!source || !graph || selection.commands.length < 1 || selection.commands.length > 8) return refuse('invalid-selection');
    if ((current.ownedIds.strategy !== 'raster-carrier-v1' && current.ownedIds.strategy !== 'masked-adjustment-v1')
      || current.ownedIds.regionAdjustments.length !== 0
      || current.ownedIds.protectionLayerId !== null || current.ownedIds.regionCarriers.length !== 0
      || graph.regions.length !== 0 || graph.protection !== null) return refuse('unsupported-span');
    if (selection.document !== current.document || selection.history !== current.history || canonical(selection.source) !== canonical(source)
      || source.documentId !== current.document.id || source.revision !== current.document.revision
      || source.width !== current.document.width || source.height !== current.document.height) return refuse('stale-source');
    const suffix = current.history.undoStack.slice(-selection.commands.length);
    if (suffix.length !== selection.commands.length || new Set(selection.commands).size !== selection.commands.length
      || suffix.some((command, index) => command !== selection.commands[index])) return refuse('invalid-selection');

    let first: DemonstrationValueV1 | null = null;
    let last: DemonstrationValueV1 | null = null;
    let previous: Document | null = null;
    let role: CreativeAssignmentOperationV1 | null = null;
    for (const command of selection.commands) {
      const provenance = readHistoryRecipeMintTransitionV1(command.recipeMintWitness, command);
      if (!provenance) return refuse('missing-provenance');
      if (provenance.lineage.producer !== 'operator-add-effect' && provenance.lineage.producer !== 'operator-add-adjustment') return refuse('foreign-edit');
      const effectId = provenance.lineage.supersedesKey;
      if (!effectId || (provenance.step.type !== 'minted-effect-add' && provenance.step.type !== 'minted-adjustment-add')) return refuse('unsupported-span');
      const matches = graph.operations.flatMap(operation => nativeLocations(current.ownedIds, operation.instanceId)
        .filter(location => location.effectId === effectId).map(location => ({ operation, location })));
      if (matches.length !== 1) return refuse('foreign-edit');
      const { operation, location } = matches[0];
      if (operation.scope.kind !== 'whole-photo') return refuse('unsupported-span');
      if (nativeLocations(current.ownedIds, operation.instanceId).length !== 1 || (role && role.instanceId !== operation.instanceId)) return refuse('unsupported-span');
      if (operation.kind !== 'exposure' && operation.kind !== 'temperature') return refuse('unsupported-value');
      const { before, successor } = provenance;
      if ((previous && before !== previous) || before.id !== source.documentId || successor.id !== before.id
        || successor.revision !== before.revision + 1) return refuse('stale-source');
      const beforeNode = nodeAt(before, location.layerId, effectId);
      const afterNode = nodeAt(successor, location.layerId, effectId);
      if (!beforeNode || !afterNode || before.embeddedColorProfile !== successor.embeddedColorProfile
        || structureWithoutValue(before, location.layerId, effectId) !== structureWithoutValue(successor, location.layerId, effectId)) return refuse('unsupported-span');
      const beforeValue = valueOf(beforeNode), afterValue = valueOf(afterNode);
      if (!beforeValue || !afterValue || beforeValue.kind !== operation.kind || afterValue.kind !== operation.kind
        || provenance.step.op !== afterNode.type || canonical(provenance.step.params) !== canonical(afterNode.params)) return refuse('unsupported-value');
      first ??= beforeValue;
      last = afterValue; previous = successor; role = operation;
    }
    if (previous !== current.document || !first || !last || !role) return refuse('stale-source');
    return Object.freeze({ code: 'classified', source, instanceId: role.instanceId, scope: Object.freeze({ ...role.scope }),
      before: first, after: last, commandCount: selection.commands.length, changed: canonical(first) !== canonical(last) });
  } catch { return refuse('unsupported-span'); }
}
