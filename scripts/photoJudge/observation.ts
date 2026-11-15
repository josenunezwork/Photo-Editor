import { CREATIVE_PARTNER_HOST_COPY as COPY } from '@/ui/automation/agentRun/creative/partner/host/creativePartnerHostCopy';

const pending = new Set<string>([COPY.loading, COPY.sourceChecking, COPY.pendingRequestCancelledChecking]);

/** Ask's source-admission refusals use its visible status region before a conversation exists. */
export function readAskResponse(root: ParentNode): string | null {
  const host = root.querySelector('[data-creative-partner-host="true"]');
  if (!host || host.querySelector('[data-ask-draft-label="true"]')) return null;
  const reply = host.querySelector('[data-ask-reply="true"]')?.textContent?.trim();
  if (reply) return reply;
  for (const status of host.querySelectorAll('[role="status"]')) {
    const text = status.textContent?.trim();
    if (text && !pending.has(text) && !status.closest('[hidden], [aria-hidden="true"], .hidden, .sr-only, [data-engine-connection], [data-ask-area-hint]')) return text;
  }
  return null;
}

export function requireReply(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw Error('Ask response was not a nonempty reply');
  return value.trim();
}
