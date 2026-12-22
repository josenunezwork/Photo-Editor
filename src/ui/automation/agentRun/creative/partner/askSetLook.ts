import { withNewOpVersionedParams } from '@/engine/ops/registry';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { scaleCreativeAssignmentNodeV1 } from '@/lib/automation/agent/creativePartner/documentUnits';
import type { PhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { planToneCorrection, type TonePolicy } from '@/lib/automation/agent/creativePartner/tonePolicy';
import { CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1, mapCreativeAssignmentTreatmentV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import { StorageFullError } from '@/lib/platform/storageFullCopy';
import type { Document } from '@/model/Document';
import { createAdjustmentLayer } from '@/model/Layer';
import { isUnreadableProjectRefusal } from '@/ui/projects/projectLinkedCopy';
import { ASK_SET_COPY } from './askSetCopy';

export type AskSetMode = 'same' | 'match';
export interface AskSetReferenceStatistics extends PhotoStatistics { readonly backdrop?: PhotoStatistics | null }
export interface KeptAskLook {
  readonly name: string;
  readonly sourceDocumentId: string;
  readonly sourceLongEdge: number;
  readonly operations: readonly CreativeAssignmentOperationValueV1[];
  readonly target: PhotoStatistics;
  readonly targetBackdrop?: PhotoStatistics | null;
  readonly nativeEffects?: readonly AdjustmentNode[];
}
export interface AskSetPreview {
  readonly before: Document;
  readonly after: Document;
  readonly url: string;
  readonly plainUrl: string;
  readonly operations: readonly CreativeAssignmentOperationValueV1[];
}

/** Retains only whole-photo local values after successful Keep; masks never transfer between photos. */
export function keptAskLook(graph: CreativeAssignmentGraphV1, document: Document, name: string, target: AskSetReferenceStatistics, nativeEffects?: readonly AdjustmentNode[]): KeptAskLook | null {
  if (!graph.operations.length || graph.regions.length || graph.protection
    || graph.operations.some(op => op.scope.kind !== 'whole-photo' || !CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1.includes(op.kind))) return null;
  return { name: name.trim() || document.name, sourceDocumentId: document.id, sourceLongEdge: Math.max(document.width, document.height),
    operations: structuredClone(graph.operations.map(({ instanceId: _id, scope: _scope, ...value }) => value)), target: structuredClone(target), targetBackdrop: structuredClone(target.backdrop ?? null), ...(nativeEffects?.length === graph.operations.length ? { nativeEffects: structuredClone(nativeEffects) } : {}) };
}

export function askSetStyling(look: KeptAskLook): readonly CreativeAssignmentOperationValueV1[] {
  return look.operations.filter(op => !['exposure', 'temperature'].includes(op.kind));
}

/** Statistics describe the target after its creative effects, so residual tone does not get inverted or tinted again. */
export function askSetOperations(look: KeptAskLook, mode: AskSetMode, statistics: AskSetReferenceStatistics): readonly CreativeAssignmentOperationValueV1[] {
  if (mode === 'same') return structuredClone(look.operations);
  const backdrop = look.targetBackdrop && statistics.backdrop ? look.targetBackdrop : null;
  const srgb = (value: number): number => value <= .0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - .055;
  const targetLevel = backdrop ? Math.max(.01, Math.min(1, srgb(backdrop.medianLuminance))) : 0;
  const targetColour: readonly [number, number, number] = backdrop && backdrop.neutralMean.every(value => value > 0)
    ? backdrop.neutralMean : [targetLevel, targetLevel, targetLevel];
  const policy: TonePolicy = {
    allowed: { exposure: true, contrast: false, whiteBalance: true, shadowsHighlights: false, vibrance: false },
    caps: { exposure: 1000, contrast: 0, whiteBalance: 300, shadowsHighlights: 0, vibrance: 0 },
    target: { exposure: Math.max(.01, look.target.medianLuminance), whiteBalance: 'neutral',
      ...(backdrop ? { backdrop: { region: { x: 0, y: 0, width: 1, height: .08 }, target: targetColour } } : {}),
      ...(look.target.neutralCount >= 8 && look.target.neutralMean.every(value => value > 0)
        ? { whitePoint: look.target.neutralMean } : {}) },
    holdIfUncertain: false,
  };
  const tone = planToneCorrection(statistics, policy, backdrop ? statistics.backdrop : null).operations;
  return [...askSetStyling(look), ...tone];
}

export function compileAskSetDocument(before: Document, look: KeptAskLook, operations: readonly CreativeAssignmentOperationValueV1[]): Document {
  if (before.selection || before.layers.some(layer => layer.visible && layer.locked)) throw new Error(ASK_SET_COPY.locked);
  if (!operations.length) return before;
  const effects = operations.map(operation => {
    const originalIndex = look.operations.findIndex(original => JSON.stringify(original) === JSON.stringify(operation));
    const captured = originalIndex >= 0 ? look.nativeEffects?.[originalIndex] : undefined;
    if (captured) return { ...structuredClone(captured), id: crypto.randomUUID() };
    const node = mapCreativeAssignmentTreatmentV1(operation, crypto.randomUUID());
    if (!node) throw new Error(ASK_SET_COPY.unsupported);
    scaleCreativeAssignmentNodeV1(node, look.sourceLongEdge / 1500);
    // A kept Ask look lives for the session only, so every set edit is a new edit: the op's newer rules apply.
    node.params = withNewOpVersionedParams(node.type, node.params);
    return node;
  });
  const layer = createAdjustmentLayer({ name: look.name, width: before.width, height: before.height, effects });
  return { ...before, layers: [...before.layers, layer] };
}

export interface AskSetTarget { readonly id: string; readonly name: string; readonly preview: AskSetPreview | null; readonly reason?: string; readonly projectRefId?: string }
export interface AskSetOutcome {
  readonly id: string;
  readonly name: string;
  readonly applied: boolean;
  readonly reason: string | null;
  readonly milliseconds: number;
  readonly saved?: boolean;
  readonly storageFull?: true;
}
export interface AskSetRunPorts {
  readonly switchTo: (id: string) => Promise<void>;
  readonly current: () => Document | null;
  readonly commit: (name: string, before: Document, after: Document) => boolean;
  readonly commitProject?: (target: AskSetTarget, name: string, before: Document, after: Document) => Promise<void>;
  readonly onStart?: (index: number, target: AskSetTarget) => void;
  readonly onProgress: (outcomes: readonly AskSetOutcome[]) => void;
}

/** Frozen previews bind the gesture to exact documents; Stop is checked again after each asynchronous switch. */
export async function applyAskSet(look: KeptAskLook, targets: readonly AskSetTarget[], signal: AbortSignal, ports: AskSetRunPorts): Promise<readonly AskSetOutcome[]> {
  const outcomes: AskSetOutcome[] = [];
  for (const target of targets) {
    const start = performance.now();
    ports.onStart?.(outcomes.length + 1, target);
    let applied = false;
    let saved = false;
    let storageFull = false;
    let reason: string | null = signal.aborted ? ASK_SET_COPY.stopped : target.reason ?? null;
    if (!reason && !target.preview) reason = ASK_SET_COPY.previewFailed;
    if (!reason && target.preview) {
      try {
        await ports.switchTo(target.id);
        if (signal.aborted) reason = ASK_SET_COPY.stopped;
        else if (ports.current() !== target.preview.before) reason = ASK_SET_COPY.changed;
        else if (target.preview.before === target.preview.after) reason = ASK_SET_COPY.noChange;
        else if (target.projectRefId) {
          try {
            if (!ports.commitProject) throw new Error(ASK_SET_COPY.saveFailed);
            await ports.commitProject(target, look.name, target.preview.before, target.preview.after);
            applied = saved = true;
          } catch (error) {
            if (error instanceof StorageFullError) {
              storageFull = true;
              reason = error.message;
            } else reason = error instanceof Error && isUnreadableProjectRefusal(error) ? error.message : ASK_SET_COPY.saveFailed;
          }
        } else if (ports.commit(look.name, target.preview.before, target.preview.after)) applied = true;
        else reason = ASK_SET_COPY.publicationFailed;
      } catch (error) { reason = error instanceof Error && [ASK_SET_COPY.missing, ASK_SET_COPY.loadFailed].includes(error.message) ? error.message : ASK_SET_COPY.publicationFailed; }
    }
    outcomes.push({ id: target.id, name: target.name, applied, ...(target.projectRefId ? { saved } : {}),
      ...(storageFull ? { storageFull: true } : {}), reason, milliseconds: performance.now() - start });
    ports.onProgress([...outcomes]);
    await new Promise<void>(resolve => setTimeout(resolve, 0));
  }
  return outcomes;
}

export function reconcileAskSetSelection(ids: readonly string[], known: ReadonlySet<string>, selected: ReadonlySet<string>): ReadonlySet<string> {
  return new Set(ids.filter(id => selected.has(id) || !known.has(id)));
}
