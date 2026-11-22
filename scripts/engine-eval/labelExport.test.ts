import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { expect, it } from 'vitest';
import { calibrationCorpusReceipt, digest, loadDevOutputs, loadJudgeInput } from './calibrationData';
import { calibrationEvidence } from './calibrationJudge';
import { encodePngBytes } from './imageIo';
import { buildBlindItem, exportLabelPack, loadLabelReplay } from './labelExport';
import { LABEL_ITEM_ID, LABEL_REPLAY_FAMILIES } from './labelInterchange';

const taskId = 'E01-blue-corner-logo';
const runKey = `${taskId}__r1`;
const privateText = /E01-blue-corner-logo|secret-arm|hidden-branch|saved critic|\b(?:pass|fail|uncertain)\b/i;

function chunkTypes(png: Buffer): string[] {
  const types: string[] = [];
  for (let at = 8; at < png.length; at += png.readUInt32BE(at) + 12) {
    types.push(png.toString('ascii', at + 4, at + 8));
  }
  return types;
}

function addText(png: Uint8Array, text: string): Buffer {
  const bytes = Buffer.from(text);
  const chunk = Buffer.alloc(bytes.length + 12);
  chunk.writeUInt32BE(bytes.length);
  chunk.write('tEXt', 4);
  bytes.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  return Buffer.concat([png.subarray(0, -12), chunk, png.subarray(-12)]);
}

it('exports a blind folder with the same judge PNG bytes and keeps the mapping outside', async () => {
  const root = await mkdtemp(join(tmpdir(), 'label-export-test-'));
  try {
    const archive = join(root, 'secret-arm');
    const runs = join(archive, 'runs');
    const replay = join(root, 'replay');
    const pack = join(root, 'pack');
    const key = join(root, 'key.json');
    await mkdir(join(runs, runKey), { recursive: true });
    await mkdir(replay);
    const source = { width: 320, height: 320, data: new Uint8Array(320 * 320 * 4).fill(255) };
    const sourceBytes = addText(encodePngBytes(source), 'Comment\x00E01-blue-corner-logo secret-arm hidden-branch saved critic fail');
    expect(chunkTypes(sourceBytes)).toContain('tEXt');
    const result = { ...source, data: source.data.slice() };
    result.data[0] = 1;
    await Promise.all([
      writeFile(join(runs, runKey, 'source.png'), sourceBytes),
      writeFile(join(runs, runKey, 'result.png'), encodePngBytes(result)),
      writeFile(join(runs, `${runKey}.json`), JSON.stringify({
        taskId, runKey, schemaVersion: 1, category: 'old-badge', dryRun: false,
        prompt: 'Remove the logo printed in the bottom-right white corner. Leave the product and all of its details as they are.',
        sourceFile: `runs/${runKey}/source.png`, resultFile: `runs/${runKey}/result.png`,
        finalPhase: 'ready', runTag: 'hidden-branch', finalSummary: 'saved critic fail',
        judge: { overallPass: false, error: null },
      })),
    ]);
    const { outputs, coverage } = await loadDevOutputs([archive], 'scripts/engine-eval/tasks.json');
    const output = outputs[0]!;
    const corpus = calibrationCorpusReceipt(outputs, coverage);
    await writeFile(join(replay, 'corpus.json'), JSON.stringify({ ...corpus, coverage: [] }));
    await expect(loadLabelReplay(replay, outputs, coverage)).rejects.toThrow('differ from the replay corpus');
    await writeFile(join(replay, 'corpus.json'), JSON.stringify(corpus));
    for (const family of LABEL_REPLAY_FAMILIES) {
      const rows = [1, 2, 3].map(repeat => ({
        outputId: output.id, family, phase: 'rejudge', repeat, durationMs: 1, error: null,
        checks: output.task.rubric.map(({ id }) => ({ id, label: repeat === 3 ? 'pass' : 'fail', reason: 'saved critic fail' })),
      }));
      await writeFile(join(replay, `${family}.jsonl`), rows.map(row => JSON.stringify(row)).join('\n'));
    }
    const exported = await exportLabelPack({ archives: [archive], replay, pack, key });
    expect(exported.items).toHaveLength(1);
    const item = exported.items[0]!;
    expect(item.itemId).toMatch(LABEL_ITEM_ID);
    expect(item.itemId).not.toContain(output.id);
    expect(item.runKey).toBe(runKey);
    expect(item.checks.every(check => check.sol === 'fail' && check.gemini === 'fail')).toBe(true);
    expect((await stat(key)).mode & 0o777).toBe(0o600);
    expect((await readdir(pack)).sort()).toEqual([item.itemId, 'INSTRUCTIONS.md', 'labels'].sort());
    expect(await readdir(join(pack, 'labels'))).toEqual([]);
    const files = await readdir(join(pack, item.itemId));
    const itemJson = await readFile(join(pack, item.itemId, 'item.json'), 'utf8');
    expect(itemJson).not.toMatch(privateText);
    expect(digest(itemJson)).toBe(item.itemSha256);
    expect(JSON.parse(itemJson)).toMatchObject({
      request: output.task.prompt,
      checks: output.task.rubric.map(({ id, check }) => ({ id, question: check })),
    });
    const digests: string[] = [];
    for (const file of files) {
      expect(file).not.toMatch(privateText);
      if (file === 'item.json') continue;
      expect(file).toMatch(/^image-[a-f0-9]{32}\.png$/);
      const png = await readFile(join(pack, item.itemId, file));
      expect(chunkTypes(png)).toEqual(['IHDR', 'IDAT', 'IEND']);
      digests.push(digest(png));
    }
    const input = await loadJudgeInput(output);
    expect(digests.sort()).toEqual(calibrationEvidence(input, output.id).images.map(image => digest(image.bytes)).sort());
    expect(() => buildBlindItem({ ...input, task: { ...output.task, prompt: 'Compare secret-arm.' } }, item.itemId, ['secret-arm']))
      .toThrow('Private evaluation text');
    await expect(exportLabelPack({ archives: [archive], replay, pack, key: join(pack, 'key.json') })).rejects.toThrow('outside');
    await expect(exportLabelPack({ archives: [archive], replay, pack, key })).rejects.toThrow('already exists');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
