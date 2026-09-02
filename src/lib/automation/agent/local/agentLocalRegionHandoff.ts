import { dispatchAgentSelectRectProposalV2 } from '@/lib/automation/agent/selection/agentSelectionProposalV2';

/**
 * One-shot, memory-only navigation intent from Agent Run into the existing
 * human-owned local region workflow. It carries no mask, coordinates,
 * treatment, consent, approval, provider output, or execution authority.
 */

export interface AgentLocalRegionHandoffV1 {
  readonly projectId: string;
  readonly documentRefId: string;
  readonly reviewedGoal: string;
  readonly suggestion?: Readonly<{ rect: Readonly<{ x: number; y: number; width: number; height: number }>; selectionMutation: false }>;
}

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u;
const GOAL_FORBIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u;
let pending: AgentLocalRegionHandoffV1 | null = null;

function safeId(value: unknown): string | null {
  return typeof value === 'string' && SAFE_ID.test(value) && !INVISIBLE.test(value) ? value : null;
}

function safeGoal(value: unknown): string | null {
  if (typeof value !== 'string' || value.length < 1 || value.length > 2_000 || GOAL_FORBIDDEN.test(value)) return null;
  const normalized = value.normalize('NFKC').trim();
  return normalized.length > 0 && normalized.length <= 2_000 ? normalized : null;
}

export function stageAgentLocalRegionHandoffV1(value: {
  readonly projectId: unknown;
  readonly documentRefId: unknown;
  readonly reviewedGoal: unknown;
}): boolean {
  const projectId = safeId(value.projectId);
  const documentRefId = safeId(value.documentRefId);
  const reviewedGoal = safeGoal(value.reviewedGoal);
  if (!projectId || !documentRefId || !reviewedGoal) return false;
  pending = Object.freeze(Object.assign(Object.create(null), { projectId, documentRefId, reviewedGoal })) as AgentLocalRegionHandoffV1;
  return true;
}

/**
 * Production bridge for a bounded provider rectangle. Its rectangle is used
 * solely as a display-only manual-review suggestion; it never becomes
 * selection, mask, treatment, or execution authority.
 */
export function stageAgentSelectRectLocalRegionReviewV2(value: {
  readonly proposal: unknown;
  readonly bounds: Readonly<{ width: number; height: number }>;
  readonly projectId: unknown;
  readonly documentRefId: unknown;
  readonly reviewedGoal: unknown;
}): boolean {
  try {
  const proposal = value.proposal !== null && typeof value.proposal === 'object'
    ? (() => { const source = value.proposal as Record<string, unknown>; const rect = Object.getOwnPropertyDescriptor(source, 'rect')?.value; const rectSource = rect !== null && typeof rect === 'object' ? rect as Record<string, unknown> : null; return { version: Object.getOwnPropertyDescriptor(source, 'version')?.value, disposition: Object.getOwnPropertyDescriptor(source, 'disposition')?.value, rect: rectSource ? { x: Object.getOwnPropertyDescriptor(rectSource, 'x')?.value, y: Object.getOwnPropertyDescriptor(rectSource, 'y')?.value, width: Object.getOwnPropertyDescriptor(rectSource, 'width')?.value, height: Object.getOwnPropertyDescriptor(rectSource, 'height')?.value } : null }; })()
    : value.proposal;
  const review = dispatchAgentSelectRectProposalV2(proposal, value.bounds);
  if (!review || review.selectionMutation !== false) return false;
  const projectId = safeId(value.projectId), documentRefId = safeId(value.documentRefId), reviewedGoal = safeGoal(value.reviewedGoal);
  if (!projectId || !documentRefId || !reviewedGoal) return false;
  pending = Object.freeze(Object.assign(Object.create(null), { projectId, documentRefId, reviewedGoal, suggestion: Object.freeze({ rect: Object.freeze({ ...review.rect }), selectionMutation: false as const }) })) as AgentLocalRegionHandoffV1;
  return true;
  } catch { return false; }
}

export function consumeAgentLocalRegionHandoffV1(projectId: string): AgentLocalRegionHandoffV1 | null {
  if (!pending || pending.projectId !== projectId) return null;
  const result = pending;
  pending = null;
  return result;
}

/**
 * Non-destructive render read. React development Strict Mode may initialize a
 * component more than once before its committed effect consumes the handoff.
 */
export function peekAgentLocalRegionHandoffV1(projectId: string): AgentLocalRegionHandoffV1 | null {
  return pending?.projectId === projectId ? pending : null;
}

/** Test and terminal-recovery seam; ordinary handoffs consume themselves. */
export function clearAgentLocalRegionHandoffV1(): void {
  pending = null;
}
