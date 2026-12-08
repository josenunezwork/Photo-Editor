import { spawn } from 'node:child_process';
import { copyFile, lstat, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, posix, relative, resolve } from 'node:path';
import { readSmbLockerPhotoNames, smbMailboxPhotoNames } from '../../../tests/runner/smb-development-photo-files';
import { batchInput, batchRead, refuseHeldOutPath } from '../batchJournal';
import { canonical, hash } from '../identity';
import type { MethodRunRow } from '../methodRun';
import { combineReleaseReport, releaseFallbackEdge, releaseShorterEdge } from '../release';
import type { ImageRow } from '../report';

// This proof reads registered development filenames only; the folder commands see staging copies.
// The hand route runs the documented steps of docs/manual/catalogue.md as separate CLI processes
// with inputs written the way that page writes them, so nothing is shared with the command's run.
const [rootArg, receiptArg, smbArg] = process.argv.slice(2);
if (!rootArg || !receiptArg) throw new Error('Supply a fresh .tmp staging path, a numeric receipt path and optionally the smb root.');
const root = refuseHeldOutPath(resolve(rootArg));
const receiptPath = refuseHeldOutPath(resolve(receiptArg));
const smb = refuseHeldOutPath(resolve(smbArg ?? 'tests/fixtures/photos/smb'));
if (!root.startsWith(resolve('.tmp') + '/')) throw new Error('Use this checkout\'s .tmp directory.');

function cli(script: string, args: readonly string[]): Promise<{ code: number; stdout: string }> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, ['node_modules/vite-node/vite-node.mjs', script, ...args], { stdio: ['ignore', 'pipe', 'inherit'] });
    const chunks: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.on('error', fail);
    child.on('close', code => done({ code: code ?? 1, stdout: Buffer.concat(chunks).toString('utf8') }));
  });
}
async function step(script: string, args: readonly string[], codes: readonly number[]) {
  const result = await cli(script, args);
  if (!codes.includes(result.code)) throw new Error(`${script} ${args[0] ?? ''} exited ${result.code}.`);
  return result;
}
const json = async <T>(path: string): Promise<T> => JSON.parse(await readFile(path, 'utf8')) as T;
const firstLine = (text: string | undefined) => text?.split('\n', 1)[0]!.trim();
type PrepareManifest = { rows: ImageRow[] };
type MethodReceipt = { methodDigest: string; rows: MethodRunRow[] };
const prepareFacts = (row: ImageRow, lines: (text: string | undefined) => string | undefined) => ({
  status: row.status, approvedForRelease: row.approvedForRelease, holdReason: lines(row.holdReason), sourceSha256: row.sourceSha256,
  exceptions: row.exceptions.map(e => ({ reason: lines(e.reason), blocking: e.blocking })), outputs: row.outputs.map(o => o.sha256),
});
const methodFacts = (row: MethodRunRow, lines: (text: string | undefined) => string | undefined) => ({
  status: row.status, holdReason: lines(row.holdReason), failures: row.failures.map(lines), outputs: row.outputs.map(o => o.sha256),
  logo: (row.execution as { catalogueLogo?: { status?: string } } | undefined)?.catalogueLogo?.status ?? null,
});

const names = [
  { folder: 'lockers-1000', names: await readSmbLockerPhotoNames(smb) },
  { folder: 'mailboxes', names: [...smbMailboxPhotoNames] },
];
await mkdir(root);
const input = join(root, 'input'); await mkdir(input);
const sourceRecords: { source: string; original: string; sha256: string }[] = [];
const shorterEdges: (number | null)[] = [];
try {
  for (const group of names) for (const name of group.names) {
    let original = refuseHeldOutPath(join(smb, group.folder, name));
    if (group.folder === 'lockers-1000' && !await lstat(original).catch(() => null)) original = refuseHeldOutPath(join(smb, 'lockers', name));
    const bytes = await batchRead(original);
    const source = group.folder + '--' + name;
    await copyFile(await batchInput(original), join(input, source));
    sourceRecords.push({ source, original: relative(smb, original), sha256: hash(bytes) });
    shorterEdges.push(releaseShorterEdge(bytes));
  }
  if (sourceRecords.length !== 142) throw new Error('Expected exactly 142 development originals.');

  const out = join(root, 'release');
  const started = performance.now();
  const command = await step('scripts/catalogue/releaseCli.ts', ['--in', input, '--out', out], [0, 2]);
  const releaseMs = performance.now() - started;
  const release = JSON.parse(command.stdout) as ReturnType<typeof combineReleaseReport>;
  if (!release.complete || command.code !== release.exitCode) throw new Error('Release incomplete: ' + release.error);
  if (canonical(await json(join(out, 'report.json'))) !== canonical(release)) throw new Error('Printed and saved reports differ.');

  const manualStart = performance.now();
  const work = join(root, 'manual'); await mkdir(work);
  const files = sourceRecords.map(record => record.source).sort();
  // The documented hand route sizes its Look the way the command's default does.
  const edge = releaseFallbackEdge(shorterEdges);
  await writeFile(join(work, 'listings.json'), JSON.stringify({
    listings: files.map((path, i) => ({ id: `product-${i + 1}`, title: `Product ${i + 1}`, images: [{ path }] })),
  }, null, 2));
  await writeFile(join(work, 'spec.json'), JSON.stringify({
    version: 1, background: '#ffffff', shadow: 'keep', sizes: [{ name: 'square', width: edge, height: edge }],
    format: 'jpeg', quality: 95, framing: { rule: 'centre', margin: 0.075 }, mark: null, filename: '{listingId}-{n}.{ext}',
    blockingQc: ['segmentation', 'drift', 'halo', 'fill', 'centre', 'background'], stages: { separation: 'editor', tone: 'match' },
  }, null, 2));
  await step('scripts/catalogue/cli.ts', ['--listings', join(work, 'listings.json'), '--assets', input, '--spec', join(work, 'spec.json'),
    '--out', join(work, 'prepared'), '--local-only', '--on-error', 'report-and-continue', '--resume'], [0]);
  const manifest = await json<PrepareManifest>(join(work, 'prepared/manifest.json'));
  if (!manifest.rows.every(row => row.complete === true)) throw new Error('Manual Prepare did not complete.');
  const sourcePath = (row: ImageRow) => posix.normalize(row.sourceImage);
  const approved = new Set(manifest.rows.filter(row => row.approvedForRelease === true).map(sourcePath));
  const held = [...new Set(manifest.rows.filter(row => row.status === 'held' && row.approvedForRelease === false)
    .map(sourcePath).filter(path => !approved.has(path)))];
  await writeFile(join(work, 'prepare-held-sources.json'), JSON.stringify(held, null, 2) + '\n');
  await writeFile(join(work, 'witness-sources.json'), JSON.stringify(files, null, 2) + '\n');
  const look = join(work, 'remove-logo.look.json');
  await step('scripts/method.ts', ['create', '--file', look, '--name', 'Catalogue fallback', '--size', `${edge}x${edge}`,
    '--background', '#ffffff', '--margin', '0.075', '--shadow', 'keep', '--remove-logo'], [0]);
  // The command runs Method with one worker; the hand route names the same worker count.
  if (held.length) await step('scripts/method.ts', ['run', '--method', look, '--in', input, '--out', join(work, 'method'),
    '--sources', '@' + join(work, 'prepare-held-sources.json'), '--witness-sources', '@' + join(work, 'witness-sources.json'), '--catalogue-release', '--json', '--jobs', '1'], [0, 2]);
  const manualMs = performance.now() - manualStart;
  const handMethod = held.length ? await json<MethodReceipt>(join(work, 'method/receipt.json')) : null;
  const commandManifest = await json<PrepareManifest>(join(out, 'prepared/manifest.json'));
  const commandMethod = held.length ? await json<MethodReceipt>(join(out, 'method/receipt.json')) : null;

  const mismatches: string[] = [];
  const commandHeld = await json<string[]>(join(out, 'prepare-held-sources.json'));
  if (canonical([...held].sort()) !== canonical(commandHeld)) mismatches.push('prepare-held-sources');
  if (handMethod?.methodDigest !== commandMethod?.methodDigest) mismatches.push('method-digest');
  // Stage rows compared field by field; stack lines below a reason's first line are diagnostics.
  let stackOnlyDifferences = 0;
  const key = (row: ImageRow) => row.listingId + '\u0000' + row.imageId;
  const handPrepare = new Map(manifest.rows.map(row => [key(row), row]));
  if (handPrepare.size !== commandManifest.rows.length) mismatches.push('prepare-row-count');
  for (const row of commandManifest.rows) {
    const hand = handPrepare.get(key(row));
    if (!hand || canonical(prepareFacts(hand, firstLine)) !== canonical(prepareFacts(row, firstLine))) mismatches.push('prepare:' + row.sourceImage);
    else if (canonical(prepareFacts(hand, text => text)) !== canonical(prepareFacts(row, text => text))) stackOnlyDifferences++;
  }
  const handMethodRows = new Map((handMethod?.rows ?? []).map(row => [row.source, row]));
  if (handMethodRows.size !== (commandMethod?.rows.length ?? 0)) mismatches.push('method-row-count');
  for (const row of commandMethod?.rows ?? []) {
    const hand = handMethodRows.get(row.source);
    if (!hand || canonical(methodFacts(hand, firstLine)) !== canonical(methodFacts(row, firstLine))) mismatches.push('method:' + row.source);
    else if (canonical(methodFacts(hand, text => text)) !== canonical(methodFacts(row, text => text))) stackOnlyDifferences++;
  }
  // The combined report built from the hand-run stage files must equal the command's report.
  const handReport = combineReleaseReport(manifest.rows, handMethod?.rows ?? []);
  const reportEqual = canonical(handReport) === canonical(release);
  if (!reportEqual) mismatches.push('combined-report');

  const rows = [];
  for (const record of sourceRecords) {
    const actual = release.rows.find(row => row.source === record.source)!;
    const hand = handReport.rows.find(row => row.source === record.source)!;
    for (const output of actual.outputs) if (hash(await batchRead(join(out, output.path))) !== output.sha256) throw new Error('Release output hash mismatch.');
    const equal = canonical(hand) === canonical(actual);
    if (!equal) mismatches.push('row:' + record.source);
    rows.push({ ...record, route: actual.route, status: actual.status, equal, outputHashes: actual.outputs.map(output => output.sha256),
      reasons: actual.reasons, ...(actual.advisory ? { advisory: actual.advisory } : {}) });
  }
  const resumedStart = performance.now();
  const resumed = await step('scripts/catalogue/releaseCli.ts', ['--in', input, '--out', out], [0, 2]);
  const resumeMs = performance.now() - resumedStart;
  const resumeEqual = resumed.code === command.code && canonical(JSON.parse(resumed.stdout)) === canonical(release);
  const receipt = { schema: 'catalogue-release-parity-v2', defaultRoute: true, providerRequests: 0, providerSpend: 0,
    count: rows.length, releaseMs, manualMs, resumeMs, exitCode: command.code,
    command: { released: release.released, held: release.held, logoKeptUnsafe: release.logoKeptUnsafe, prepareHeld: commandHeld.length,
      methodWritten: commandMethod?.rows.filter(row => row.status === 'written').length ?? 0 },
    hand: { released: handReport.released, held: handReport.held, logoKeptUnsafe: handReport.logoKeptUnsafe, prepareHeld: held.length,
      methodWritten: handMethod?.rows.filter(row => row.status === 'written').length ?? 0 },
    prepareRowsCompared: commandManifest.rows.length, methodRowsCompared: commandMethod?.rows.length ?? 0, stackOnlyDifferences,
    reportEqual, resumeEqual, mismatches, holdGroups: release.holdGroups.map(({ reason, count }) => ({ reason, count })), rows };
  await writeFile(receiptPath, JSON.stringify(receipt, null, 2) + '\n');
  if (mismatches.length || !resumeEqual) throw new Error('Release/manual or resume parity failed: ' + mismatches.slice(0, 20).join(', '));
  console.log(JSON.stringify({ count: rows.length, command: receipt.command, hand: receipt.hand, mismatches: mismatches.length, resumeEqual }));
} finally {
  await rm(root, { recursive: true, force: true });
}
