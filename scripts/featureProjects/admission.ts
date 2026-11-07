import { isRecord } from '@/lib/guards';
import { join } from 'node:path';
import { exactKeys } from '../graphicsPack/contract';
import { verify } from '../productFeatures/workflow';
import { read, fence, unchanged, parseJsonBytes } from '../productFeatures/io';
import { CAPS, demand, sha256, parseRow } from '../productFeatures/contract';
import type { Options } from './workflow';

export async function admit(options: Options, checkStop: () => void = () => {}) {
  checkStop();
  const approvalBytes = await read(options.approval, CAPS.json);
  demand(sha256(approvalBytes) === options.digest, 'exact retained approval digest mismatch');
  const approval: unknown = parseJsonBytes(approvalBytes);
  exactKeys(approval, ['version', 'reviewDigest', 'selected', 'acknowledgeHolds']);
  demand(approval.version === 1 && Array.isArray(approval.selected) && approval.selected.length > 0
    && approval.selected.every(s => typeof s === 'string') && new Set(approval.selected).size === approval.selected.length
    && typeof approval.acknowledgeHolds === 'boolean', 'invalid approval');
  demand(approval.selected.includes(options.select), 'target was not previously approved');
  const verified = await verify(options.work, checkStop);
  demand(approval.reviewDigest === verified.reviewDigest, 'approval is stale or belongs to another work');
  demand(!verified.plan.outcomes.some(o => o.status === 'hold') || (verified.plan.partial && approval.acknowledgeHolds), 'unacknowledged partial job');
  for (const key of approval.selected) demand(verified.plan.outcomes.some(o => o.key === key && o.status === 'ready'), 'approval includes an unready target');
  const outcome = verified.plan.outcomes.find(o => o.key === options.select);
  demand(outcome?.status === 'ready' && outcome.plan && outcome.file, 'target is not ready');
  demand(!outcome.plan.hero.keepClear, 'native heroKeepClear scope is held pending separate protected-pixel UI qualification');
  const raw = verified.inputs.job.rows.find(r => isRecord(r) && r.id === outcome.id);
  demand(raw, 'missing selected row');
  const row = parseRow(raw, outcome.plan.source.width, outcome.plan.source.height);
  const original = await read(join(verified.inputs.photoRoot, row.photo), CAPS.photo);
  demand(sha256(original) === row.sha256, 'original source changed');
  const approvedPng = await read(join(verified.folder.path, outcome.file), 32 * CAPS.json);
  demand(sha256(approvedPng) === outcome.sha256, 'approved PNG changed');
  return { ...verified, outcome, row, original, approvedPng, approvalBytes };
}
export type Admitted = Awaited<ReturnType<typeof admit>>;
export async function finish(v: Admitted, options: Options) {
  await unchanged(v.folder.path, v.before); await fence(v.inputs);
  demand((await read(options.approval, CAPS.json)).equals(v.approvalBytes), 'approval changed during preparation');
}
