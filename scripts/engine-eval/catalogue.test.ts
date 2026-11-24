import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { handBuiltMethodVersion } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { executeMethodWork } from '../catalogue/methodWorker';
import type { MethodRunRow } from '../catalogue/methodRun';
import { projectMethodAuthoringImages } from '../generalImageWorker/methodAuthoring';
import { EvalBudgetTracker } from './budget';
import { digest, loadDevOutputs, loadJudgeInput } from './calibrationData';
import { dispatchCataloguePhotos, runEvalCatalogueSet } from './catalogue';
import { readImageRgba } from './imageIo';
import { replayDevReport } from './replayMeasuredPreservation';
import { groupEvalDispatch, parseCliArgs, planEvalQueueItems, recordCataloguePhoto } from './run';
import { loadEvalTaskSelection } from './tasks';
import { summarizeEvalBatches } from './report';

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map(path => rm(path, { recursive: true, force: true })));
});

const taskId = 'E15-ten-photo-catalogue';
async function taskAndOptions(args: string[] = []) {
  const options = parseCliArgs(['--out', '/tmp/eval', '--set', 'everyday', '--only', taskId, ...args]);
  const { tasks } = await loadEvalTaskSelection(options.tasksPath, options.sets, options.split);
  return { task: tasks.find(candidate => candidate.id === taskId)!, options };
}

function fixture(width: number, height: number, box: { width: number; height: number } | null) {
  const data = new Uint8Array(width * height * 4);
  if (box) {
    for (let y = 20; y < 20 + box.height; y++) {
      for (let x = 20; x < 20 + box.width; x++) data.set([106, 51, 180, 255], (y * width + x) * 4);
    }
  }
  return encodeRgba8Png({ width, height, data });
}

async function sampleSet() {
  const root = await mkdtemp(join(tmpdir(), 'eval-catalogue-'));
  roots.push(root);
  const photos = join(root, 'photos');
  await mkdir(photos);
  const paths = [
    'portrait.png', 'segmentation-refused.png', 'landscape.png',
    ...Array.from({ length: 7 }, (_, index) => `product-${index + 4}.png`),
  ].map(name => join(photos, name));
  await writeFile(paths[0]!, fixture(200, 300, { width: 96, height: 185 }));
  await writeFile(paths[1]!, fixture(220, 220, null));
  await writeFile(paths[2]!, fixture(330, 200, { width: 230, height: 115 }));
  for (const [index, path] of paths.slice(3).entries()) {
    await writeFile(path, fixture(250 + index, 240, { width: 150 + index, height: 115 }));
  }
  await writeFile(paths.at(-1)!, fixture(1024, 600, { width: 425, height: 310 }));
  await writeFile(join(photos, 'unselected.png'), fixture(100, 100, null));
  const { task } = await taskAndOptions();
  return {
    task: { ...task, prompt: 'Keep product branding. Use a white 160 × 160 px square with about 16 px of padding on the longest axis.' },
    setKey: taskId, paths, out: join(root, 'out'),
    route: { model: 'gpt-6.2-sol', timeoutMs: 60_000 },
  };
}

it('queues ten-photo repeats once, keeping all ten independently scored receipt keys', async () => {
  const { task, options } = await taskAndOptions(['--repeats', '2']);
  const trials = planEvalQueueItems([task], options);
  expect(trials).toHaveLength(20);
  expect(groupEvalDispatch(trials).map(group => [group.setKey, group.photos.length])).toEqual([
    [taskId + '__r1', 10], [taskId + '__r2', 10],
  ]);
  expect(groupEvalDispatch(trials.slice(2, 10))[0]?.photos[0]?.runKey).toBe(taskId + '__r1__p03');
});

it('passes catalogue sample attachments through the Codex CLI filename contract', async () => {
  const input = await sampleSet();
  const { definition } = await handBuiltMethodVersion({
    name: 'Studio', request: input.task.prompt, size: { width: 160, height: 160 },
    margin: 0.1, background: '#ffffff', shadow: 'remove',
  });
  const executable = join(input.out, '..', 'codex-fixture');
  await writeFile(executable, `#!${process.execPath}
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
if (args[0] === '--version') {
  console.log('codex-cli 0.169.0');
} else {
  const images = args.flatMap((arg, index) => arg === '--image' ? [args[index + 1]] : []);
  assert.deepEqual(images.map(image => path.basename(image)), ['image-01.png', 'image-02.png', 'image-03.png']);
  for (const image of images) assert.equal(fs.readFileSync(image).subarray(1, 4).toString(), 'PNG');
  fs.writeFileSync(args[args.indexOf('-o') + 1], JSON.stringify(${JSON.stringify(definition)}));
}
`, { mode: 0o700 });
  const result = await runEvalCatalogueSet({
    ...input, route: { ...input.route, executable }, signal: new AbortController().signal,
  });
  expect(result.authorCalls).toBe(1);
  expect(result.receipt).toMatchObject({ count: 10, written: 9, needsCheck: 1, providerRequests: 0 });
});

it('authors a catalogue method over agy-cli ACP with inline PNG samples and zero Codex calls', async () => {
  const input = await sampleSet();
  const { definition } = await handBuiltMethodVersion({
    name: 'Studio', request: input.task.prompt, size: { width: 160, height: 160 },
    margin: 0.1, background: '#ffffff', shadow: 'remove',
  });
  const executable = join(input.out, '..', 'agy-fixture');
  await writeFile(executable, `#!${process.execPath}
const assert = require('node:assert/strict');
const readline = require('node:readline');
const args = process.argv.slice(2);
if (args[0] === '--version') {
  console.log('1.5.16');
  process.exit(0);
}
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', line => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  if (req.method === 'initialize') {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { protocolVersion: 1 } }));
  } else if (req.method === 'session/new') {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { sessionId: 'sess-cat' } }));
  } else if (req.method === 'session/set_model' || req.method === 'session/set_config_option') {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: {} }));
  } else if (req.method === 'session/prompt') {
    const images = req.params.prompt.filter(block => block.type === 'image');
    assert.equal(images.length, 3);
    for (const image of images) assert.equal(image.mimeType, 'image/png');
    console.log(JSON.stringify({
      jsonrpc: '2.0',
      method: 'session/update',
      params: { sessionId: 'sess-cat', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: ${JSON.stringify(JSON.stringify(definition))} } } },
    }));
    console.log(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { stopReason: 'end_turn' } }));
    rl.close();
  }
});
`, { mode: 0o700 });
  const result = await runEvalCatalogueSet({
    ...input,
    route: { provider: 'agy-cli', model: 'gemini-4-neon-low', executable, timeoutMs: 60_000 },
    signal: new AbortController().signal,
  });
  expect(result.authorCalls).toBe(1);
  expect(result.receipt).toMatchObject({ count: 10, written: 9, needsCheck: 1, providerRequests: 0 });
});

it('authors one look and resumes mixed-aspect photos after a partial run, sending only the segmentation refusal to the exception runner', async () => {
  const input = await sampleSet();
  const { definition } = await handBuiltMethodVersion({
    name: 'Studio', request: input.task.prompt, size: { width: 160, height: 160 },
    margin: 0.1, background: '#ffffff', shadow: 'remove',
  });
  const askPlanner = vi.fn<NonNullable<Parameters<typeof runEvalCatalogueSet>[0]['askPlanner']>>(async admission => {
    const projected = projectMethodAuthoringImages(admission, admission.samples, 'codex-cli');
    expect(projected.images).toHaveLength(3);
    expect(admission.samples[2]).toMatchObject({ width: 512, height: 300 });
    expect(projected.prompt).toContain(input.task.prompt);
    expect(projected.prompt).not.toContain(input.task.cropBoxes[0]!.label);
    return definition;
  });
  const execute = vi.fn(executeMethodWork);
  const stop = new AbortController();
  await expect(runEvalCatalogueSet({
    ...input, askPlanner, execute, signal: stop.signal,
    onProgress: () => stop.abort(new Error('interrupted after durable first photo')),
  })).rejects.toThrow('interrupted after durable first photo');
  expect(execute).toHaveBeenCalledOnce();
  const localDir = join(input.out, 'local');
  const journal = await readFile(join(localDir, 'rows.ndjson'), 'utf8');
  const resumed = await runEvalCatalogueSet({ ...input, askPlanner, execute, signal: new AbortController().signal });
  expect(askPlanner).toHaveBeenCalledOnce();
  expect(execute).toHaveBeenCalledTimes(10);
  expect((await readFile(join(localDir, 'rows.ndjson'), 'utf8')).startsWith(journal)).toBe(true);
  expect(resumed.receipt).toMatchObject({ count: 10, written: 9, needsCheck: 1, providerRequests: 0 });
  const local = vi.fn(async (_photo: { photoIndex: number }, row: MethodRunRow) => {
    const png = row.outputs.find(out => out.path.endsWith('-result.png'))!;
    const result = await readImageRgba(join(localDir, png.path), png.sha256);
    expect([result.width, result.height]).toEqual([160, 160]);
    expect(row.execution).toMatchObject({ derived: { transform: expect.any(Object) }, maskDigest: expect.any(String) });
    return row.source;
  });
  const exception = vi.fn(async (photo: { photoIndex: number }) => String(photo.photoIndex));
  await dispatchCataloguePhotos(resumed.receipt.rows, input.paths.map((_, photoIndex) => ({ photoIndex })),
    new AbortController().signal, local, exception);
  expect(local).toHaveBeenCalledTimes(9);
  expect(exception).toHaveBeenCalledExactlyOnceWith({ photoIndex: 1 }, expect.objectContaining({
    source: 'segmentation-refused.png', status: 'needs-check', failures: [expect.stringMatching(/mask covers 0\.0000/)], outputs: [],
  }));
  const [portrait, , landscape] = resumed.receipt.rows;
  expect(portrait?.execution).not.toEqual(landscape?.execution);
  await writeFile(input.paths[2]!, fixture(330, 200, { width: 220, height: 115 }));
  await expect(runEvalCatalogueSet({ ...input, askPlanner, execute, signal: new AbortController().signal }))
    .rejects.toThrow('Saved catalogue method does not match');
  expect(askPlanner).toHaveBeenCalledOnce();
});

it('leaves an interrupted authoring claim in place without sending the samples again', async () => {
  const input = await sampleSet();
  const askPlanner = vi.fn().mockRejectedValue(new Error('authoring transport vanished'));
  await expect(runEvalCatalogueSet({ ...input, signal: new AbortController().signal, askPlanner })).rejects.toThrow('authoring transport vanished');
  await expect(runEvalCatalogueSet({ ...input, signal: new AbortController().signal, askPlanner })).rejects.toThrow('Catalogue authoring already started');
  expect(askPlanner).toHaveBeenCalledOnce();
});

it.each([true, false])('resumes a stopped authoring attempt (dispatched: %s)', async dispatched => {
  const input = await sampleSet();
  const { definition } = await handBuiltMethodVersion({
    name: 'Studio', request: input.task.prompt, size: { width: 160, height: 160 },
    margin: 0.1, background: '#ffffff', shadow: 'remove',
  });
  const stop = new AbortController();
  const askPlanner = vi.fn<NonNullable<Parameters<typeof runEvalCatalogueSet>[0]['askPlanner']>>(async (_admission, _route, signal) => {
    stop.abort(new Error('Stopped catalogue authoring'));
    signal.throwIfAborted();
    return definition;
  });
  const quota = dispatched ? undefined : {
    wait: async () => undefined,
    run: <T>(call: () => Promise<T>) => {
      stop.abort(new Error('Stopped catalogue authoring'));
      return call();
    },
  };
  const execute = vi.fn(executeMethodWork);
  await expect(runEvalCatalogueSet({
    ...input, askPlanner, execute, signal: stop.signal, finishLiveAuthoring: true, codexQuota: quota,
  })).rejects.toThrow('Stopped catalogue authoring');
  expect(askPlanner).toHaveBeenCalledTimes(dispatched ? 1 : 0);
  expect(execute).not.toHaveBeenCalled();

  const resumed = await runEvalCatalogueSet({
    ...input, askPlanner, execute, signal: new AbortController().signal, finishLiveAuthoring: true,
  });
  expect(askPlanner).toHaveBeenCalledOnce();
  expect(resumed.receipt.count).toBe(10);

  const stopPhotos = new AbortController();
  const record = vi.fn(async ({ photoIndex }: { photoIndex: number }) => {
    stopPhotos.abort();
    return photoIndex;
  });
  expect(await dispatchCataloguePhotos(resumed.receipt.rows, input.paths.map((_, photoIndex) => ({ photoIndex })),
    stopPhotos.signal, record, record)).toEqual([0]);
  expect(record).toHaveBeenCalledOnce();
});

it('replays a judged local method output in the photo archive without a planner candidate', async () => {
  const { out, paths } = await sampleSet();
  const { task, options } = await taskAndOptions();
  const runKey = `${task.id}__p01`;
  const methodResultFile = 'catalogue/method-output.png';
  await mkdir(join(out, 'catalogue'), { recursive: true });
  const pixels = fixture(160, 160, { width: 95, height: 100 });
  await writeFile(join(out, methodResultFile), pixels);
  const budget = await EvalBudgetTracker.open(join(out, 'budget.json'), 0);
  const run = await recordCataloguePhoto({
    task: { ...task, photoPaths: paths }, runKey, runTag: null, photoIndex: 0, photoRoot: out, outRoot: out,
    dryRun: false, skipJudge: true, judgeProvider: 'codex-cli', budget, budgetScope: null, imageCostMicros: 500_000,
  }, { disposition: 'local', methodDigest: 'method', authoringMs: 1, authorCalls: 1, localMs: 1, failures: [] },
  methodResultFile, digest(pixels));
  const receiptFile = join(out, 'runs', `${runKey}.json`);
  await writeFile(receiptFile, JSON.stringify({ ...run, judge: { overallPass: true, error: null } }));
  const { outputs } = await loadDevOutputs([out], options.tasksPath);
  const { result } = await loadJudgeInput(outputs[0]!);
  expect(result).toEqual(await readImageRgba(join(out, methodResultFile), digest(pixels)));
  expect(await replayDevReport(out)).toMatchObject({ judged: 1, beforeAgreement: 1, afterAgreement: 1 });
});

it('counts a judge failure on a locally accepted image as a missed exception', async () => {
  const { task, options } = await taskAndOptions();
  const items = planEvalQueueItems([task], options);
  const record = (disposition: 'local' | 'exception', overallPass: boolean, error: string | null) => ({
    catalogue: { methodDigest: 'example', authorCalls: 1, authoringMs: 1_000, localMs: 100, disposition, failures: [] },
    resultFile: 'result.png', totalMs: 100, settledImageMicros: disposition === 'exception' ? 5_000 : 0,
    judge: { overallPass, error },
  });
  const records = [record('local', false, null), record('local', false, 'Refused'), record('local', true, null), record('exception', false, null)];
  expect(summarizeEvalBatches(items.map((item, index) => ({ item, record: records[index] ?? null })))[0]?.method)
    .toMatchObject({ authorCalls: 1, recorded: 4, localJudged: 2, exceptions: 1, missedExceptions: 1, meanEditingMs: 350, meanEditMicros: 1_250 });
});
