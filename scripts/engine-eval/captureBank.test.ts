import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { access, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import {
  addCapturesToBank,
  readCaptureBankManifest,
  scanReceiptDirectory,
} from './captureBank';
import { alpha8ToRgba, writePngRgba, type RgbaImage } from './imageIo';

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
