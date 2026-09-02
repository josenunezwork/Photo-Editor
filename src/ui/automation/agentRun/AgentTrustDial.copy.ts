import type { AgentOperationClassV1 } from '@/lib/automation/agent/operation/agentOperationAllowlist';

export interface AgentTrustDialAllowlistClassCopyV1 {
  readonly label: string;
  readonly covers: string;
  readonly doesNotCover: string;
}

export const AGENT_TRUST_DIAL_DISCLOSED_OPERATION_CLASSES_V1 = Object.freeze([
  'non-destructive-effects',
  'layer-properties',
  'selection-algebra',
  'layer-mask-authoring',
  'text-creation',
] as const satisfies readonly AgentOperationClassV1[]);

export type AgentTrustDialDisclosedOperationClassV1 =
  (typeof AGENT_TRUST_DIAL_DISCLOSED_OPERATION_CLASSES_V1)[number];

const DISCLOSED_OPERATION_CLASSES = new Set<AgentOperationClassV1>(
  AGENT_TRUST_DIAL_DISCLOSED_OPERATION_CLASSES_V1,
);

export function isAgentTrustDialDisclosedOperationClassV1(
  operationClass: AgentOperationClassV1,
): operationClass is AgentTrustDialDisclosedOperationClassV1 {
  return DISCLOSED_OPERATION_CLASSES.has(operationClass);
}

/**
 * Operator-visible boundaries for every ADR 0010/0021 session grant. The
 * runtime coverage pin compares this table with the library's fail-closed
 * allowlist, so a later ADR widening cannot silently disappear from the dial.
 */
export const AGENT_TRUST_DIAL_ALLOWLIST_CLASS_COPY_V1: Readonly<
  Record<
    AgentTrustDialDisclosedOperationClassV1,
    AgentTrustDialAllowlistClassCopyV1
  >
> = Object.freeze({
  'non-destructive-effects': Object.freeze({
    label: 'Non-Destructive Effects',
    covers:
      'Covers adding, tuning, disabling, or removing scalar-safe adjustment and filter effects. No pixels are baked.',
    doesNotCover:
      'Does not cover pixel edits, selections, transforms, masks, text, exports, deletions, or any other class.',
  }),
  'layer-properties': Object.freeze({
    label: 'Layer Properties',
    covers:
      'Covers visibility, opacity, blend mode, and compatible adjustment-layer settings on an observed layer.',
    doesNotCover:
      'Does not cover creating, deleting, reordering, merging, or rasterizing layers, or any other class.',
  }),
  'selection-algebra': Object.freeze({
    label: 'Selection Algebra',
    covers:
      'Covers whole-document selection operations, local feather, grow, shrink, border, Color Range refinements, an observed active layer’s bounds or text outline, and selection slots you saved yourself.',
    doesNotCover:
      'Does not ask a provider to draw a target, name a layer, or name a color. Color Range uses only a human-established foreground, background, or last-picked color.',
  }),
  'layer-mask-authoring': Object.freeze({
    label: 'Layer Mask Authoring',
    covers:
      'Covers adding a white, black, or selection-shaped mask to the active layer, or disabling and re-enabling an existing mask. Every change is reversible through Undo.',
    doesNotCover:
      'Does not cover applying or deleting a mask, which remains a local task for a person.',
  }),
  'text-creation': Object.freeze({
    label: 'Text Creation',
    covers:
      'Covers adding reviewed text with font family, size, weight, stretch, tracking, line height, alignment, color, and italic choices.',
    doesNotCover:
      'Does not cover editing existing text, which remains a local editing task.',
  }),
});

export function agentTrustDialAllowLabelV1(label: string): string {
  return `Allow ${label} until milestone review`;
}

export function agentTrustDialMissingDisclosureV1(count: number): string {
  return count === 1
    ? 'This build cannot offer one allowlistable session grant because its review boundary is missing. Changes in that class still require individual review.'
    : `This build cannot offer ${String(count)} allowlistable session grants because their review boundaries are missing. Changes in those classes still require individual review.`;
}

export const AGENT_TRUST_DIAL_GRANT_FAILED_NOTICE_V1: Readonly<
  Record<'class-not-allowlistable' | 'invalid-clock', string>
> = Object.freeze({
  'class-not-allowlistable':
    'That operation class cannot be allowlisted. Destructive, spatial-pixel-writing, durable-output, whole-document geometry, and all other excluded classes require review before each change.',
  'invalid-clock': 'The session clock is unavailable, so no grant was made.',
});
