import { copyFile, lstat, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { readSmbLockerPhotoNames, smbMailboxPhotoNames } from '../../../tests/runner/smb-development-photo-files';
import { batchInput, batchRead, refuseHeldOutPath } from '../batchJournal';
import { hash } from '../identity';
import { runCatalogueRelease } from '../release';
import { runCatalogue } from '../run';
import { runMethodFiles } from '../methodRun';

// This proof reads registered development filenames only; the folder commands see staging copies.
const [rootArg, receiptArg] = process.argv.slice(2);
if (!rootArg || !receiptArg) throw new Error('Supply a fresh .tmp staging path and numeric receipt path.');
const root = refuseHeldOutPath(resolve(rootArg));
const receiptPath = refuseHeldOutPath(resolve(receiptArg));
if (!root.startsWith(resolve('.tmp') + '/')) throw new Error('Use this checkout\'s .tmp directory.');
const smb = '/Users/josenunez/Projects/Photo Editor/tests/fixtures/photos/smb';
const names = [
  { folder: 'lockers-1000', names: await readSmbLockerPhotoNames(smb) },
  { folder: 'mailboxes', names: [...smbMailboxPhotoNames] },
];
await mkdir(root);
const input = join(root, 'input'); await mkdir(input);
const sourceRecords: { source: string; original: string; sha256: string }[] = [];
try {
  for (const group of names) for (const name of group.names) {
    let original = refuseHeldOutPath(join(smb, group.folder, name));
    if (group.folder === 'lockers-1000' && !await lstat(original).catch(() => null)) original = refuseHeldOutPath(join(smb, 'lockers', name));
    const bytes = await batchRead(original);
    const source = group.folder + '--' + name;
    await copyFile(await batchInput(original), join(input, source));
    sourceRecords.push({ source, original, sha256: hash(bytes) });
  }
  if (sourceRecords.length !== 142) throw new Error('Expected exactly 142 development originals.');
  const started = performance.now();
  const release = await runCatalogueRelease({ input, out: join(root, 'release') });
  const releaseMs = performance.now() - started;
  if (!release.complete) throw new Error('Release incomplete: ' + release.error);
  const manualStart = performance.now();
  // Reuse only the saved input plan; each manual stage computes into its own fresh directory.
  const prepared = await runCatalogue({ listings: join(root, 'release/listings.json'), spec: join(root, 'release/spec.json'),
    assets: input, out: join(root, 'manual-prepare'), resume: true, dryRun: false, only: [], shard: null, concurrency: 1 }, console.error);
  if (!prepared) throw new Error('Manual Prepare did not complete.');
  const approved = new Set(prepared.rows.filter(row => row.approvedForRelease).map(row => row.sourceImage));
  const held = [...new Set(prepared.rows.filter(row => row.status === 'held' && !row.approvedForRelease && !approved.has(row.sourceImage))
    .map(row => row.sourceImage))].sort();
  await writeFile(join(root, 'manual-held.json'), JSON.stringify(held));
  const look: unknown = JSON.parse(await readFile(join(root, 'release/remove-logo.look.json'), 'utf8'));
  const method = held.length ? await runMethodFiles({ method: look, input, out: join(root, 'manual-method'), sources: held,
    catalogueRelease: true, resume: true, jobs: 1 }) : null;
  const manualMs = performance.now() - manualStart;
  const mismatches: string[] = [];
  const rows = [];
  for (const record of sourceRecords) {
    const prepareRow = prepared.rows.find(row => row.sourceImage === record.source)!;
    const methodRow = method?.rows.find(row => row.source === record.source);
    const route = prepareRow.approvedForRelease ? 'prepare' : methodRow?.status === 'written' ? 'method' : null;
    const actual = release.rows.find(row => row.source === record.source)!;
    const expectedOutputs = route === 'prepare' ? prepareRow.outputs : route === 'method' ? methodRow!.outputs : [];
    const equal = actual.route === route && JSON.stringify(actual.outputs.map(output => output.sha256)) === JSON.stringify(expectedOutputs.map(output => output.sha256));
    for (const output of actual.outputs) if (hash(await batchRead(join(root, 'release', output.path))) !== output.sha256) throw new Error('Release output hash mismatch.');
    if (!equal) mismatches.push(record.source);
    rows.push({ ...record, route, status: actual.status, equal, outputHashes: actual.outputs.map(output => output.sha256), reasons: actual.reasons });
  }
  const resumedStart = performance.now();
  const resumed = await runCatalogueRelease({ input, out: join(root, 'release') });
  const resumeMs = performance.now() - resumedStart;
  const resumeEqual = JSON.stringify(resumed) === JSON.stringify(release);
  const receipt = { schema: 'catalogue-release-parity-v1', defaultRoute: true, providerRequests: 0, providerSpend: 0,
    count: rows.length, releaseMs, manualMs, resumeMs, released: release.released, held: release.held, logoKeptUnsafe: release.logoKeptUnsafe,
    prepareCalls: 3, methodCalls: held.length ? 3 : 0, reportRows: release.rows.length, mismatches, resumeEqual,
    holdGroups: release.holdGroups, rows };
  await writeFile(receiptPath, JSON.stringify(receipt, null, 2) + '\n');
  if (mismatches.length || !resumeEqual) throw new Error('Release/manual or resume parity failed.');
  console.log(JSON.stringify({ count: rows.length, released: release.released, held: release.held, mismatches: mismatches.length, resumeEqual }));
} finally {
  await rm(root, { recursive: true, force: true });
}
