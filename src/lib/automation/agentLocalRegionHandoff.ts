/**
 * One-shot, memory-only navigation intent from Agent Run into the existing
 * human-owned local region workflow. It carries no mask, coordinates,
 * treatment, consent, approval, provider output, or execution authority.
 */

export interface AgentLocalRegionHandoffV1 {
  readonly projectId: string;
  readonly documentRefId: string;
  readonly reviewedGoal: string;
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
