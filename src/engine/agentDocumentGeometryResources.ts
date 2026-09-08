import type { Document } from '@/model/Document';
import type { AgentResourceTransform } from './agentResourceSnapshot';
import { createAgentDocumentGeometryResourceCodec } from './agentDocumentGeometryResourceCodec';
import type { RawTextureSnapshot } from './gl/rawTextureSnapshot';

export interface AgentDocumentGeometryResourcePlanEntry {
  readonly layerId: string;
  readonly source: boolean;
  readonly mask: boolean;
  readonly width: number;
  readonly height: number;
}

export interface AgentDocumentGeometryResourceEntrySnapshot {
  readonly layerId: string;
  readonly source: RawTextureSnapshot | null;
  readonly mask: RawTextureSnapshot | null;
}

export interface AgentDocumentGeometryResourceBundle {
  readonly entries: readonly AgentDocumentGeometryResourceEntrySnapshot[];
  readonly byteLength: number;
}

const codec = createAgentDocumentGeometryResourceCodec();

export function normalizeAgentDocumentGeometryResourcePlan(
  input: readonly AgentDocumentGeometryResourcePlanEntry[],
): readonly AgentDocumentGeometryResourcePlanEntry[] {
  return codec.normalizePlan(input);
}

export function buildAgentDocumentGeometryResourcePlan(
  document: Document,
): readonly AgentDocumentGeometryResourcePlanEntry[] {
  return normalizeAgentDocumentGeometryResourcePlan(document.layers.flatMap((layer) => {
    const source = layer.type === 'raster';
    const mask = layer.hasMask;
    return source || mask ? [{
      layerId: layer.id,
      source,
      mask,
      width: layer.sourceSize.w,
      height: layer.sourceSize.h,
    }] : [];
  }));
}

export function normalizeAgentDocumentGeometryResourceBundle(
  planInput: readonly AgentDocumentGeometryResourcePlanEntry[],
  bundle: AgentDocumentGeometryResourceBundle,
  maxBytes: number,
): AgentDocumentGeometryResourceBundle {
  return codec.normalizeBundle(planInput, bundle, maxBytes);
}

export function agentDocumentGeometryResourceBundleByteLength(
  plan: readonly AgentDocumentGeometryResourcePlanEntry[],
  bundle: AgentDocumentGeometryResourceBundle,
  maxBytes: number,
): number {
  return codec.bundleByteLength(plan, bundle, maxBytes);
}

export function transformAgentDocumentGeometryResourceBundle(
  planInput: readonly AgentDocumentGeometryResourcePlanEntry[],
  bundleInput: AgentDocumentGeometryResourceBundle,
  operation: AgentResourceTransform,
  maxBytes: number,
): AgentDocumentGeometryResourceBundle {
  return codec.transformBundle(planInput, bundleInput, operation, maxBytes);
}

export function agentDocumentGeometryResourceBundlesEqual(
  plan: readonly AgentDocumentGeometryResourcePlanEntry[],
  leftInput: AgentDocumentGeometryResourceBundle,
  rightInput: AgentDocumentGeometryResourceBundle,
  maxBytes: number,
): boolean {
  return codec.bundlesEqual(plan, leftInput, rightInput, maxBytes);
}

export function disposeAgentDocumentGeometryResourceBundle(bundle: unknown): void {
  codec.disposeBundle(bundle);
}
