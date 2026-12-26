import { isDefaultBlendIf, type Layer } from '@/model/Layer';

const OPAQUE_EPSILON = 1e-6;

type PassThroughGroupCandidate = Pick<Layer, 'blendIf' | 'blendMode' | 'effects' | 'hasMask' | 'maskEnabled' | 'offset' | 'opacity' | 'rotation' | 'styles' | 'type'>;

export type PassThroughGroupIsolationReason =
  | 'has-effects'
  | 'has-styles'
  | 'has-transform'
  | 'has-blend-if';

export interface PassThroughGroupEligibility {
  eligible: boolean;
  reason: 'pass-through' | 'not-group' | 'not-pass-through' | PassThroughGroupIsolationReason;
}

/** Opacity below 100% or an enabled mask mixes the group's pass-through result back onto the pre-group backdrop. */
export function passThroughGroupNeedsMix(layer: Pick<Layer, 'hasMask' | 'maskEnabled' | 'opacity'>): boolean {
  return layer.opacity < 1 - OPAQUE_EPSILON || (layer.hasMask && layer.maskEnabled);
}

export function passThroughGroupIsolationReasons(layer: PassThroughGroupCandidate): PassThroughGroupIsolationReason[] {
  if (layer.type !== 'group' || layer.blendMode !== 'pass-through') {
    return [];
  }

  const reasons: PassThroughGroupIsolationReason[] = [];

  if (layer.effects.some((effect) => effect.enabled)) {
    reasons.push('has-effects');
  }

  if (layer.styles.some((style) => style.enabled)) {
    reasons.push('has-styles');
  }

  if (Math.abs(layer.rotation) > OPAQUE_EPSILON || layer.offset.x !== 0 || layer.offset.y !== 0) {
    reasons.push('has-transform');
  }

  // Blend If needs the group's own composited result to test against the backdrop, which a
  // pass-through group never materializes. Carrying it forces isolation.
  if (!isDefaultBlendIf(layer.blendIf)) {
    reasons.push('has-blend-if');
  }

  return reasons;
}

export function passThroughGroupEligibility(layer: PassThroughGroupCandidate): PassThroughGroupEligibility {
  if (layer.type !== 'group') {
    return { eligible: false, reason: 'not-group' };
  }

  if (layer.blendMode !== 'pass-through') {
    return { eligible: false, reason: 'not-pass-through' };
  }

  const isolationReasons = passThroughGroupIsolationReasons(layer);
  if (isolationReasons[0]) {
    return { eligible: false, reason: isolationReasons[0] };
  }

  return { eligible: true, reason: 'pass-through' };
}

export function passThroughGroupEligible(group: Layer, variant: 'full' | 'effects-bypassed', children: readonly Layer[]): boolean {
  if (variant === 'full') {
    const activeGroupScopedAdjustment = children.some((layer) => (
      layer.type === 'adjustment'
      && layer.adjustmentScope === 'group'
      && layer.visible
      && layer.opacity > 0
      && layer.effects.some((effect) => effect.enabled)
    ));

    return !activeGroupScopedAdjustment && passThroughGroupEligibility(group).eligible;
  }

  if (group.type !== 'group' || group.blendMode !== 'pass-through') {
    return false;
  }

  return passThroughGroupIsolationReasons(group).every(
    (reason) => reason === 'has-effects' || reason === 'has-styles',
  );
}
