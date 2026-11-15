import type { CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { scaleCreativeAssignmentNodeV1 } from '@/lib/automation/agent/creativePartner/documentUnits';
import type { PhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { planToneCorrection, type TonePolicy } from '@/lib/automation/agent/creativePartner/tonePolicy';
import { mapCreativeAssignmentTreatmentV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import type { Document } from '@/model/Document';
import { createAdjustmentLayer } from '@/model/Layer';
import { ASK_SET_COPY } from './askSetCopy';

export type AskSetMode = 'same' | 'match';
export interface KeptAskLook {
  readonly name: string;
  readonly sourceDocumentId: string;
  readonly sourceLongEdge: number;
  readonly operations: readonly CreativeAssignmentOperationValueV1[];
  readonly target: PhotoStatistics;
}
export interface AskSetPreview {
  readonly before: Document;
  readonly after: Document;
  readonly url: string;
  readonly plainUrl: string;
  readonly operations: readonly CreativeAssignmentOperationValueV1[];
}

/** Retains only whole-photo local values after successful Keep; masks never transfer between photos. */
export function keptAskLook(graph: CreativeAssignmentGraphV1, document: Document, name: string, target: PhotoStatistics): KeptAskLook | null {
  if (!graph.operations.length || graph.regions.length || graph.protection || graph.operations.some(op => op.scope.kind !== 'whole-photo')) return null;
  return { name: name.trim() || document.name, sourceDocumentId: document.id, sourceLongEdge: Math.max(document.width, document.height),
    operations: structuredClone(graph.operations.map(({ instanceId: _id, scope: _scope, ...value }) => value)), target: structuredClone(target) };
}

/** Match replaces tone controls with measured correction; styling keeps its original values and order. */
export function askSetOperations(look: KeptAskLook, mode: AskSetMode, statistics: PhotoStatistics): readonly CreativeAssignmentOperationValueV1[] {
  if (mode === 'same') return structuredClone(look.operations);
  const policy: TonePolicy = {
    allowed: { exposure: true, contrast: false, whiteBalance: true, shadowsHighlights: false, vibrance: false },
    caps: { exposure: 1000, contrast: 0, whiteBalance: 300, shadowsHighlights: 0, vibrance: 0 },
    target: { exposure: Math.max(.01, look.target.medianLuminance), whiteBalance: 'neutral',
      ...(look.target.neutralCount >= 8 && look.target.neutralMean.every(value => value > 0)
        ? { whitePoint: look.target.neutralMean } : {}) },
    holdIfUncertain: false,
  };
  const tone = planToneCorrection(statistics, policy).operations;
  return [...tone, ...look.operations.filter(op => !['exposure', 'temperature', 'shadows-highlights', 'brightness-contrast'].includes(op.kind))];
}

export function compileAskSetDocument(before: Document, look: KeptAskLook, operations: readonly CreativeAssignmentOperationValueV1[]): Document {
  if (before.selection || before.layers.some(layer => layer.visible && layer.locked)) throw new Error(ASK_SET_COPY.locked);
  if (!operations.length) return before;
  const effects = operations.map(operation => {
    const node = mapCreativeAssignmentTreatmentV1(operation, crypto.randomUUID());
    if (!node) throw new Error(ASK_SET_COPY.unsupported);
    scaleCreativeAssignmentNodeV1(node, look.sourceLongEdge / 1500);
    return node;
  });
  const layer = createAdjustmentLayer({ name: look.name, width: before.width, height: before.height, effects });
  return { ...before, layers: [...before.layers, layer] };
}

export interface AskSetTarget { readonly id: string; readonly name: string; readonly preview: AskSetPreview | null; readonly reason?: string }
export interface AskSetOutcome { readonly id: string; readonly name: string; readonly applied: boolean; readonly reason: string | null; readonly milliseconds: number }
export interface AskSetRunPorts {
  readonly switchTo: (id: string) => Promise<void>;
  readonly current: () => Document | null;
  readonly commit: (name: string, before: Document, after: Document) => boolean;
  readonly onProgress: (outcomes: readonly AskSetOutcome[]) => void;
}

/** Frozen previews bind the gesture to exact documents; Stop is checked again after each asynchronous switch. */
export async function applyAskSet(look: KeptAskLook, targets: readonly AskSetTarget[], signal: AbortSignal, ports: AskSetRunPorts): Promise<readonly AskSetOutcome[]> {
  const outcomes: AskSetOutcome[] = [];
  for (const target of targets) {
    const start = performance.now();
    let reason: string | null = signal.aborted ? ASK_SET_COPY.stopped : target.reason ?? null;
    if (!reason && !target.preview) reason = ASK_SET_COPY.previewFailed;
    if (!reason && target.preview) {
      try {
        await ports.switchTo(target.id);
        if (signal.aborted) reason = ASK_SET_COPY.stopped;
        else if (ports.current() !== target.preview.before) reason = ASK_SET_COPY.changed;
        else if (target.preview.before === target.preview.after) reason = ASK_SET_COPY.noChange;
        else if (!ports.commit(look.name, target.preview.before, target.preview.after)) reason = ASK_SET_COPY.publicationFailed;
      } catch { reason = ASK_SET_COPY.publicationFailed; }
    }
    outcomes.push({ id: target.id, name: target.name, applied: reason === null, reason, milliseconds: performance.now() - start });
    ports.onProgress([...outcomes]);
    await new Promise<void>(resolve => setTimeout(resolve, 0));
  }
  return outcomes;
}
