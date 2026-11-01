import { createHash } from 'node:crypto';
import { parseGeneralImageModelRoutingPolicy } from '@/lib/automation/generalImage/modelRouting';
import type { GeneralImageModelRoutingPolicy } from '@/lib/automation/generalImage/types';

/** Binds a reviewed planner recipient and adapter to the complete priced routing policy. */
export function createPlannerRoutingPolicy(body: Omit<GeneralImageModelRoutingPolicy, 'policyId'>): GeneralImageModelRoutingPolicy {
  const normalized = parseGeneralImageModelRoutingPolicy({ policyId: '0'.repeat(64), ...body });
  if (!normalized) throw new Error('Invalid planner routing policy.');
  const { policyId: _placeholder, ...identity } = normalized;
  const policyId = createHash('sha256').update(JSON.stringify(identity)).digest('hex');
  return Object.freeze({ ...normalized, policyId });
}
