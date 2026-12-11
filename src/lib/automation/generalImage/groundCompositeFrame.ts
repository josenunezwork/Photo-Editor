import type { Layer, ReframeSpec } from './layerProgramTypes';

/** Why a ground-composite program cannot run under its reframe; null when it can. */
export type GroundCompositeFrameRefusal = Readonly<{
  reason: 'reframe-kind' | 'perspective' | 'expand' | 'post-section' | 'post-layers';
  message: string;
}>;

const PREFIX = 'ground-composite cannot be combined with a reframe';
const DROP = 'Drop the reframe or the ground-composite layer';

function isGroundComposite(layer: Layer): boolean {
  return layer.kind === 'patch' && 'op' in layer.source && layer.source.op === 'ground-composite';
}

/**
 * The one rule the contract and the runner share. A ground-composite runs in pre on the source grid, where the
 * product is resolved and kept byte-exact; a plain frame (no expansion) then resamples the finished photo, so the
 * product reaches the framed output as the frame of its own source pixels. Every other shape stays refused: an
 * expansion or perspective warp moves the product off a plain resample, and a layer after the frame would write
 * on a grid where the product is not protected.
 */
export function groundCompositeFrameRefusal(
  pre: readonly Layer[], post: readonly Layer[], reframe: ReframeSpec | null,
): GroundCompositeFrameRefusal | null {
  if (!reframe || (!pre.some(isGroundComposite) && !post.some(isGroundComposite))) return null;
  if (reframe.kind === 'perspective') {
    return { reason: 'perspective', message: `${PREFIX}: a perspective reframe warps the product. ${DROP}` };
  }
  if (reframe.kind !== 'frame') return { reason: 'reframe-kind', message: `${PREFIX}. ${DROP}` };
  if (reframe.expand) {
    return { reason: 'expand', message: `${PREFIX}: a frame expansion is not a plain frame. ${DROP}` };
  }
  if (post.some(isGroundComposite)) {
    return { reason: 'post-section', message: `${PREFIX}: place ground-composite in pre, before the frame` };
  }
  if (post.length > 0) {
    return { reason: 'post-layers', message: `${PREFIX}: no layer may follow the frame. Move post layers to pre` };
  }
  return null;
}
