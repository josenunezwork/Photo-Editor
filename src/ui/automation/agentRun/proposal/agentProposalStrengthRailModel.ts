/**
 * The strength rail's arithmetic and vocabulary — everything about the handle
 * that is not a DOM node.
 *
 * Pointer positions, key presses, quantization, clamping, and the exact-value
 * readout all live here, as pure functions over numbers and registry-derived
 * value rows. The painter above it owns pixels and events; it owns no rules.
 *
 * Two things are deliberately load-bearing:
 *
 * 1. **Integer per mille is the value.** A pointer position is converted to an
 *    integer once and never carried as a float. Two positions that quantize to
 *    the same integer are the same value, and the readout is projected from the
 *    derived proposal — never recomputed from where the thumb happens to sit.
 * 2. **Only two gestures can resolve anything.** `agentProposalStrengthKeyV1`
 *    returns `approve` for `Enter` and `cancel` for `Escape`; every other key —
 *    Space, Page Up/Down, Tab, a character — is `null` or a preview move. The
 *    AX33 § 3.5 narrowing this lane declares is exactly that shape, and it is
 *    proved here rather than asserted in a component.
 *
 * Nothing here derives, renders, approves, mints, or persists.
 */
import {
  EFFECT_COMPARISON_ARROW_STEP,
  EFFECT_COMPARISON_LARGE_ARROW_STEP,
} from '@/lib/effect/effectComparison';
import {
  PROPOSAL_STRENGTH_MAX_PERMILLE_V2,
  PROPOSAL_STRENGTH_MIN_PERMILLE_V2,
  PROPOSAL_STRENGTH_PROPOSED_PERMILLE_V2,
  type ProposalStrengthVariantExactValueV1,
} from '@/automationRuntime/proposalPreviewCoordinator';

/**
 * One normalized unit is the proposed value. The slider reports 0…2 because
 * that is what an assistive technology can say out loud without a unit nobody
 * uses; the authority path only ever sees the integer per mille.
 */
export const AGENT_PROPOSAL_STRENGTH_NORMALIZED_MIN_V1 = 0;
export const AGENT_PROPOSAL_STRENGTH_NORMALIZED_MAX_V1 = 2;

/** One arrow press. 0.01 normalized is 10 per mille — one percentage point. */
export const AGENT_PROPOSAL_STRENGTH_ARROW_PERMILLE_V1 = Math.round(
  EFFECT_COMPARISON_ARROW_STEP * PROPOSAL_STRENGTH_PROPOSED_PERMILLE_V2,
);
/** Shift+arrow. 0.1 normalized is 100 per mille — ten percentage points. */
export const AGENT_PROPOSAL_STRENGTH_LARGE_ARROW_PERMILLE_V1 = Math.round(
  EFFECT_COMPARISON_LARGE_ARROW_STEP * PROPOSAL_STRENGTH_PROPOSED_PERMILLE_V2,
);

export function clampAgentProposalStrengthPermilleV1(value: number): number {
  if (!Number.isFinite(value)) return PROPOSAL_STRENGTH_PROPOSED_PERMILLE_V2;
  const rounded = Math.round(value);
  if (rounded < PROPOSAL_STRENGTH_MIN_PERMILLE_V2) return PROPOSAL_STRENGTH_MIN_PERMILLE_V2;
  if (rounded > PROPOSAL_STRENGTH_MAX_PERMILLE_V2) return PROPOSAL_STRENGTH_MAX_PERMILLE_V2;
  return rounded;
}

export function agentProposalStrengthNormalizedV1(permille: number): number {
  return clampAgentProposalStrengthPermilleV1(permille) / PROPOSAL_STRENGTH_PROPOSED_PERMILLE_V2;
}

/**
 * Where a pointer inside the vertical band lands, as an integer per mille.
 *
 * The rail runs bottom-to-top: the bottom of the band is the registry-neutral
 * 0% endpoint and the top is 200%, because "more" reading as "up" is the only
 * mapping a person does not have to be told.
 */
export function agentProposalStrengthFromPointerV1(
  band: Readonly<{ top: number; bottom: number }>,
  clientY: number,
): number {
  const span = band.bottom - band.top;
  if (!Number.isFinite(span) || span <= 0 || !Number.isFinite(clientY)) {
    return PROPOSAL_STRENGTH_PROPOSED_PERMILLE_V2;
  }
  const fromBottom = (band.bottom - clientY) / span;
  return clampAgentProposalStrengthPermilleV1(fromBottom * PROPOSAL_STRENGTH_MAX_PERMILLE_V2);
}

/** The inverse, for painting the thumb and the two ticks. */
export function agentProposalStrengthOffsetV1(
  band: Readonly<{ top: number; bottom: number }>,
  permille: number,
): number {
  const span = band.bottom - band.top;
  if (!Number.isFinite(span) || span <= 0) return band.top;
  const fraction = clampAgentProposalStrengthPermilleV1(permille) / PROPOSAL_STRENGTH_MAX_PERMILLE_V2;
  return band.bottom - fraction * span;
}

export type AgentProposalStrengthKeyOutcomeV1 =
  | Readonly<{ kind: 'move'; strengthPermille: number }>
  /** Settle and approve the exact displayed value. `Enter` only. */
  | Readonly<{ kind: 'approve' }>
  /** Restore the proposal, revoke everything, apply nothing. `Escape` only. */
  | Readonly<{ kind: 'cancel' }>;

/**
 * The rail's complete keyboard vocabulary.
 *
 * `null` means "not ours" — the event is left entirely alone, including Space,
 * Page Up/Down, Tab, and every character key. Nothing outside `Enter` returns
 * `approve`: an arrow keyup is a preview, and Radix's ordinary value-commit is
 * never treated as consent.
 */
export function agentProposalStrengthKeyV1(
  event: Readonly<{ key: string; shiftKey?: boolean; altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }>,
  current: number,
): AgentProposalStrengthKeyOutcomeV1 | null {
  if (typeof event?.key !== 'string') return null;
  // A modified arrow is a browser or OS gesture, not a strength move.
  if (event.altKey === true || event.ctrlKey === true || event.metaKey === true) return null;
  const step = event.shiftKey === true
    ? AGENT_PROPOSAL_STRENGTH_LARGE_ARROW_PERMILLE_V1
    : AGENT_PROPOSAL_STRENGTH_ARROW_PERMILLE_V1;
  const move = (next: number): AgentProposalStrengthKeyOutcomeV1 =>
    Object.freeze({ kind: 'move' as const, strengthPermille: clampAgentProposalStrengthPermilleV1(next) });
  switch (event.key) {
    case 'ArrowLeft':
    case 'ArrowDown':
      return move(current - step);
    case 'ArrowRight':
    case 'ArrowUp':
      return move(current + step);
    case 'Home':
      return move(PROPOSAL_STRENGTH_MIN_PERMILLE_V2);
    case 'End':
      return move(PROPOSAL_STRENGTH_MAX_PERMILLE_V2);
    case 'Enter':
      return Object.freeze({ kind: 'approve' as const });
    case 'Escape':
      return Object.freeze({ kind: 'cancel' as const });
    default:
      return null;
  }
}

/**
 * Deterministic percentage text: an integer percentage has no decimal, anything
 * else has exactly one (657 per mille → `65.7%`). Never locale-formatted — the
 * same value must read the same in a test, a live region, and a screenshot.
 */
export function formatAgentProposalStrengthPercentV1(permille: number): string {
  const clamped = clampAgentProposalStrengthPermilleV1(permille);
  const percent = clamped / 10;
  return Number.isInteger(percent) ? `${percent}%` : `${percent.toFixed(1)}%`;
}

/**
 * The exact parameter rows, straight from the registry-derived values of the
 * proposal that was actually derived. Never recomputed from the thumb: a
 * clamped position must reveal the clamp, not pretend the numbers kept moving.
 */
export function agentProposalStrengthExactValueRowV1(
  value: ProposalStrengthVariantExactValueV1,
): string {
  const suffix = typeof value.suffix === 'string' ? value.suffix : '';
  return `${value.label} ${value.value.toString()}${suffix}`;
}

export function agentProposalStrengthExactValuesTextV1(
  values: readonly ProposalStrengthVariantExactValueV1[],
): string {
  return values.map(agentProposalStrengthExactValueRowV1).join(', ');
}
