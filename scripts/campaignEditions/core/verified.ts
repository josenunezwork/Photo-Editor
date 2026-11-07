import { join } from 'node:path';
import { localPath } from '../../graphicsIntake/paths';
import { exactKeys } from '../../graphicsPack/contract';
import { CAPS, digest, hash, parsePlan, release, requireThat, source, type Plan, type SourceRecord } from './contract';
import { assertJson, exactFiles, exactPublic, fence, fenceCompleted, read, readJson, tree } from './io';
import { completion, proof, seal } from './proof';
import { checkArtifact } from './artifacts';
import { verifyZip } from './archive';
import type { EditionRelease } from '../types';

export interface CheckedPlan { plan: Plan; source: SourceRecord; approval: string; unchanged: () => Promise<void>; unchangedAfterCompletion: () => Promise<void>; preparation?: Record<string, unknown> }
/** No saved path or module name is used to load source assets or executable code. */
export async function checked(root: string, kind: 'plan' | 'release', approved?: string, completed = true): Promise<CheckedPlan> {
  const before = await tree(root, CAPS.publicBytes * 2 + 32 * CAPS.json);
  await exactFiles(root, ['private', 'public', 'proof.html', ...(kind === 'release' ? ['manifest.json', 'client.zip'] : []), ...(completed ? ['COMPLETE.json'] : [])]);
  await exactFiles(join(root, 'private'), ['source.json', 'plan.json', 'approval.json']);
  const provenance = source(await readJson(join(root, 'private', 'source.json')));
  await assertJson(join(root, 'private', 'source.json'), provenance);
  const plan = parsePlan(await readJson(join(root, 'private', 'plan.json')), provenance);
  await assertJson(join(root, 'private', 'plan.json'), plan);
  const html = await read(join(root, 'proof.html'), CAPS.json);
  // Reconstruct both fixed templates: sealed v1 roots retain their exact proof and approval bytes.
  const proofVersion = (plan.version === 2 ? [3] as const : [1, 2] as const).find(version => html.equals(Buffer.from(proof(plan, provenance, version))));
  requireThat(proofVersion !== undefined, 'reviewed-proof-mismatch');
  const approval = seal(plan, provenance, proofVersion);
  if (approved !== undefined) requireThat(hash(approved) === approval.approval, 'approval-digest-mismatch');
  await assertJson(join(root, 'private', 'approval.json'), approval);
  await exactPublic(join(root, 'public'), plan.files.map(f => f.path));
  for (const file of plan.files) checkArtifact(await read(join(root, 'public', file.path), file.kind === 'channel' ? CAPS.png : CAPS.pdf), file, plan.pages.length);
  if (kind === 'plan') { if (completed) await assertJson(join(root, 'COMPLETE.json'), completion(approval.approval)); }
  else {
    await assertJson(join(root, 'manifest.json'), release(plan, provenance, approval.approval));
    const zip = await verifyZip(root, plan.files);
    if (completed) await assertJson(join(root, 'COMPLETE.json'), { version: 1, kind: 'campaign-release', approval: approval.approval, zip });
  }
  await fence(root, before);
  return { plan, source: provenance, approval: approval.approval, unchanged: () => fence(root, before),
    unchangedAfterCompletion: () => fenceCompleted(root, before) };
}
export async function reviewPlan(dir: string): Promise<CheckedPlan> { return checked(localPath(dir), 'plan'); }
export async function verifyRelease(dir: string): Promise<EditionRelease> {
  const root = localPath(dir);
  const marker = await readJson(join(root, 'COMPLETE.json'));
  exactKeys(marker, ['version', 'kind', 'approval', 'zip']);
  requireThat(marker.version === 1 && marker.kind === 'campaign-release', 'release-not-complete'); hash(marker.approval);
  const result = await checked(root, 'release', hash(marker.approval));
  requireThat(digest(marker) === digest(await readJson(join(root, 'COMPLETE.json'))), 'completion-changed-during-verification');
  await result.unchanged();
  return release(result.plan, result.source, result.approval);
}
