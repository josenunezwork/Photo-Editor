import { join, relative, isAbsolute, dirname } from 'node:path';
import { lstat } from 'node:fs/promises';
import { isRecord } from '@/lib/guards';
import { localPath, outputPath, snapshot } from '../../graphicsIntake/paths';
import { createOutput } from '../../graphicsPack/files';
import { admitRelease, canonical, demand, hash, json, LIMITS, type ChangesReport, type EditionRelease, type ReleaseFile } from './contract';
import { read, checkedFile, makeFolders, outputIdentity, stableTree, tree, writePath, type Tree } from './io';
import { verifySource } from './source';
import { compareReleases } from './compare';
import { publicReports } from './report';
import { verifyArchive, writeArchive, type Member } from './archive';

interface Source { root: string; release: EditionRelease; state: Tree; sheet?: Buffer }
interface Lineage { version: 1; previous: string; current: string; previousSha256: string; currentSha256: string }
interface Prepared { previous: Source; current: Source; report: ChangesReport; reports: Map<string, Buffer>; lineage: Lineage }
interface Manifest { version: 1; type: 'campaign-changes-package'; reportSha256: string; lineageSha256: string; public: Member[]; zip: Member }

async function source(root: string): Promise<Source> {
  await outsideGit(join(root, 'public'));
  const state: Tree = new Map([[root, await snapshot(root)], [join(root, 'private'), await snapshot(join(root, 'private'))]]);
  const release = admitRelease(await verifySource(root));
  for (const [path, before] of await tree(join(root, 'public'), release.files.map(file => file.path))) state.set(path, before);
  let sheet: Buffer | undefined;
  for (const file of release.files) {
    const bytes = await checkedFile(root, file);
    if (file.kind === 'line-sheet') sheet = bytes;
  }
  await stableTree(state);
  return { root, release, state, sheet };
}
async function prepare(previousInput: string, currentInput: string): Promise<Prepared> {
  const previous = await source(localPath(previousInput)), current = await source(localPath(currentInput));
  const report = compareReleases(previous.release, current.release, { previous: previous.sheet, current: current.sheet });
  const reports = publicReports(report);
  for (const bytes of reports.values()) demand(bytes.length <= LIMITS.jsonBytes, 'report-byte-cap');
  const lineage: Lineage = { version: 1, previous: previous.root, current: current.root,
    previousSha256: report.previous.releaseSha256, currentSha256: report.current.releaseSha256 };
  return { previous, current, report, reports, lineage };
}
async function stableSources(prepared: Prepared): Promise<void> {
  for (const input of [prepared.previous, prepared.current]) {
    demand(canonical(admitRelease(await verifySource(input.root))) === canonical(input.release), 'release-changed-during-packaging');
    for (const file of input.release.files) await checkedFile(input.root, file);
    await stableTree(input.state);
  }
}
function members(prepared: Prepared): Member[] {
  const selected = new Set(prepared.report.included);
  return [...prepared.current.release.files.filter(file => selected.has(file.path)).map(({ path, sha256, bytes }) => ({ path, sha256, bytes })),
    ...[...prepared.reports].map(([path, bytes]) => ({ path, sha256: hash(bytes), bytes: bytes.length }))].sort((a, b) => a.path < b.path ? -1 : 1);
}
function expectedFiles(prepared: Prepared, completed: boolean): string[] {
  return [...members(prepared).map(member => 'public/' + member.path), 'private/lineage.json', 'client-changes.zip',
    ...(completed ? ['manifest.json', 'COMPLETE.json'] : [])];
}
async function publicBytes(root: string, member: Member): Promise<Buffer> {
  const bytes = await read(join(root, 'public', member.path), LIMITS.fileBytes);
  demand(bytes.length === member.bytes && hash(bytes) === member.sha256, 'public-package-digest-mismatch');
  return bytes;
}
async function checkPayload(root: string, prepared: Prepared): Promise<{ public: Member[]; zip: Member }> {
  const payload = members(prepared);
  for (const member of payload) {
    const bytes = await publicBytes(root, member);
    const report = prepared.reports.get(member.path);
    if (report) demand(bytes.equals(report), 'revision-report-replay-mismatch');
  }
  const zip = await verifyArchive(join(root, 'client-changes.zip'), payload, member => publicBytes(root, member));
  return { public: payload, zip };
}
function manifest(prepared: Prepared, payload: { public: Member[]; zip: Member }): Manifest {
  return { version: 1, type: 'campaign-changes-package', reportSha256: hash(json(prepared.report)),
    lineageSha256: hash(json(prepared.lineage)), ...payload };
}
function completion(record: Manifest): Buffer {
  return json({ version: 1, type: 'campaign-changes-complete', manifestSha256: hash(json(record)) });
}
function disjoint(output: string, sourceRoot: string): void {
  const child = relative(output, sourceRoot), parent = relative(sourceRoot, output);
  const inside = (path: string): boolean => !path || (!isAbsolute(path) && path !== '..' && !path.startsWith('../'));
  demand(!inside(child) && !inside(parent), 'release-and-output-must-be-disjoint');
}
async function outsideGit(path: string): Promise<void> {
  for (let parent = dirname(path);;) {
    const git = await lstat(join(parent, '.git')).catch((error: unknown) => {
      if (isRecord(error) && error.code === 'ENOENT') return null;
      throw error;
    });
    demand(!git, 'campaign-artifacts-must-stay-outside-git');
    const next = dirname(parent); if (next === parent) return; parent = next;
  }
}

export async function createChanges(options: { previous: string; current: string; out: string }): Promise<ChangesReport> {
  const previousRoot = localPath(options.previous), currentRoot = localPath(options.current);
  const output = await outputPath(options.out, previousRoot);
  await outputPath(options.out, currentRoot);
  disjoint(output, previousRoot); disjoint(output, currentRoot);
  await outsideGit(output);
  const prepared = await prepare(previousRoot, currentRoot);
  const expected = members(prepared), bytes = expected.reduce((sum, file) => sum + file.bytes, 0);
  demand(bytes <= LIMITS.totalBytes + 3 * LIMITS.jsonBytes, 'package-byte-cap');
  const root = await createOutput(output, bytes * 2 + LIMITS.jsonBytes);
  await makeFolders(root, [...expected.map(file => 'public/' + file.path), 'private/lineage.json']);
  await writePath(root, 'private/lineage.json', json(prepared.lineage));
  const current = new Map<string, ReleaseFile>(prepared.current.release.files.map(file => [file.path, file]));
  for (const member of expected) {
    const bytes = prepared.reports.get(member.path) ?? await checkedFile(prepared.current.root, current.get(member.path)!);
    await writePath(root, 'public/' + member.path, bytes);
  }
  await writeArchive(root, expected, member => publicBytes(output, member));
  const state = await tree(output, expectedFiles(prepared, false));
  const payload = await checkPayload(output, prepared);
  demand((await read(join(output, 'private/lineage.json'), LIMITS.jsonBytes)).equals(json(prepared.lineage)), 'lineage-changed');
  await stableSources(prepared);
  await stableTree(state);
  const record = manifest(prepared, payload);
  await writePath(root, 'manifest.json', json(record));
  await stableTree(new Map([...state].filter(([path]) => path !== output)));
  const finalState = await tree(output, [...expectedFiles(prepared, false), 'manifest.json']);
  demand(canonical(await checkPayload(output, prepared)) === canonical(payload), 'payload-changed-before-completion');
  demand((await read(join(output, 'manifest.json'), LIMITS.jsonBytes)).equals(json(record)), 'manifest-changed-before-completion');
  demand((await read(join(output, 'private/lineage.json'), LIMITS.jsonBytes)).equals(json(prepared.lineage)), 'lineage-changed');
  await stableSources(prepared); await stableTree(finalState);
  // Completion is absent until every source, copied file and archive byte has replayed.
  await writePath(root, 'COMPLETE.json', completion(record));
  return prepared.report;
}

export async function verifyChanges(input: string): Promise<ChangesReport> {
  const output = localPath(input);
  await outputIdentity(output);
  const raw = await read(join(output, 'private/lineage.json'), LIMITS.jsonBytes);
  const value: unknown = JSON.parse(raw.toString('utf8'));
  demand(isRecord(value) && value.version === 1 && typeof value.previous === 'string' && typeof value.current === 'string', 'invalid-lineage-version-or-roots');
  const previous = localPath(value.previous), current = localPath(value.current);
  disjoint(output, previous); disjoint(output, current);
  const prepared = await prepare(previous, current);
  demand(raw.equals(json(prepared.lineage)), 'lineage-replay-mismatch');
  const state = await tree(output, expectedFiles(prepared, true));
  const payload = await checkPayload(output, prepared);
  const record = manifest(prepared, payload);
  demand((await read(join(output, 'manifest.json'), LIMITS.jsonBytes)).equals(json(record)), 'manifest-replay-mismatch');
  demand((await read(join(output, 'COMPLETE.json'), LIMITS.jsonBytes)).equals(completion(record)), 'completion-replay-mismatch');
  await stableSources(prepared); await stableTree(state);
  return prepared.report;
}
