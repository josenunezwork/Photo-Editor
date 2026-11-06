import { running } from './stop';
import { join } from 'node:path';
import { lstat, unlink } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { checkedOutput, writeExclusive, type OutputFolder } from '../graphicsPack/files';
import { fresh, child, complete, tree, fence, fenceCompleted, read, exactFiles } from '../campaignEditions/core/io';
import { createZip, verifyZip } from '../campaignEditions/core/archive';
import { checkArtifact } from '../campaignEditions/core/artifacts';
import type { ReleaseFile } from '../campaignEditions/types';
import { localPath } from '../graphicsIntake/paths';
import { LIMITS, requireThat, hash, digestBytes, json, parseSaved, buildPlan, location, type Plan, type Store } from './contract';
import { preview, packetProof } from './proof';
import { inputs } from './source';
import { copy } from './copy';

const marker = (kind: 'plan' | 'delivery', approval: string) => ({ version: 1, kind: `campaign-locations-${kind}`, approval });
const started = { version: 1, kind: 'campaign-locations-incomplete', instruction: 'No sharing without successful pinned verification. Never reuse this directory.' };
function archiveFiles(store: Store): ReleaseFile[] {
  // The archive primitive's non-image byte class holds the bounded HTML; it does not invoke a PDF parser.
  return store.proof ? [...store.pngs, { ...store.proof, kind: 'line-sheet' }] : [];
}
function htmlFor(plan: Plan, store: Store): Buffer {
  return Buffer.from(packetProof(store.location, store.promotionIds.map(id => plan.inputs.editionPlan.rows.find(row => row.id === id)!), store.pngs));
}
async function assertBytes(path: string, bytes: Buffer): Promise<void> {
  requireThat((await read(path, bytes.length)).equals(bytes), 'location-output-content-mismatch');
}
async function planBytes(root: string, approved?: string): Promise<{ plan: Plan; approval: string }> {
  const bytes = await read(join(root, 'plan.json'), LIMITS.json), approval = digestBytes(bytes);
  if (approved !== undefined) requireThat(hash(approved) === approval, 'mapping-approval-pin-mismatch');
  const plan = parseSaved(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
  requireThat(bytes.equals(Buffer.from(json(plan))), 'noncanonical-plan');
  const html = Buffer.from(preview(plan)); requireThat(html.length <= LIMITS.json, 'preview-byte-cap');
  await assertBytes(join(root, 'preview.html'), html);
  return { plan, approval };
}
async function checkRoot(root: string, kind: 'plan' | 'delivery', approved?: string, completed = true): Promise<{ plan: Plan; approval: string; unchanged: () => Promise<void>; completedFence: () => Promise<void> }> {
  const before = await tree(root);
  const { plan, approval } = await planBytes(root, approved);
  await exactFiles(root, ['plan.json', 'preview.html', ...(kind === 'delivery' ? ['locations', 'receipt.json'] : []), ...(completed ? ['COMPLETE.json'] : [])]);
  if (completed) await assertBytes(join(root, 'COMPLETE.json'), Buffer.from(json(marker(kind, approval))));
  if (kind === 'delivery') {
    await exactFiles(join(root, 'locations'), plan.stores.filter(store => store.proof).map(store => store.location));
    const zips: { location: string; bytes: number; sha256: string }[] = [];
    for (const store of plan.stores) {
      running(); if (!store.proof) continue;
      const packet = join(root, 'locations', store.location), pub = join(packet, 'public');
      await exactFiles(packet, ['client.zip', 'public']);
      const channels = ['square', 'story', 'banner'].filter(channel => store.pngs.some(file => file.channel === channel));
      await exactFiles(pub, [...channels, 'proofs']);
      await exactFiles(join(pub, 'proofs'), ['index.html']);
      for (const channel of channels) await exactFiles(join(pub, channel), store.pngs.filter(file => file.channel === channel).map(file => `${file.rowId}.png`));
      for (const file of store.pngs) checkArtifact(await read(join(pub, file.path), LIMITS.png), file, 0);
      await assertBytes(join(pub, store.proof.path), htmlFor(plan, store));
      const zip = await verifyZip(packet, archiveFiles(store));
      requireThat(zip.bytes === store.zipBytes, 'zip-estimate-mismatch');
      zips.push({ location: store.location, ...zip });
    }
    await assertBytes(join(root, 'receipt.json'), Buffer.from(json(receipt(plan, approval, zips))));
  }
  running(); await fence(root, before);
  return { plan, approval, unchanged: () => fence(root, before), completedFence: () => fenceCompleted(root, before) };
}
function receipt(plan: Plan, approval: string, zips: { location: string; bytes: number; sha256: string }[]) {
  return { version: 1, kind: 'private-location-delivery-receipt', mappingApproval: approval, releaseApproval: plan.inputs.releaseApproval,
    totals: plan.totals, zips, rerenders: 0, productionProviderCost: 0, recipientIdentityVerified: false };
}
async function makeRoot(out: string, sources: string[], diskBytes: number): Promise<OutputFolder> {
  requireThat(diskBytes <= 2 * 1024 ** 3, 'disk-reservation-cap');
  running(); const root = await fresh(out, sources);
  try { await writeExclusive(root, 'INCOMPLETE.json', json(started)); }
  catch (error) { await failed(root); throw error; }
  return root;
}
async function finish(root: OutputFolder, kind: 'plan' | 'delivery', approval: string, sourceFence: () => Promise<void>) {
  running(); await sourceFence();
  const path = await checkedOutput(root, 'INCOMPLETE.json');
  await assertBytes(path, Buffer.from(json(started)));
  const before = await lstat(path, { bigint: true });
  await checkedOutput(root, 'INCOMPLETE.json');
  const current = await lstat(path, { bigint: true });
  requireThat(before.ino === current.ino && before.dev === current.dev, 'incomplete-marker-replaced');
  await unlink(path);
  const checked = await checkRoot(root.path, kind, approval, false);
  running(); await sourceFence(); await checked.unchanged();
  return complete(root, marker(kind, approval), async () => {
    const final = await checkRoot(root.path, kind, approval);
    running(); await sourceFence(); await checked.completedFence(); await final.unchanged();
    running(); return final;
  });
}
async function failed(root: OutputFolder): Promise<void> {
  await writeExclusive(root, 'FAILED.json', json({ version: 1, kind: 'campaign-locations-aborted', share: false })).catch(() => undefined);
}
async function writePlan(root: OutputFolder, plan: Plan): Promise<string> {
  const bytes = Buffer.from(json(plan)), html = Buffer.from(preview(plan));
  requireThat(html.length <= LIMITS.json, 'preview-byte-cap');
  await writeExclusive(root, 'plan.json', bytes); await writeExclusive(root, 'preview.html', html);
  return digestBytes(bytes);
}
export async function prepare(release: string, releaseApprove: string, map: string, out: string) {
  const source = await inputs(release, releaseApprove, map), plan = buildPlan(source.value);
  requireThat(Buffer.byteLength(preview(plan)) <= LIMITS.json, 'preview-byte-cap');
  await source.unchanged();
  const root = await makeRoot(out, [source.value.releaseRoot, source.value.mapPath], plan.totals.diskBytes);
  try {
    const approval = await writePlan(root, plan);
    return await finish(root, 'plan', approval, source.unchanged);
  } catch (error) { await failed(root); throw error; }
}
async function currentPlan(path: string, approved?: string) {
  const root = localPath(path), checked = await checkRoot(root, 'plan', approved);
  const source = await inputs(checked.plan.inputs.releaseRoot, checked.plan.inputs.releaseApproval, checked.plan.inputs.mapPath);
  requireThat(json(buildPlan(source.value)) === json(checked.plan), 'source-or-map-changed-since-prepare');
  const unchanged = async (): Promise<void> => { await source.unchanged(); await checked.unchanged(); };
  await unchanged(); return { ...checked, unchanged };
}
export async function review(path: string) { return currentPlan(path); }
export async function publish(path: string, approved: string, out: string) {
  hash(approved);
  const checked = await currentPlan(path, approved), { plan } = checked;
  requireThat(plan.totals.zips > 0, 'no-ready-location-packets');
  const root = await makeRoot(out, [localPath(path), plan.inputs.releaseRoot, plan.inputs.mapPath], plan.totals.diskBytes);
  try {
    const approval = await writePlan(root, plan), locations = await child(root, 'locations');
    const zips: { location: string; bytes: number; sha256: string }[] = [];
    for (const store of plan.stores) {
      running(); if (!store.proof) continue;
      const packet = await child(locations, store.location), pub = await child(packet, 'public');
      const folders = new Map<string, OutputFolder>();
      for (const channel of ['square', 'story', 'banner']) if (store.pngs.some(file => file.channel === channel)) folders.set(channel, await child(pub, channel));
      for (const file of store.pngs) {
        await checkedOutput(root, 'identity-check'); await checkedOutput(packet, 'identity-check');
        const bytes = await read(join(plan.inputs.releaseRoot, 'public', file.path), LIMITS.png);
        requireThat(bytes.length === file.bytes && digestBytes(bytes) === file.sha256, 'source-png-changed');
        await writeExclusive(folders.get(file.channel!)!, `${file.rowId}.png`, bytes);
      }
      const proofs = await child(pub, 'proofs'); await writeExclusive(proofs, 'index.html', htmlFor(plan, store));
      await checkedOutput(root, 'identity-check');
      const zip = await createZip(packet, archiveFiles(store));
      requireThat(zip.bytes === store.zipBytes, 'zip-size-mismatch'); zips.push({ location: store.location, ...zip });
    }
    await writeExclusive(root, 'receipt.json', json(receipt(plan, approval, zips)));
    return await finish(root, 'delivery', approval, checked.unchanged);
  } catch (error) { await failed(root); throw error; }
}
export async function verify(out: string, approved: string) {
  running(); hash(approved); return checkRoot(localPath(out), 'delivery', approved);
}
export async function selectedProof(out: string, approved: string, key: string) {
  const selected = location(key), checked = await verify(out, approved);
  const store = checked.plan.stores.find(store => store.location === selected);
  requireThat(store?.proof, 'location-has-no-packet');
  await checked.unchanged();
  return { location: selected, proof: pathToFileURL(join(localPath(out), 'locations', selected, 'public', 'proofs', 'index.html')).href,
    zip: join(localPath(out), 'locations', selected, 'client.zip'), instruction: copy.openNotice };
}
