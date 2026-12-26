/** Takes the snapshot of a Look for a job. Apart from the checks of a stored one, which reading a job needs. */
import { getOpDefinition, hasOp, opUsesSeed, opVersionedParam, type OpDefinition } from '@/engine/ops/registry';
import type { OpPreset } from '@/engine/ops/presets';
import type { AdjustmentOpType, AdjustmentParamValue, CurveMap } from '@/model/AdjustmentNode';

import {
  CURVE_CHANNELS,
  LOOK_PRESET_OP_ENGINE_VERSION,
  LOOK_PRESET_SNAPSHOT_LIMITS,
  LOOK_PRESET_SNAPSHOT_SCHEMA_VERSION,
  boundedText,
  cloneParam,
  dataDescriptors,
  isDenseArray,
  isPlainRecord,
  matchesParamSpec,
  matchesSeed,
  materializeLookPresetSnapshotV1,
  stableCurvePointId,
  validNumber,
  type LookPresetSnapshotV1,
} from './lookPresetSnapshots';

function dataValue(record: Record<string, unknown>, key: string): unknown {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(record, key);
    return descriptor && descriptor.enumerable && 'value' in descriptor ? descriptor.value : undefined;
  } catch {
    return undefined;
  }
}

function stableSeed(presetId: string, nodeIndex: number, type: AdjustmentOpType): number {
  const source = `${presetId}:${nodeIndex}:${type}:seed-v1`;
  let hash = 2166136261;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 10_001;
}

function expectedParams(definition: OpDefinition, presetId: string, nodeIndex: number): Record<string, AdjustmentParamValue> {
  const params = Object.create(Object.prototype) as Record<string, AdjustmentParamValue>;
  for (const spec of definition.params) params[spec.name] = spec.kind === 'curve'
    ? withStableCurvePointIds(spec.defaultValue as CurveMap, presetId, nodeIndex)
    : cloneParam(spec.defaultValue);
  if (opUsesSeed(definition)) params.seed = stableSeed(presetId, nodeIndex, definition.type);
  return params;
}

/** Upgrade pre-identity local curve values at the durable capture boundary. */
function withStableCurvePointIds(value: CurveMap, presetId: string, nodeIndex: number): CurveMap {
  const copy = Object.create(Object.prototype) as CurveMap;
  for (const channel of CURVE_CHANNELS) {
    const points = value[channel];
    const usedIds = new Set<string>();
    copy[channel] = points.map((point, pointIndex) => {
      let id = point.id && point.id.length > 0 ? point.id : stableCurvePointId(presetId, nodeIndex, channel, pointIndex);
      let disambiguator = 0;
      while (usedIds.has(id)) id = stableCurvePointId(presetId, nodeIndex, channel, pointIndex, ++disambiguator);
      usedIds.add(id);
      return { id, x: point.x, y: point.y };
    });
  }
  return copy;
}

/** Captures a sparse editor preset as a complete effective, versioned replay snapshot. */
export function captureLookPresetSnapshotV1(preset: OpPreset): LookPresetSnapshotV1 {
  if (!isPlainRecord(preset)) throw new Error('Look preset must be a plain data record.');
  const presetId = dataValue(preset, 'id');
  const presetLabel = dataValue(preset, 'label');
  const presetNodes = dataValue(preset, 'nodes');
  if (!boundedText(presetId, LOOK_PRESET_SNAPSHOT_LIMITS.maxPresetIdChars) || !boundedText(presetLabel, LOOK_PRESET_SNAPSHOT_LIMITS.maxPresetLabelChars)) {
    throw new Error('Look preset id and label must be bounded safe text.');
  }
  if (!isDenseArray(presetNodes) || presetNodes.length === 0 || presetNodes.length > LOOK_PRESET_SNAPSHOT_LIMITS.maxNodesPerPreset) {
    throw new Error('Look preset must contain between 1 and 64 dense nodes.');
  }
  const nodes = presetNodes.map((source, nodeIndex) => {
    if (!isPlainRecord(source)) throw new Error(`Look preset node ${nodeIndex} is unsupported.`);
    const type = dataValue(source, 'type'); const opacity = dataValue(source, 'opacity'); const enabled = dataValue(source, 'enabled'); const sourceParams = dataValue(source, 'params');
    if (typeof type !== 'string' || !hasOp(type)) throw new Error(`Look preset node ${nodeIndex} is unsupported.`);
    if (opacity !== undefined && !validNumber(opacity, 0, 1)) throw new Error(`Look preset node ${nodeIndex} has invalid opacity.`);
    if (enabled !== undefined && typeof enabled !== 'boolean') throw new Error(`Look preset node ${nodeIndex} has invalid enabled state.`);
    const definition = getOpDefinition(type);
    const params = expectedParams(definition, presetId, nodeIndex);
    if (sourceParams !== undefined) {
      if (!isPlainRecord(sourceParams)) throw new Error(`Look preset node ${nodeIndex} parameters must be a plain object.`);
      const paramDescriptors = dataDescriptors(sourceParams);
      if (!paramDescriptors) throw new Error(`Look preset node ${nodeIndex} parameters must be plain data.`);
      for (const name of Object.keys(paramDescriptors)) {
        const value = paramDescriptors[name]!.value;
        const spec = definition.params.find((candidate) => candidate.name === name);
        // V1 Gradient Map snapshots used a source-RGB mix scalar. Current
        // snapshots have exact map semantics; omit the retired field while
        // preserving the complete authored ramp below.
        if (type === 'gradient-map' && name === 'mix') continue;
        if (name === 'seed' && opUsesSeed(definition)) {
          if (!matchesSeed(value)) throw new Error(`Look preset node ${nodeIndex} seed is invalid.`);
          params.seed = value;
        } else if (!spec && opVersionedParam(type, name, value)) {
          // A hidden versioned setting (edge-safe Sharpen) keeps the rule the Look was made with.
          params[name] = value as number;
        } else if (!spec || !matchesParamSpec(value, spec)) {
          throw new Error(`Look preset node ${nodeIndex} parameter “${name}” does not match the operation schema.`);
        } else params[name] = spec.kind === 'curve'
          ? withStableCurvePointIds(value as CurveMap, presetId, nodeIndex)
          : cloneParam(value);
      }
    }
    return { type, params, opacity: opacity ?? 1, enabled: enabled ?? true };
  });
  return materializeLookPresetSnapshotV1({ schemaVersion: LOOK_PRESET_SNAPSHOT_SCHEMA_VERSION, opEngineVersion: LOOK_PRESET_OP_ENGINE_VERSION, id: presetId, label: presetLabel, nodes });
}
