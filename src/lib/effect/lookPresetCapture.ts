import { isSupportedOpPresetNode, type OpPreset, type OpPresetNode } from '@/engine/ops/presets';
import { opFindsItsArea } from '@/engine/ops/registry';
import { effectName } from '@/lib/effect/effectName';
import type { AdjustmentNode } from '@/model/AdjustmentNode';

export interface LookCaptureRow {
  readonly id: string;
  readonly index: number;
  readonly type: AdjustmentNode['type'];
  readonly name: string;
  readonly enabled: boolean;
  readonly strength: number;
  readonly exclusion: 'lut' | 'fitted' | 'unsupported' | 'unavailable-params' | null;
  readonly node: OpPresetNode | null;
}

/** Detached procedural parameters only; excluded binary/unknown payloads are never copied. */
export function captureLookPreset(effects: readonly AdjustmentNode[]): readonly LookCaptureRow[] {
  return effects.map((effect, index) => {
    const metadata = { id: effect.id, index, type: effect.type, name: effectName(effect), enabled: effect.enabled, strength: effect.opacity ?? 1 };
    if (!isSupportedOpPresetNode(effect)) return { ...metadata, node: null,
      exclusion: metadata.type === '3d-lut' ? 'lut' as const : opFindsItsArea(metadata.type) ? 'fitted' as const : 'unsupported' as const };
    try {
      const node: OpPresetNode = { type: effect.type, enabled: effect.enabled, opacity: effect.opacity,
        params: JSON.parse(JSON.stringify(effect.params)) as AdjustmentNode['params'] };
      return { ...metadata, exclusion: null, node };
    } catch {
      return { ...metadata, exclusion: 'unavailable-params' as const, node: null };
    }
  });
}

export function includedLookNodes(rows: readonly LookCaptureRow[], included: ReadonlySet<string>): OpPresetNode[] {
  return rows.flatMap(row => row.node && included.has(row.id) ? [row.node] : []);
}

/** Store ingress and returned receipts have separate procedural parameter ownership. */
export function detachPortableLookPreset(preset: OpPreset): OpPreset | null {
  if (!preset.nodes.every(isSupportedOpPresetNode)) return null;
  try {
    return { id: preset.id, label: preset.label, nodes: preset.nodes.map(node => ({
      type: node.type, enabled: node.enabled, opacity: node.opacity,
      params: node.params === undefined ? undefined : JSON.parse(JSON.stringify(node.params)) as NonNullable<OpPresetNode['params']>,
    })) };
  } catch { return null; }
}
