import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { verifyRelease } from '../campaignEditions/core/verified';
import { tree, fence, read, readJson } from '../campaignEditions/core/io';
import { source, parsePlan, release } from '../campaignEditions/core/contract';
import { localPath } from '../graphicsIntake/paths';
import { noSymlinks } from '../graphicsPack/files';
import { LIMITS, requireThat, digest, digestBytes, hash, type Inputs } from './contract';
import { parseCsv } from './csv';

async function mapIdentity(path: string): Promise<string> {
  await noSymlinks(path);
  const info = await lstat(path, { bigint: true });
  requireThat(info.isFile() && info.nlink === 1n && info.size > 0n && info.size <= BigInt(LIMITS.csv), 'unsafe-map-or-byte-cap');
  return [info.dev, info.ino, info.mode, info.nlink, info.size, info.mtimeNs, info.ctimeNs].join(':');
}
export async function inputs(releasePath: string, approved: string, csvPath: string): Promise<{ value: Inputs; unchanged: () => Promise<void> }> {
  const releaseRoot = localPath(releasePath), mapPath = localPath(csvPath), releaseApproval = hash(approved);
  const before = await tree(releaseRoot);
  // The fixed audited verifier checks PNG/PDF/ZIP bytes; the caller's separate pin is mandatory.
  const verified = await verifyRelease(releaseRoot);
  requireThat(verified.approval === releaseApproval, 'release-approval-pin-mismatch');
  const editionSource = source(await readJson(join(releaseRoot, 'private/source.json')));
  const editionPlan = parsePlan(await readJson(join(releaseRoot, 'private/plan.json')), editionSource);
  requireThat(digest(release(editionPlan, editionSource, releaseApproval)) === digest(verified), 'release-projection-changed');
  const identity = await mapIdentity(mapPath), bytes = await read(mapPath, LIMITS.csv);
  requireThat(await mapIdentity(mapPath) === identity, 'mapping-changed-during-read');
  const value: Inputs = { releaseRoot, releaseApproval, releaseTree: digest(before), mapPath,
    mapIdentity: identity, mapSha256: digestBytes(bytes), mapBytes: bytes.length, editionSource, editionPlan, routes: parseCsv(bytes) };
  const unchanged = async (): Promise<void> => {
    await fence(releaseRoot, before);
    requireThat(await mapIdentity(mapPath) === identity && digestBytes(await read(mapPath, LIMITS.csv)) === value.mapSha256
      && await mapIdentity(mapPath) === identity, 'mapping-changed-since-review');
  };
  await unchanged();
  return { value, unchanged };
}
