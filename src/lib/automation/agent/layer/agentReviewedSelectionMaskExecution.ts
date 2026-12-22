import type { Document } from '@/model/Document';
import { findLayerById, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { noteMaskFromArea } from '@/state/maskOrigins';
import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import {
  executeExactAgentDocumentCommand,
  type ExactAgentPublication,
} from '@/lib/automation/agent/execution/agentExactStoreCommand';
import { reviewedSelectionAlpha8DigestV1 } from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import type { AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';

/**
 * CR7 Cut 1, stage 2 — the mask that actually renders.
 *
 * The shipped agent layer-mask executor writes document metadata only: it sets
 * `hasMask`, and the compositor then resolves mask bytes through the
 * ResourceManager and finds none, so the layer composites unmasked. For a
 * feature whose entire claim is "the adjustment lands inside the region you
 * reviewed", a metadata-only green test is a release failure, not a pass.
 *
 * This executor therefore creates the mask resource, uploads the exact
 * approved alpha8, **reads it back**, and compares the readback's digest to
 * the approved one before the command is allowed to stand. Mutation arm B
 * neutralises that comparison; with it gone, wrong uploaded bytes receive a
 * resource witness, which is the whole defect the guard exists to prevent.
 */

export const AGENT_REVIEWED_SELECTION_MASK_CODES_V1 = [
  'committed',
  'document-missing',
  'document-changed',
  'revision-changed',
  'target-missing',
  'target-locked',
  'mask-already-exists',
  'mask-bytes-invalid',
  'bytes-refused',
  'resource-bridge-unavailable',
  'mask-readback-mismatch',
  'cancelled',
  'lock-unavailable',
  'commit-failed',
  'commit-state-uncertain',
] as const;

export type AgentReviewedSelectionMaskCodeV1 = typeof AGENT_REVIEWED_SELECTION_MASK_CODES_V1[number];

export interface AgentReviewedSelectionMaskReceiptV1 {
  readonly revisionBefore: number;
  readonly revisionAfter: number;
  readonly maskWidth: number;
  readonly maskHeight: number;
  /** Proof the persisted resource is the reviewed region, not a claim about it. */
  readonly maskResourceDigest: string;
}

export interface AgentReviewedSelectionMaskResultV1 {
  readonly code: AgentReviewedSelectionMaskCodeV1;
  readonly receipt?: AgentReviewedSelectionMaskReceiptV1;
}

export interface ExecuteAgentReviewedSelectionMaskOptionsV1 {
  readonly expectedDocument?: Document;
  readonly gate?: AutomationExecutionGate;
  readonly assertActive?: () => boolean;
  readonly signal?: AbortSignal;
  readonly onExactPublication?: (publication: ExactAgentPublication) => void;
}

export interface AgentReviewedSelectionMaskInputV1 {
  /** The layer stage 1 committed. Never the original. */
  readonly targetLayerId: string;
  readonly width: number;
  readonly height: number;
  /** The exact bytes the person approved, quantized once at capture. */
  readonly approvedAlpha8: Uint8Array;
  readonly approvedDigest: string;
}

function frozen<T extends object>(value: T): Readonly<T> {
  return Object.freeze(Object.assign(Object.create(null), value)) as Readonly<T>;
}

function result(code: AgentReviewedSelectionMaskCodeV1, receipt?: AgentReviewedSelectionMaskReceiptV1): AgentReviewedSelectionMaskResultV1 {
  return frozen({ code, ...(receipt ? { receipt } : {}) });
}

/**
 * The persisted-resource equality witness.
 *
 * Named and exported because it is the second load-bearing guard of the
 * composite: arm A proves the *approval* still describes the live selection,
 * and this proves the *bytes that actually reached the GPU* are those same
 * bytes. Neither implies the other — an upload can be truncated, resampled, or
 * land on the wrong grid while every binding still matches.
 */
export function maskResourceDigestMatches(approvedDigest: string, readbackDigest: string | null): boolean {
  return typeof approvedDigest === 'string'
    && approvedDigest.length > 0
    && readbackDigest !== null
    && approvedDigest === readbackDigest;
}

/**
 * The uploaded mask bytes, recovered from what `readMaskPixels` actually
 * returns — two facts, both measured in Chromium rather than assumed.
 *
 * **It is RGBA8, not a packed coverage plane.** The compositor renders the
 * mask through its thumbnail program into an RGBA8 target and reads
 * `w × h × 4` bytes back, with coverage replicated into R (that shader's mask
 * arm writes `vec4(vec3(source.r), 1.0)` and applies no sRGB encoding, so R is
 * the value and not a gamma-encoded twin). The shipped
 * `selectFromActiveLayerMask` reads it the same way, at `data[index * 4]`.
 *
 * **Its rows are the reverse of the uploaded rows.** `uploadMask` lays row 0
 * out first with no `UNPACK_FLIP`, the thumbnail shader samples at
 * `1.0 - vUv.y`, and `readPixels` fills the buffer from the framebuffer's
 * bottom row — so the returned buffer is the vertical mirror of what went in.
 * Measured, not inferred: against a 1600 × 1000 reviewed region, a direct
 * comparison differed in 113,202 bytes and the row-reversed comparison
 * differed in **zero**.
 *
 * Both facts are invisible to a fake bridge, which is why they survived every
 * unit test and refused every single time in the browser. Returns `null` for a
 * readback of any other shape rather than guessing at a layout.
 */
export function reviewedMaskReadbackAlpha8V1(
  readback: Readonly<{ width: number; height: number; data: Uint8Array }> | null,
): Uint8Array | null {
  if (!readback || !(readback.data instanceof Uint8Array)) return null;
  if (!Number.isSafeInteger(readback.width) || !Number.isSafeInteger(readback.height)) return null;
  const width = readback.width;
  const height = readback.height;
  const pixels = width * height;
  if (pixels <= 0 || readback.data.length !== pixels * 4) return null;
  const alpha8 = new Uint8Array(pixels);
  for (let row = 0; row < height; row += 1) {
    const source = (height - 1 - row) * width;
    const destination = row * width;
    for (let column = 0; column < width; column += 1) {
      alpha8[destination + column] = readback.data[(source + column) * 4]!;
    }
  }
  return alpha8;
}

/** Float32 0..1 upload bytes derived from the one approved alpha8 array. */
export function reviewedMaskUploadDataV1(approvedAlpha8: Uint8Array): Float32Array {
  const data = new Float32Array(approvedAlpha8.length);
  for (let index = 0; index < approvedAlpha8.length; index += 1) data[index] = approvedAlpha8[index]! / 255;
  return data;
}

/** The Cut 1 mask target: the duplicate stage 1 made, still unmasked. */
export function agentReviewedMaskTargetV1(
  document: Document,
  targetLayerId: string,
): Layer | AgentReviewedSelectionMaskCodeV1 {
  const layer = findLayerById(document.layers, targetLayerId);
  if (!layer) return 'target-missing';
  if (layer.locked) return 'target-locked';
  if (layer.hasMask) return 'mask-already-exists';
  if (layer.type !== 'raster') return 'target-missing';
  return layer;
}

/**
 * Commits the reviewed mask as one native History command whose resource work
 * is paired to it, with exact undo and redo.
 *
 * The selection is deliberately left live: there is no fourth clear-selection
 * command, because the composite's History cost is three and the person's
 * selection is theirs.
 */
export async function executeAgentReviewedSelectionMaskV1(
  input: AgentReviewedSelectionMaskInputV1,
  options: ExecuteAgentReviewedSelectionMaskOptionsV1 = {},
): Promise<AgentReviewedSelectionMaskResultV1> {
  if (!(input.approvedAlpha8 instanceof Uint8Array)) return result('mask-bytes-invalid');
  if (!Number.isSafeInteger(input.width) || !Number.isSafeInteger(input.height) || input.width <= 0 || input.height <= 0) {
    return result('mask-bytes-invalid');
  }
  if (input.approvedAlpha8.length !== input.width * input.height) return result('mask-bytes-invalid');
  // The caller's digest must actually describe the caller's bytes; a mismatch
  // here means the two were assembled from different captures.
  if (!maskResourceDigestMatches(input.approvedDigest, reviewedSelectionAlpha8DigestV1(input.width, input.height, input.approvedAlpha8))) {
    return result('mask-bytes-invalid');
  }

  const observed = useEditorStore.getState().document;
  if (!observed) return result('document-missing');
  if (options.expectedDocument && observed !== options.expectedDocument) return result('document-changed');
  const preflight = agentReviewedMaskTargetV1(observed, input.targetLayerId);
  if (typeof preflight === 'string') return result(preflight);
  if (!useEditorStore.getState().resourceBridge) return result('resource-bridge-unavailable');

  const uploadData = reviewedMaskUploadDataV1(input.approvedAlpha8);
  const maskedLayer: Layer = { ...preflight, hasMask: true, maskEnabled: true, maskLinked: true, maskProperties: undefined };

  /**
   * Create, upload, and prove — in that order, on one bridge identity.
   *
   * This runs before publication (the semantics
   * `commitCompletedDocumentResourceCommand` is built for) and again on redo.
   * The readback is what turns "we asked for these bytes" into "these bytes
   * are what the GPU holds": an upload can be truncated, resampled, or land on
   * a different grid while every model-side binding still matches.
   */
  const installReviewedMask = (): AgentReviewedSelectionMaskCodeV1 | null => {
    const bridge = useEditorStore.getState().resourceBridge;
    if (!bridge) return 'resource-bridge-unavailable';
    let allocated = false;
    try {
      allocated = true;
      bridge.createMask(maskedLayer, 0);
      if (useEditorStore.getState().resourceBridge !== bridge) throw new Error('The canvas backing store changed while creating the reviewed-region mask.');
      bridge.uploadMask(input.targetLayerId, input.width, input.height, uploadData);
      if (useEditorStore.getState().resourceBridge !== bridge) throw new Error('The canvas backing store changed while uploading the reviewed-region mask.');
      const readback = bridge.readMaskPixels?.(maskedLayer) ?? null;
      const readbackAlpha8 = reviewedMaskReadbackAlpha8V1(readback);
      const readbackDigest = readback && readbackAlpha8
        ? reviewedSelectionAlpha8DigestV1(readback.width, readback.height, readbackAlpha8)
        : null;
      // CR7_MUTATION_GUARD_MASK_RESOURCE_DIGEST
      if (!maskResourceDigestMatches(input.approvedDigest, readbackDigest)) {
        throw new Error('The uploaded reviewed-region mask did not read back as the approved region.');
      }
      return null;
    } catch (error) {
      if (allocated) {
        try { bridge.deleteMask(input.targetLayerId); } catch { /* Preserve the original failure. */ }
      }
      // A bridge that has no readback at all cannot prove the region landed,
      // and an unproven mask is refused rather than shipped as exact.
      if (error instanceof Error && error.message.includes('read back')) return 'mask-readback-mismatch';
      return 'commit-failed';
    }
  };

  const installFailure = installReviewedMask();
  if (installFailure) return result(installFailure);

  const exact = await executeExactAgentDocumentCommand<AgentReviewedSelectionMaskReceiptV1, AgentReviewedSelectionMaskCodeV1>({
    expectedDocument: observed,
    label: 'Add Reviewed Region Mask',
    gate: options.gate,
    signal: options.signal,
    assertActive: options.assertActive,
    onExactPublication: options.onExactPublication,
    rejectionCodes: ['revision-changed', 'target-missing', 'target-locked', 'mask-already-exists', 'bytes-refused'] as const,
    build: (before) => {
      const target = agentReviewedMaskTargetV1(before, input.targetLayerId);
      if (typeof target === 'string') return { ok: false, code: target };
      const afterLayer: Layer = { ...target, hasMask: true, maskEnabled: true, maskLinked: true, maskProperties: undefined };
      const after = { ...before, layers: before.layers.map((layer) => (layer.id === target.id ? afterLayer : layer)) };
      if (!admitDocumentByteGrowth({
        beforeDocument: before,
        afterDocument: after,
        historyBytes: useEditorStore.getState().history.estimatedMemoryBytes,
      }).admitted) {
        return { ok: false, code: 'bytes-refused' };
      }
      noteMaskFromArea({ layerId: target.id, before, fromSelection: false });
      return {
        ok: true,
        after,
        receipt: {
          revisionBefore: before.revision,
          revisionAfter: before.revision + 1,
          maskWidth: input.width,
          maskHeight: input.height,
          maskResourceDigest: input.approvedDigest,
        },
      };
    },
    // Redo re-installs and re-proves the same reviewed bytes; undo frees the
    // mask. Redo repeats the digest proof rather than trusting the first one:
    // it may run against a different runtime Canvas entirely.
    resourceRedo: () => {
      const failure = installReviewedMask();
      if (failure) throw new Error('The reviewed-region mask could not be restored.');
    },
    resourceUndo: () => {
      useEditorStore.getState().resourceBridge?.deleteMask(input.targetLayerId);
    },
  });

  const code = exact.code === 'plan-rejected' || exact.code === 'no-op' ? 'commit-failed' : exact.code;
  if (code !== 'committed' && code !== 'commit-state-uncertain') {
    // Nothing was published, so nothing owns the mask. Free it rather than
    // leaving an invisible mask on a layer whose model says it has none.
    try { useEditorStore.getState().resourceBridge?.deleteMask(input.targetLayerId); } catch { /* Preserve the refusal. */ }
  }
  return result(code, exact.receipt);
}
