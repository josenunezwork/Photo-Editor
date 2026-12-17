import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { access, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import {
  addCapturesToBank,
  captureAgeBucket,
  formatCaptureBankSummary,
  isCaptureBankCommand,
  readCaptureBankManifest,
  runCaptureBankCli,
  scanReceiptDirectory,
  summarizeCaptureBank,
  type CaptureBankEntry,
} from './captureBank';
import { developmentSplit } from './developmentSplit';
import { alpha8ToRgba, writePngRgba, type RgbaImage } from './imageIo';
import { askTierDockerMemoryLimit, rehearseFrozenSolver } from './rehearseFrozenSolver';

const tempDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'capture-bank-'));
  tempDirs.push(dir);
  return dir;
}

const SIZE = 64;

/** A generated gradient with a red square; `seed` makes a different "photo". No photo is involved in these tests. */
function syntheticSource(seed: number): RgbaImage {
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const base = Math.max(25, Math.min(235, Math.round(60 + seed + Math.hypot(x - SIZE / 2, y - SIZE / 2) * 4.5)));
      const mark = x >= 24 && x < 40 && y >= 24 && y < 40;
      data.set(mark ? [220, 32, 32, 255] : [base, Math.min(255, base + 8), Math.max(0, base - 10), 255], (y * SIZE + x) * 4);
    }
  }
  return { width: SIZE, height: SIZE, data };
}

const rgbaSha = (image: RgbaImage) => createHash('sha256').update(image.data).digest('hex');

/** Writes one receipt with a capture, in the layout a scored run or a live task leaves. */
async function writeReceipt(receiptDir: string, runKey: string, seed: number, extra: Record<string, unknown> = {}): Promise<RgbaImage> {
  const runDir = join(receiptDir, 'runs', runKey);
  await mkdir(join(runDir, 'programs'), { recursive: true });
  await mkdir(join(runDir, 'mattes'), { recursive: true });
  const source = syntheticSource(seed);
  await writePngRgba(join(runDir, 'source.png'), source);
  await writePngRgba(join(runDir, 'result.png'), source);
  await writeFile(join(runDir, 'programs', '1.json'), `${JSON.stringify({
    programId: `p-${runKey}`, sourceSha256: rgbaSha(source), steerEpoch: 0,
    intent: [{ id: 'i1', say: 'Remove the red centre mark.', layerId: 'remove-mark-layer' }], queries: [],
    pre: [{ id: 'remove-mark-layer', kind: 'patch', where: { part: 'mark-1' }, source: { fill: 'match-ring' }, detail: 'none' }],
    reframe: null, post: [], attempts: [],
  }, null, 2)}\n`);
  const mask = new Uint8Array(SIZE * SIZE);
  for (let y = 24; y < 40; y += 1) mask.fill(255, y * SIZE + 24, y * SIZE + 40);
  await writePngRgba(join(runDir, 'mattes', 'remove-mark-layer.png'), alpha8ToRgba(SIZE, SIZE, mask));
  await writeFile(join(receiptDir, 'runs', `${runKey}.json`), `${JSON.stringify({
    schemaVersion: 1, runKey, taskId: runKey, category: 'overlay-text', prompt: 'Remove the red mark cleanly.',
    approvedArea: 'engine-finds-it', workingWidth: SIZE, workingHeight: SIZE, plannerProvider: 'fixture-cli', plannerModel: 'fixture-model',
    sourceFile: `runs/${runKey}/source.png`, resultFile: `runs/${runKey}/result.png`, finishedAt: '2026-12-01T00:00:00.000Z',
    capturedReplay: {
      programTurnIndex: 1,
      programs: [{ turnIndex: 1, mode: 'plan', file: `runs/${runKey}/programs/1.json` }],
      mattes: [{
        layerId: 'remove-mark-layer', section: 'pre', file: `runs/${runKey}/mattes/remove-mark-layer.png`,
        roi: { x: 8, y: 8, width: 48, height: 48 }, workingSize: { width: SIZE, height: SIZE }, reliable: true,
      }],
      rankPicks: [],
    },
    ...extra,
  }, null, 2)}\n`);
  return source;
}

it('copies a capture into the bank, files it in the manifest, and the frozen solver replays the bank', async () => {
  const root = await makeTempDir();
  const receipts = join(root, 'receipts'), bank = join(root, 'bank');
  const source = await writeReceipt(receipts, 'C01-mark', 1, { engineRevision: 'b'.repeat(40), contractDigest: 'digest-1', capturedAt: '2026-12-07T01:02:03.000Z' });
  const result = await addCapturesToBank({ bank, receiptDirs: [receipts], now: () => new Date('2026-12-07T05:00:00.000Z') });
  expect(result.duplicates).toEqual([]);
  expect(result.added).toHaveLength(1);
  const entry = result.added[0]!;
  expect(entry).toMatchObject({
    taskId: 'C01-mark', taskFamily: 'overlay-text', sourceSha256: rgbaSha(source), engineRevision: 'b'.repeat(40),
    plannerProvider: 'fixture-cli', plannerModel: 'fixture-model', contractDigest: 'digest-1', date: '2026-12-07T01:02:03.000Z',
    addedAt: '2026-12-07T05:00:00.000Z', split: developmentSplit(rgbaSha(source)), programs: 1, mattes: 1,
  });
  expect(entry.captureId).toMatch(/^cap-[0-9a-f]{20}$/);
  expect(entry.bytes).toBeGreaterThan(0);
  expect((await readCaptureBankManifest(bank)).captures).toEqual([entry]);

  const banked = JSON.parse(await readFile(join(bank, 'runs', `${entry.captureId}.json`), 'utf8')) as Record<string, unknown>;
  expect(banked).toMatchObject({
    runKey: entry.captureId, taskId: 'C01-mark', sourceFile: `runs/${entry.captureId}/source.png`,
    resultFile: `runs/${entry.captureId}/result.png`,
    capturedReplay: { programs: [{ file: `runs/${entry.captureId}/programs/1.json` }], mattes: [{ file: `runs/${entry.captureId}/mattes/remove-mark-layer.png` }] },
    bank: { originRunKey: 'C01-mark', split: entry.split },
  });
  expect(await readFile(join(bank, 'runs', entry.captureId, 'source.png'))).toEqual(await readFile(join(receipts, 'runs/C01-mark/source.png')));

  // Adding the same receipt again changes nothing.
  const again = await addCapturesToBank({ bank, receiptDirs: [receipts] });
  expect(again).toMatchObject({ added: [], duplicates: [entry.captureId] });
  expect((await readCaptureBankManifest(bank)).captures).toHaveLength(1);

  const fail = vi.fn(async (): Promise<never> => { throw new Error('A frozen replay must not call a model or paid route.'); });
  const worker: GeneralImageWorkerPort = { status: fail, propose: fail, experiment: fail, imageEdit: fail, cancel: vi.fn(async () => {}) };
  const report = await rehearseFrozenSolver({
    captureDir: bank, worker, dockerImageId: 'sha256:offline-test', memory: askTierDockerMemoryLimit(), ranking: 'off',
    only: [entry.captureId], signal: new AbortController().signal,
  });
  expect(report.cases.map(item => item.runKey)).toEqual([entry.captureId]);
  expect(report.cases[0]!.metrics.roi.changedGt0).toBeGreaterThan(0);
  expect(fail).not.toHaveBeenCalled();
});

it('puts every capture of one source photo in the same split, whatever the run or the encoding', async () => {
  const root = await makeTempDir();
  const bank = join(root, 'bank');
  for (const [dir, key, seed] of [['a', 'first', 5], ['b', 'second', 5], ['c', 'third', 5], ['d', 'other', 9]] as const) {
    await writeReceipt(join(root, dir), key, seed, { prompt: `goal ${key}` });
  }
  const { added } = await addCapturesToBank({ bank, receiptDirs: ['a', 'b', 'c', 'd'].map(dir => join(root, dir)), family: 'removal' });
  expect(added).toHaveLength(4);
  const same = added.filter(entry => entry.sourceSha256 === rgbaSha(syntheticSource(5)));
  expect(same).toHaveLength(3);
  expect(new Set(same.map(entry => entry.split)).size).toBe(1);
  expect(new Set(added.map(entry => entry.captureId)).size).toBe(4);
  expect(added.every(entry => entry.taskFamily === 'removal')).toBe(true);

  // The split depends on the source alone and both sides are populated at about one third check.
  const hashes = Array.from({ length: 600 }, (_, index) => createHash('sha256').update(`photo-${String(index)}`).digest('hex'));
  const check = hashes.filter(hash => developmentSplit(hash) === 'check').length;
  expect(check).toBeGreaterThan(150);
  expect(check).toBeLessThan(250);
  expect(hashes.map(developmentSplit)).toEqual(hashes.map(developmentSplit));
  expect(() => developmentSplit('not-a-digest')).toThrow();
});

it('refuses a held-out receipt path, a symlink into one, and a held-out bank, before writing anything', async () => {
  const root = await makeTempDir();
  const bank = join(root, 'bank');
  await writeReceipt(join(root, 'holdout-fixtures', 'receipts'), 'secret', 3);
  await mkdir(join(root, 'dev'));
  await symlink(join(root, 'holdout-fixtures', 'receipts'), join(root, 'dev', 'receipts'));
  await writeReceipt(join(root, 'ok'), 'fine', 4);
  for (const receiptDir of [join(root, 'holdout-fixtures', 'receipts'), join(root, 'dev', 'receipts'), join(root, 'HeldOut', 'x')]) {
    await expect(addCapturesToBank({ bank, receiptDirs: [join(root, 'ok'), receiptDir] })).rejects.toThrow(/development paths only/);
    await expect(scanReceiptDirectory(receiptDir)).rejects.toThrow(/development paths only/);
  }
  await expect(access(bank)).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(addCapturesToBank({ bank: join(root, 'held_out', 'bank'), receiptDirs: [join(root, 'ok')] })).rejects.toThrow(/development paths only/);
  await symlink(join(root, 'holdout-fixtures'), join(root, 'dev', 'bank-link'));
  await expect(addCapturesToBank({ bank: join(root, 'dev', 'bank-link', 'bank'), receiptDirs: [join(root, 'ok')] })).rejects.toThrow(/development paths only/);
  await expect(access(join(root, 'holdout-fixtures', 'bank'))).rejects.toMatchObject({ code: 'ENOENT' });

  // A capture file that is a symlink, or a record marked held-out, is refused too.
  await writeReceipt(join(root, 'linked'), 'linked', 6);
  await rm(join(root, 'linked', 'runs', 'linked', 'source.png'));
  await symlink(join(root, 'ok', 'runs', 'fine', 'source.png'), join(root, 'linked', 'runs', 'linked', 'source.png'));
  await expect(addCapturesToBank({ bank, receiptDirs: [join(root, 'linked')] })).rejects.toThrow(/not an ordinary file/);
  await writeReceipt(join(root, 'marked'), 'marked', 7, { split: 'heldout' });
  await expect(addCapturesToBank({ bank, receiptDirs: [join(root, 'marked')] })).rejects.toThrow(/held-out data/);
  await writeReceipt(join(root, 'escape'), 'escape', 8, { sourceFile: 'runs/other/source.png' });
  await expect(addCapturesToBank({ bank, receiptDirs: [join(root, 'escape')] })).rejects.toThrow(/outside its own run folder/);
});

/** Adds a recorded planner reply to a receipt's plan turn (as a live task with reply capture leaves it). */
async function addReply(receiptDir: string, runKey: string, replyFile = `runs/${runKey}/programs/1.reply.json`): Promise<string> {
  const reply = `${JSON.stringify({ programId: `reply-${runKey}`, pre: [{ id: 'remove-mark-layer', kind: 'patch', op: 'remove-mark' }] })}\n`;
  await mkdir(join(receiptDir, replyFile, '..'), { recursive: true });
  await writeFile(join(receiptDir, replyFile), reply);
  const recordPath = join(receiptDir, 'runs', `${runKey}.json`);
  const record = JSON.parse(await readFile(recordPath, 'utf8')) as { capturedReplay: { programs: Record<string, unknown>[] } };
  record.capturedReplay.programs[0]!.replyFile = replyFile;
  await writeFile(recordPath, `${JSON.stringify(record, null, 2)}\n`);
  return reply;
}

it('copies each turn\'s recorded planner reply and rebases its path under the new capture id', async () => {
  const root = await makeTempDir();
  const bank = join(root, 'bank');
  await writeReceipt(join(root, 'plain'), 'plain', 11);
  const before = (await addCapturesToBank({ bank: join(root, 'bank-before'), receiptDirs: [join(root, 'plain')] })).added[0]!;
  await writeReceipt(join(root, 'replied'), 'replied', 12);
  const reply = await addReply(join(root, 'replied'), 'replied');
  const { added } = await addCapturesToBank({ bank, receiptDirs: [join(root, 'plain'), join(root, 'replied')] });
  // A capture with no reply keeps the id it had before replies were banked.
  expect(added[0]!.captureId).toBe(before.captureId);
  const id = added[1]!.captureId;
  const banked = JSON.parse(await readFile(join(bank, 'runs', `${id}.json`), 'utf8')) as { capturedReplay: { programs: { file: string; replyFile?: string }[] } };
  expect(banked.capturedReplay.programs).toEqual([{ turnIndex: 1, mode: 'plan', file: `runs/${id}/programs/1.json`, replyFile: `runs/${id}/programs/1.reply.json` }]);
  expect(await readFile(join(bank, 'runs', id, 'programs', '1.reply.json'), 'utf8')).toBe(reply);
  const plainRecord = JSON.parse(await readFile(join(bank, 'runs', `${added[0]!.captureId}.json`), 'utf8')) as { capturedReplay: { programs: object[] } };
  expect(plainRecord.capturedReplay.programs[0]).not.toHaveProperty('replyFile');

  // A reply named outside the capture's own run folder is refused, before anything is written.
  await writeReceipt(join(root, 'stray'), 'stray', 13);
  await addReply(join(root, 'stray'), 'stray', 'runs/other/programs/1.reply.json');
  const strayBank = join(root, 'bank-stray');
  await expect(addCapturesToBank({ bank: strayBank, receiptDirs: [join(root, 'stray')] })).rejects.toThrow(/outside its own run folder/);
  await expect(access(join(strayBank, 'manifest.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  // A reply under a held-out folder name is refused like any other capture file.
  await writeReceipt(join(root, 'hidden'), 'hidden', 14);
  await addReply(join(root, 'hidden'), 'hidden', 'runs/hidden/holdout/1.reply.json');
  await expect(addCapturesToBank({ bank: join(root, 'bank-hidden'), receiptDirs: [join(root, 'hidden')] })).rejects.toThrow(/development paths only/);
});

it('stamps a live task\'s capture with whether its planner had the image service, only when the receipt settles it', async () => {
  const root = await makeTempDir();
  const bank = join(root, 'bank');
  const live = async (dir: string, seed: number, receipt: Record<string, unknown> | null, extra: Record<string, unknown> = {}) => {
    await writeReceipt(join(root, dir), 'live-task', seed, { captureKind: 'live-task', ...extra });
    if (receipt) await writeFile(join(root, dir, 'receipt.json'), `${JSON.stringify(receipt)}\n`);
  };
  const off = { maxImageCostMicros: 0, imageCostMicros: 0, diagnostics: { imageRouteAvailable: false } };
  await live('no-provider', 21, off);
  await live('open', 22, { maxImageCostMicros: 500_000, imageCostMicros: 0, diagnostics: { imageRouteAvailable: true } });
  // Closed at the end after spending its allowance: the plan turn may have had it, so nothing is stamped.
  await live('spent', 23, { maxImageCostMicros: 500_000, imageCostMicros: 500_000, diagnostics: { imageRouteAvailable: false } });
  await live('no-receipt', 24, null);
  await live('recorded', 25, off, { imageServicesAllowed: true });
  await writeReceipt(join(root, 'scored'), 'scored-run', 26);
  await writeFile(join(root, 'scored', 'receipt.json'), `${JSON.stringify(off)}\n`);
  const dirs = ['no-provider', 'open', 'spent', 'no-receipt', 'recorded', 'scored'];
  const { added } = await addCapturesToBank({ bank, receiptDirs: dirs.map(dir => join(root, dir)) });
  const stamps: unknown[] = [];
  for (const entry of added) {
    const record = JSON.parse(await readFile(join(bank, 'runs', `${entry.captureId}.json`), 'utf8')) as Record<string, unknown>;
    stamps.push('imageServicesAllowed' in record ? record.imageServicesAllowed : 'unstamped');
  }
  expect(stamps).toEqual([false, true, 'unstamped', 'unstamped', true, 'unstamped']);
});

it('refuses a bank inside a repository', async () => {
  const root = await makeTempDir();
  await mkdir(join(root, 'repo', '.git'), { recursive: true });
  await writeReceipt(join(root, 'ok'), 'fine', 4);
  await expect(addCapturesToBank({ bank: join(root, 'repo', 'captures'), receiptDirs: [join(root, 'ok')] })).rejects.toThrow(/outside any repository/);
});

function gitInit(dir: string, ignore: string): void {
  execFileSync('git', ['init', '-q', dir]);
  writeFileSync(join(dir, '.gitignore'), ignore);
}

it('allows a bank inside a repository only where that repository git-ignores it; symlinks are resolved', async () => {
  const root = await makeTempDir();
  const repo = join(root, 'tools');
  await mkdir(repo);
  gitInit(repo, 'engine-captures/\n');
  await writeReceipt(join(root, 'ok'), 'fine', 4);
  const ignored = join(repo, 'engine-captures');
  await addCapturesToBank({ bank: ignored, receiptDirs: [join(root, 'ok')] });
  expect((await readCaptureBankManifest(ignored)).captures).toHaveLength(1);
  // An unignored path in the same repository is refused, and nothing is written.
  const open = join(repo, 'elsewhere');
  await expect(addCapturesToBank({ bank: open, receiptDirs: [join(root, 'ok')] })).rejects.toThrow(/outside any repository/);
  await expect(access(open)).rejects.toMatchObject({ code: 'ENOENT' });
  // A link outside the repository that lands in the unignored part is refused; one landing in the ignored part is allowed.
  await mkdir(open);
  await symlink(open, join(root, 'link-open'));
  await expect(addCapturesToBank({ bank: join(root, 'link-open', 'bank'), receiptDirs: [join(root, 'ok')] })).rejects.toThrow(/outside any repository/);
  await symlink(ignored, join(root, 'link-ignored'));
  await addCapturesToBank({ bank: join(root, 'link-ignored'), receiptDirs: [join(root, 'ok')] });
  // A held-out path is refused even where it is git-ignored.
  gitInit(join(root, 'r2'), 'holdout-bank/\n');
  await expect(addCapturesToBank({ bank: join(root, 'r2', 'holdout-bank'), receiptDirs: [join(root, 'ok')] })).rejects.toThrow(/development paths only/);
});

it('counts which named receipts can be added and which have no capture', async () => {
  const root = await makeTempDir();
  await writeReceipt(join(root, 'scored'), 'has-capture', 1);
  await writeReceipt(join(root, 'scored'), 'no-capture', 2, { capturedReplay: undefined });
  await writeReceipt(join(root, 'scored'), 'empty-capture', 3, { capturedReplay: { programs: [], mattes: [], rankPicks: [] } });
  // A live task from before captures existed: a receipt and no runs folder.
  await mkdir(join(root, 'old-live'));
  await writeFile(join(root, 'old-live', 'receipt.json'), '{}\n');
  const scan = await scanReceiptDirectory(join(root, 'scored'));
  expect(scan.captures.map(item => item.runKey)).toEqual(['has-capture']);
  expect(scan.withoutCapture).toEqual(['empty-capture', 'no-capture']);
  const lines: string[] = [];
  expect(await runCaptureBankCli(['check', join(root, 'scored'), join(root, 'old-live')], text => { lines.push(text); })).toBe(0);
  expect(lines.at(-1)).toBe('receipts that can be added: 1; receipts with no capture: 3\n');
  await expect(runCaptureBankCli(['add', join(root, 'scored')])).rejects.toThrow(/--bank/);
});

it('lists counts by family, split, age in landings and program contract', async () => {
  const entry = (id: string, overrides: Partial<CaptureBankEntry>): CaptureBankEntry => ({
    captureId: id, taskId: id, taskFamily: 'removal', sourceSha256: createHash('sha256').update(id).digest('hex'), engineRevision: null,
    plannerProvider: null, plannerModel: null, contractDigest: null, date: '2026-12-07T00:00:00.000Z', addedAt: '2026-12-07T00:00:00.000Z',
    split: 'tune', programs: 1, mattes: 1, bytes: 1024 * 1024, ...overrides,
  });
  const asked: string[] = [];
  const summary = await summarizeCaptureBank({
    schemaVersion: 1,
    captures: [
      entry('a', { engineRevision: 'aaaaaaa', contractDigest: 'now' }),
      entry('b', { engineRevision: 'aaaaaaa-dirty', contractDigest: 'now', split: 'check' }),
      entry('c', { engineRevision: 'bbbbbbb', taskFamily: 'tone', contractDigest: 'old' }),
      entry('d', { engineRevision: 'ccccccc', sourceSha256: createHash('sha256').update('a').digest('hex') }),
      entry('e', { engineRevision: 'unknown-to-git' }),
      entry('f', {}),
    ],
  }, async revision => { asked.push(revision); return ({ aaaaaaa: 0, bbbbbbb: 7, ccccccc: 80 } as Record<string, number>)[revision] ?? null; }, 'now');
  expect(asked).toEqual(['aaaaaaa', 'bbbbbbb', 'ccccccc', 'unknown-to-git']);
  expect(summary).toEqual({
    // Captures a and d are the same source photo.
    total: 6, bytes: 6 * 1024 * 1024, photos: 5,
    byFamily: { removal: 5, tone: 1 },
    bySplit: { tune: 5, check: 1 },
    photosBySplit: { tune: 4, check: 1 },
    byAge: { 0: 2, '1-10': 1, '11-50': 0, 'over 50': 1, unknown: 2 },
    byContract: { current: 2, other: 1, unstamped: 3 },
  });
  expect(formatCaptureBankSummary(summary)).toBe([
    'captures: 6 of 5 source photos, 6.0 MiB',
    'by family: removal 5, tone 1',
    'by split: tune 5 (4 photos), check 1 (1 photos)',
    'by age in landings: 0 2, 1-10 1, 11-50 0, over 50 1, unknown 2',
    'by program contract: current 2, other 1, unstamped 3',
  ].join('\n'));
  expect([null, -1, 0, 1, 10, 11, 50, 51].map(captureAgeBucket)).toEqual(['unknown', 'unknown', '0', '1-10', '1-10', '11-50', '11-50', 'over 50']);
});

it('runs as a command only for its own commands, so another tool can import it', () => {
  expect(isCaptureBankCommand(['add', '--bank', 'x'])).toBe(true);
  expect(isCaptureBankCommand(['--', 'list'])).toBe(true);
  expect(isCaptureBankCommand(['--arm', 'A=main'])).toBe(false);
  expect(isCaptureBankCommand([])).toBe(false);
});
