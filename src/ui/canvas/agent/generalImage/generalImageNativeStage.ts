import type { LayerResourceBridge } from '@/state/editorStore';
import { createNativeStageReplacementTransaction } from './generalImageNativeStageResources';
import { countNativeStageRetainedBytes, nativeStageAddedLayers, isNativeStagePlan, planNativeStageAllocation } from './generalImageNativeStagePlan';
import type { NativeStageAddedLayer, NativeStagePlan, NativeStageRasterReplacement } from './generalImageNativeStageTypes';

const preparedStages = new WeakSet<object>();
export interface PreparedNativeStage {
  readonly renderDocument: NativeStagePlan['renderDocument'];
  readonly retainedBytes: number;
  prepare(): boolean;
  verifyBefore(): boolean;
  verifyAfter(): boolean;
  publishResources(): void;
  redoResources(): void;
  undoResources(): void;
  recoverBefore(): void;
  recoverAfter(): void;
  verifyHistoryBefore(): void;
  verifyHistoryAfter(): void;
  releasePreview(): boolean;
  transferToHistory(): boolean;
  retire(): void;
}
export function isPreparedNativeStage(value: unknown): value is PreparedNativeStage {
  return typeof value === 'object' && value !== null && preparedStages.has(value);
}
/** Only this private handle moves prepared resources into history; no wire value can replay its callbacks. */
export function createPreparedNativeStage(plan: NativeStagePlan, bridge: LayerResourceBridge, ports: {
  readonly isCurrent: () => boolean;
  readonly reserve: (bytes: number) => boolean;
  readonly isPreviewIdAvailable: (id: string) => boolean;
  readonly refund: () => void;
  readonly installAdded: (layers: readonly NativeStageAddedLayer[]) => boolean;
  readonly captureAddedState?: (layers: readonly NativeStageAddedLayer[]) => (() => boolean) | null;
}): PreparedNativeStage {
  let admission: Pick<typeof ports, 'isCurrent' | 'reserve' | 'isPreviewIdAvailable'> | null = {
    isCurrent: ports.isCurrent, reserve: ports.reserve, isPreviewIdAvailable: ports.isPreviewIdAvailable,
  };
  const installAddedResources = ports.installAdded, refundReservation = ports.refund;
  const resourceAbsent = ports.isPreviewIdAvailable, captureAddedState = ports.captureAddedState;
  let addedState: (() => boolean) | null = null;
  const issued = isNativeStagePlan(plan);
  const allocation = planNativeStageAllocation(plan);
  const reservedBytes = allocation.retainedBytes + allocation.gpuBytes + allocation.replacementSnapshotBytes + allocation.temporaryBytes;
  let reserved = false;
  const renderDocument = plan.renderDocument;
  const previewIds = plan.deltas.filter((delta): delta is NativeStageRasterReplacement => delta.kind === 'replace-raster').map(delta => delta.previewLayer.id);
  let added = nativeStageAddedLayers(plan);
  const replacements = createNativeStageReplacementTransaction(bridge,
    plan.deltas.filter((delta): delta is NativeStageRasterReplacement => delta.kind === 'replace-raster'), () => admission?.isCurrent() === true);
  const pendingAdded = new Set<string>();
  let attempted = false, prepared = false, published = false, transferred = false, retired = false, uncertain = false;
  const refund = () => { if (reserved) { reserved = false; refundReservation(); } };
  const releaseAdded = (): boolean => {
    for (const item of [...added].reverse()) if (pendingAdded.has(item.layer.id)) {
      try { bridge.disposeLayer(item.layer.id); if (!resourceAbsent(item.layer.id)) throw new Error('Native added resource remains resident.'); pendingAdded.delete(item.layer.id); } catch { /* Failed disposal retains ownership and its reservation. */ }
    }
    return pendingAdded.size === 0;
  };
  const installAdded = () => {
    if (added.some(item => !resourceAbsent(item.layer.id))) throw new Error('Native stage resource ID is already resident.');
    for (const item of added) pendingAdded.add(item.layer.id);
    if (!installAddedResources(added)) throw new Error('Native stage added resources could not be installed.');
    addedState = added.length ? captureAddedState?.(added) ?? null : () => true;
    if (!addedState?.()) throw new Error('Native stage added resource verification failed.');
  };
  const beforeVerified = () => replacements.verifyBefore() && added.every(item => resourceAbsent(item.layer.id));
  const afterVerified = () => replacements.verifyAfter() && addedState?.() === true;
  const removeOwnedAdded = () => {
    for (const item of added) pendingAdded.add(item.layer.id);
    if (!releaseAdded()) throw new Error('Native stage added resource cleanup failed.');
    addedState = null;
  };
  const recover = (direction: 'before' | 'after') => {
    if (!prepared || retired) throw new Error('Native stage recovery is unavailable.');
    uncertain = true;
    if (direction === 'before') {
      replacements.restoreBefore(); removeOwnedAdded();
      if (!beforeVerified()) throw new Error('Native stage BEFORE recovery is incomplete.');
    } else {
      replacements.restoreAfter(); removeOwnedAdded(); installAdded();
      if (!afterVerified()) throw new Error('Native stage AFTER recovery is incomplete.');
    }
    uncertain = false;
  };
  const restoreForward = () => {
    if (!prepared || retired || uncertain) throw new Error('Native stage is unavailable.');
    try { installAdded(); replacements.applyForward(); if (!afterVerified()) throw new Error('Native stage Redo verification failed.'); }
    catch (error) {
      const released = releaseAdded();
      if (!released || !beforeVerified()) uncertain = true;
      if (!released) throw new AggregateError([error], 'Native stage redo cleanup failed.');
      throw error;
    }
  };
  const result: PreparedNativeStage = Object.freeze({
    renderDocument,
    get retainedBytes() { return retired ? 0 : countNativeStageRetainedBytes(added) + replacements.retainedBytes; },
    prepare: () => {
      if (!issued || attempted || retired || transferred || admission?.isCurrent() !== true) return false;
      attempted = true;
      if ([...previewIds, ...added.map(item => item.layer.id)].some(id => admission?.isPreviewIdAvailable(id) !== true)) return false;
      if (!Number.isSafeInteger(reservedBytes) || reservedBytes < 0 || admission?.reserve(reservedBytes) !== true) return false;
      reserved = true;
      const ownedBuffers = new Map<ArrayBufferLike, ArrayBuffer>();
      const own = (buffer: ArrayBufferLike): ArrayBuffer => {
        const existing = ownedBuffers.get(buffer); if (existing) return existing;
        const copied = new Uint8Array(buffer).slice().buffer; ownedBuffers.set(buffer, copied); return copied;
      };
      added = added.map(item => Object.freeze({ ...item,
        pixels: item.pixels ? new Uint8Array(own(item.pixels.buffer), item.pixels.byteOffset, item.pixels.length) : null,
        mask: item.mask ? new Float32Array(own(item.mask.buffer), item.mask.byteOffset, item.mask.length) : null,
      }));
      if (!replacements.prepare()) return false;
      try { installAdded(); if (admission?.isCurrent() !== true) return false; }
      catch { return false; }
      prepared = true; preparedStages.add(result); return true;
    },
    verifyBefore: () => prepared && !retired && replacements.verifyBefore(),
    verifyAfter: () => prepared && !retired && replacements.verifyAfter(),
    publishResources: () => {
      if (!preparedStages.has(result) || published || retired || admission?.isCurrent() !== true || !replacements.verifyBefore()) throw new Error('Native stage publication is stale.');
      try { replacements.applyForward(); }
      catch (error) {
        if (!replacements.verifyBefore()) { published = true; transferred = true; admission = null; uncertain = true; pendingAdded.clear(); }
        throw error;
      }
      published = true; transferred = true; admission = null; pendingAdded.clear();
    },
    redoResources: restoreForward,
    undoResources: () => {
      if (!prepared || retired || uncertain) throw new Error('Native stage is unavailable.');
      try {
        replacements.applyBackward(); removeOwnedAdded();
        if (!beforeVerified()) throw new Error('Native stage Undo verification failed.');
      } catch (error) { if (!afterVerified()) uncertain = true; throw error; }
    },
    recoverBefore: () => recover('before'), recoverAfter: () => recover('after'),
    verifyHistoryBefore: () => { if (!beforeVerified()) { uncertain = true; throw new Error('Native stage BEFORE resources changed.'); } },
    verifyHistoryAfter: () => { if (!afterVerified()) { uncertain = true; throw new Error('Native stage AFTER resources changed.'); } },
    releasePreview: () => {
      const shadowsReleased = replacements.releasePreview();
      const additionsReleased = transferred ? true : releaseAdded();
      if (transferred && shadowsReleased && !uncertain) refund();
      return !uncertain && shadowsReleased && additionsReleased;
    },
    transferToHistory: () => {
      if (!published || retired || uncertain) return false;
      transferred = true; pendingAdded.clear();
      const released = replacements.releasePreview(); if (released) refund(); return released;
    },
    retire: () => {
      if (retired) return;
      if (uncertain) throw new Error('Native stage resource outcome is uncertain.');
      if (!transferred && !releaseAdded() || !replacements.releasePreview() || !replacements.retire()) throw new Error('Native stage retained resources could not be retired.');
      for (const item of added) { item.pixels?.fill(0); item.mask?.fill(0); }
      added = []; admission = null; retired = true; preparedStages.delete(result); refund();
    },
  });
  return result;
}
