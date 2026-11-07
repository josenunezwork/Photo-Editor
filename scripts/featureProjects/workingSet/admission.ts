import { join } from 'node:path';
import { isRecord } from '@/lib/guards';
import { exactKeys } from '../../graphicsPack/contract';
import { verify } from '../../productFeatures/workflow';
import { read, fence, unchanged, parseJsonBytes } from '../../productFeatures/io';
import { CAPS, demand, sha256, parseRow } from '../../productFeatures/contract';
import type { Admitted } from '../admission';
import { selections, type Options } from './options';

/** Reconstruct the whole producer once; selection never weakens its source/review checks. */
export async function admit(options: Options, checkStop: () => void) {
  checkStop(); selections(options.selected.join(','));
  const approvalBytes = await read(options.approval, CAPS.json);
  demand(sha256(approvalBytes) === options.digest, 'exact retained approval digest mismatch');
  const approval = parseJsonBytes(approvalBytes);
  exactKeys(approval, ['version', 'reviewDigest', 'selected', 'acknowledgeHolds']);
  demand(approval.version === 1 && Array.isArray(approval.selected) && approval.selected.length > 0
    && approval.selected.every(s => typeof s === 'string') && new Set(approval.selected).size === approval.selected.length
    && typeof approval.acknowledgeHolds === 'boolean', 'invalid approval');
  const approved = approval.selected;
  demand(options.selected.every(s => approved.includes(s)), 'target was not previously approved');
  const verified = await verify(options.work, checkStop);
  demand(approval.reviewDigest === verified.reviewDigest, 'approval is stale or belongs to another work');
  demand(!verified.plan.outcomes.some(o => o.status === 'hold') || (verified.plan.partial && approval.acknowledgeHolds), 'unacknowledged partial job');
  for (const key of approval.selected) demand(verified.plan.outcomes.filter(o => o.key === key && o.status === 'ready').length === 1, 'approval target is not uniquely ready');
  const targets: Admitted[] = [];
  for (const key of options.selected) {
    const matches = verified.plan.outcomes.filter(o => o.key === key);
    demand(matches.length === 1, 'selected target is not unique');
    const outcome = matches[0]!;
    demand(outcome.status === 'ready' && outcome.plan && outcome.file, 'target is not ready');
    demand(!outcome.plan.hero.keepClear, 'native heroKeepClear scope is held pending separate protected-pixel UI qualification');
    const rows = verified.inputs.job.rows.filter(r => isRecord(r) && r.id === outcome.id);
    demand(rows.length === 1, 'selected source row is not unique');
    const row = parseRow(rows[0], outcome.plan.source.width, outcome.plan.source.height);
    const original = await read(join(verified.inputs.photoRoot, row.photo), CAPS.photo);
    demand(sha256(original) === row.sha256, 'original source changed');
    const approvedPng = await read(join(verified.folder.path, outcome.file), 32 * CAPS.json);
    demand(sha256(approvedPng) === outcome.sha256, 'approved PNG changed');
    targets.push({ ...verified, outcome, row, original, approvedPng, approvalBytes });
  }
  return { ...verified, targets, approvalBytes };
}
export async function finish(v: Awaited<ReturnType<typeof admit>>, options: Options) {
  await unchanged(v.folder.path, v.before); await fence(v.inputs);
  for (const target of v.targets) {
    demand(sha256(await read(join(v.inputs.photoRoot, target.row.photo), CAPS.photo)) === target.row.sha256, 'selected source changed');
    demand(sha256(await read(join(v.folder.path, target.outcome.file!), 32 * CAPS.json)) === target.outcome.sha256, 'selected flat changed');
  }
  demand((await read(options.approval, CAPS.json)).equals(v.approvalBytes), 'approval changed during working set');
}
