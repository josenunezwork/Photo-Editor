import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { afterEach, expect, it, vi } from 'vitest';
import tasks from './tasks.json';
import { EvalBudgetTracker } from './budget';
import { CODEX_JUDGE_MODEL, judgeHoldMicros, runCodexCliJudge, runMultimodalJudge } from './judge';
import { encodePngBytes } from './imageIo';
import { parseEvalTaskFile } from './tasks';
import type { EvalTaskDefinition } from './types';

const fixture = vi.hoisted(() => ({ executable: '' }));
vi.mock('../generalImageWorker/codexCliProcess', async importOriginal => ({
  ...await importOriginal<typeof import('../generalImageWorker/codexCliProcess')>(),
  get CODEX_CLI_DEFAULT_EXECUTABLE() { return fixture.executable; },
}));

const task: EvalTaskDefinition = {
  ...parseEvalTaskFile(tasks).tasks[0]!,
  preservationCrops: [
    { label: 'Pane edge', x: 1, y: 0, width: 2, height: 1 },
    { label: 'Keypad', x: 0, y: 1, width: 1, height: 1 },
  ],
  rubric: [{ id: 'one', check: 'Respect the edit mask.' }, { id: 'two', check: 'Preserve the original framing.' }],
};
const source = { width: 3, height: 2, data: Uint8Array.from({ length: 24 }, (_, index) => index) };
const result = { width: 3, height: 2, data: Uint8Array.from({ length: 24 }, (_, index) => index + 30) };
const input = { task, runKey: task.id, source, result };
const expectedCrops = [
  { label: 'Pane edge', source: { x: 1, y: 0, width: 2, height: 1 }, result: { x: 1, y: 0, width: 2, height: 1 } },
  { label: 'Keypad', source: { x: 0, y: 1, width: 1, height: 1 }, result: { x: 0, y: 1, width: 1, height: 1 } },
];
const tempDirs: string[] = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  for (const dir of tempDirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function fakeCodex(answer: string, failure: boolean | 402 | 503 = false): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'eval-judge-test-'));
  tempDirs.push(dir);
  const log = join(dir, 'calls.jsonl');
  fixture.executable = join(dir, 'codex');
  await writeFile(fixture.executable, `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
if (args[0] === '--version') {
  if (process.env.OPENAI_API_KEY) process.exit(1);
  console.log('codex-cli 0.169.0');
} else {
  if (${JSON.stringify(failure)} === true) {
    console.log('You have hit your usage limit.');
    process.exit(1);
  }
  if (${JSON.stringify(failure)} === 402 || (${JSON.stringify(failure)} === 503 && !fs.existsSync(${JSON.stringify(join(dir, 'failed-once'))}))) {
    fs.writeFileSync(${JSON.stringify(join(dir, 'failed-once'))}, '');
    console.log(JSON.stringify({ type: 'turn.failed', error: { message: 'unexpected status ' + ${JSON.stringify(failure)} + ' private upstream fixture' } }));
    process.exit(1);
  }
  const images = args.flatMap((v, i) => v === '--image' ? [fs.readFileSync(args[i + 1]).toString('base64')] : []);
  const schema = JSON.parse(fs.readFileSync(args[args.indexOf('--output-schema') + 1], 'utf8'));
  let prompt = '';
  process.stdin.on('data', data => { prompt += data; });
  process.stdin.on('end', () => {
    fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, cwd: process.cwd(), images, schema, prompt, hasApiKey: !!process.env.OPENAI_API_KEY }) + '\\n');
    fs.writeFileSync(args[args.indexOf('-o') + 1], ${JSON.stringify(answer)});
    console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 140, output_tokens: 28, cached_input_tokens: 120 } }));
  });
}
`, { mode: 0o700 });
  return log;
}

it('uses fresh subscription sessions and sends the same ordered, labelled native crops and rubric to both judges', async () => {
  const text = JSON.stringify({ overallPass: true, checks: [{ id: 'one', pass: true, reason: '  Within mask. ' }] });
  const log = await fakeCodex(text);
  vi.stubEnv('OPENAI_API_KEY', 'fixture-key');
  const budget = new EvalBudgetTracker();
  const fetcher = vi.fn<typeof fetch>(async () => {
    expect(budget.heldMicros()).toBe(judgeHoldMicros());
    return Response.json({ candidates: [{ content: { parts: [{ text }] } }] });
  });
  const gemini = await runMultimodalJudge({ ...input, apiKey: 'fixture-key', budget, fetcher });
  const first = await runCodexCliJudge(input);
  expect(first).toMatchObject({ provider: 'codex-cli', model: CODEX_JUDGE_MODEL, usageStatus: 'subscription', settledMicros: 0, error: null, overallPass: false, sentPreservationCrops: expectedCrops });
  expect(first).toMatchObject({ inputTokens: 140, outputTokens: 28, cachedInputTokens: 120 });
  const second = await runCodexCliJudge(input);
  expect(second).toMatchObject({ overallPass: gemini.overallPass, checks: gemini.checks, summary: gemini.summary });
  expect(gemini).toMatchObject({ error: null, sentPreservationCrops: expectedCrops });
  const calls = (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line) as { cwd: string; args: string[]; images: string[]; schema: unknown; prompt: string; hasApiKey: boolean });
  expect(calls).toHaveLength(2);
  expect(calls[0]!.cwd).not.toBe(calls[1]!.cwd);
  const geminiBody = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body));
  const expectedImages = [
    source,
    result,
    { width: 2, height: 1, data: source.data.slice(4, 12) },
    { width: 2, height: 1, data: result.data.slice(4, 12) },
    { width: 1, height: 1, data: source.data.slice(12, 16) },
    { width: 1, height: 1, data: result.data.slice(12, 16) },
  ].map(encodePngBytes).map(bytes => Buffer.from(bytes).toString('base64'));
  const captions = [
    'Image 1 (image-01.png): Whole SOURCE photo',
    'Image 2 (image-02.png): Whole RESULT photo',
    'Image 3 (image-03.png): SOURCE crop — Pane edge',
    'Image 4 (image-04.png): RESULT crop — Pane edge',
    'Image 5 (image-05.png): SOURCE crop — Keypad',
    'Image 6 (image-06.png): RESULT crop — Keypad',
  ];
  const parts = geminiBody.contents[0].parts;
  const prompt = parts.at(-1).text;
  expect(parts.slice(0, -1)).toEqual(captions.flatMap((caption, index) => [
    { text: caption },
    { inlineData: { mimeType: 'image/png', data: expectedImages[index] } },
  ]));
  for (const caption of captions.slice(2)) expect(prompt).toContain(caption);
  expect(prompt).toContain('Fail any rubric check contradicted by a crop');
  for (const check of task.rubric) expect(prompt).toContain(`- ${check.id}: ${check.check}`);
  for (const call of calls) {
    expect(call.args).toEqual(expect.arrayContaining(['exec', '--ephemeral', '--sandbox', 'read-only', '-m', CODEX_JUDGE_MODEL, 'service_tier="ultrafast"', 'model_reasoning_effort="high"', 'forced_login_method="chatgpt"']));
    expect(call.args).not.toContain('resume');
    expect(call.hasApiKey).toBe(false);
    expect(call.images).toEqual(expectedImages);
    expect(call.args.filter((_, index) => call.args[index - 1] === '--image').map(path => path.split('/').at(-1))).toEqual([
      'image-01.png', 'image-02.png', 'image-03.png', 'image-04.png', 'image-05.png', 'image-06.png',
    ]);
    expect(call.prompt).toBe([geminiBody.systemInstruction.parts[0].text, prompt].join('\n\n'));
    expect(call.schema).toMatchObject({ type: 'object', additionalProperties: false, required: ['overallPass', 'summary', 'checks'] });
    expect(JSON.parse(JSON.stringify(call.schema, (key, value: unknown) => key === 'additionalProperties' ? undefined : key === 'type' && typeof value === 'string' ? value.toUpperCase() : value))).toEqual(geminiBody.generationConfig.responseFormat.text.schema);
    await expect(stat(call.cwd)).rejects.toMatchObject({ code: 'ENOENT' });
  }
}, 15_000);

it('records the sent crops even when the Codex verdict is malformed', async () => {
  await fakeCodex('{malformed');
  await expect(runCodexCliJudge(input)).resolves.toMatchObject({
    settledMicros: 0, usageStatus: 'subscription', overallPass: false, error: 'Judge returned invalid JSON.', sentPreservationCrops: expectedCrops,
  });
});

it('rejects missing visual verdicts when candidate scoring requires complete Sol evidence', async () => {
  await fakeCodex(JSON.stringify({ overallPass: true, checks: [{ id: 'one', pass: true, reason: 'Within mask.' }] }));
  expect((await runCodexCliJudge({ ...input, strictChecks: true })).error).toBe('Judge did not return one verdict per requested check.');
});

it('keeps native crop dimensions when whole images are resized', async () => {
  const large = { width: 1030, height: 4, data: Uint8Array.from({ length: 1030 * 4 * 4 }, (_, index) => index % 251) };
  const largeTask = { ...task, preservationCrops: [{ label: 'Long seam', x: 2, y: 1, width: 1027, height: 1 }] };
  const fetcher = vi.fn<typeof fetch>(async () => new Response(null, { status: 503 }));
  const judgment = await runMultimodalJudge({
    ...input, task: largeTask, source: large, result: large, apiKey: 'fixture-key', budget: new EvalBudgetTracker(), fetcher,
  });
  const payload = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body));
  const images = payload.contents[0].parts.flatMap((part: { inlineData?: { data: string } }) =>
    part.inlineData ? [PNG.sync.read(Buffer.from(part.inlineData.data, 'base64'))] : [],
  ) as PNG[];
  expect(images.map(image => [image.width, image.height])).toEqual([[1024, 4], [1024, 4], [1027, 1], [1027, 1]]);
  expect(images[2]!.data).toEqual(Buffer.from(large.data.slice(1032 * 4, 2059 * 4)));
  expect(judgment).toMatchObject({
    error: 'http-503',
    sentPreservationCrops: [{ label: 'Long seam', source: { x: 2, y: 1, width: 1027, height: 1 }, result: { x: 2, y: 1, width: 1027, height: 1 } }],
  });
});

it('returns a failed judgement without dispatch or a Gemini hold for an invalid crop', async () => {
  const log = await fakeCodex('{}');
  const bad = { ...input, task: { ...task, preservationCrops: [{ label: 'Off canvas', x: 3, y: 0, width: 1, height: 1 }] } };
  const budget = new EvalBudgetTracker();
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({}));
  for (const verdict of [
    await runCodexCliJudge(bad),
    await runMultimodalJudge({ ...bad, apiKey: 'fixture-key', budget, fetcher }),
  ]) {
    expect(verdict).toMatchObject({
      overallPass: false, settledMicros: 0, error: expect.stringContaining('"Off canvas" is outside'), sentPreservationCrops: [],
    });
  }
  await expect(stat(log)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(fetcher).not.toHaveBeenCalled();
  expect(budget.snapshot().entries).toEqual([]);
});

it('rejects evidence over the inline request limit before reserving Gemini spend', async () => {
  const longLabel = 'x'.repeat(5_000_000);
  const largeTask = { ...task, preservationCrops: [{ label: longLabel, x: 0, y: 0, width: 1, height: 1 }] };
  const budget = new EvalBudgetTracker();
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({}));
  const judgment = await runMultimodalJudge({ ...input, task: largeTask, apiKey: 'fixture-key', budget, fetcher });
  expect(fetcher.mock.calls.length).toBe(0);
  expect(judgment.error).toBe('Judge evidence exceeds the Gemini inline request limit.');
  expect(judgment.overallPass).toBe(false);
  expect(judgment.settledMicros).toBe(0);
  expect(judgment.sentPreservationCrops?.length).toBe(0);
  expect(budget.snapshot().entries).toEqual([]);
});

it('judges the correction against the saved first draft, with the original as context', async () => {
  const text = JSON.stringify({ summary: 'The correction improved the draft.', overallPass: true, checks: [
    { id: 'one', pass: true, reason: 'Cleaner.' }, { id: 'two', pass: true, reason: 'Stable.' },
  ] });
  const log = await fakeCodex(text);
  const original = { ...source, data: source.data.map(value => value + 55) };
  const result = await runCodexCliJudge({
    ...input, original, task: {
      ...task, followup: { resultPath: 'saved.png', sha256: 'f'.repeat(64), primaryMeasure: 'outside', originalGoal: 'Remove the old mark.' },
    },
  });
  expect(result).toMatchObject({ overallPass: true, error: null, sentPreservationCrops: expectedCrops });
  const call = JSON.parse((await readFile(log, 'utf8')).trim()) as { prompt: string; images: string[] };
  expect(call.images).toHaveLength(7);
  expect(call.images[0]).toBe(Buffer.from(encodePngBytes(source)).toString('base64'));
  expect(call.images.at(-1)).toBe(Buffer.from(encodePngBytes(original)).toString('base64'));
  expect(call.prompt).toContain('Image 1 is the saved first draft. Image 2 is the second draft');
  expect(call.prompt).toContain('Image 7 (image-07.png): Original photo before either edit');
});

it('reports a Codex subscription limit and a Gemini HTTP rate refusal to the shared stop', async () => {
  await fakeCodex('{}', true);
  const stop = new AbortController();
  const onRefusal = vi.fn();
  const quota = { signal: stop.signal, onRefusal };
  const cli = await runCodexCliJudge({ ...input, quota });
  expect(cli.error).toBe('Codex CLI subscription usage limit reached.');
  expect(onRefusal).toHaveBeenNthCalledWith(1, null);

  const budget = new EvalBudgetTracker();
  const fetcher = vi.fn<typeof fetch>(async () => new Response(null, { status: 429 }));
  const gemini = await runMultimodalJudge({ ...input, apiKey: 'fixture-key', budget, fetcher, quota });
  expect(gemini.error).toBe('http-429');
  expect(onRefusal).toHaveBeenNthCalledWith(2, 429);
  expect(budget.heldMicros()).toBe(0);

  stop.abort(new Error('Stopped by peer quota refusal'));
  await expect(runMultimodalJudge({ ...input, apiKey: 'fixture-key', budget, fetcher, quota })).rejects.toThrow('Stopped by peer');
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('retries a scoring judge on HTTP 503 and stops on HTTP 402 without leaking provider text', async () => {
  const answer = JSON.stringify({ overallPass: false, checks: [] });
  const scoreModelFailure = vi.fn();
  const quota = { signal: new AbortController().signal, onRefusal: vi.fn(), onProcessFailure: vi.fn() };
  await fakeCodex(answer, 503);
  expect(await runCodexCliJudge({ ...input, quota, scoreModelFailure })).toMatchObject({ error: null });
  expect(scoreModelFailure).toHaveBeenCalledExactlyOnceWith('transient', true);
  expect(quota.onRefusal).not.toHaveBeenCalled();
  expect(quota.onProcessFailure).not.toHaveBeenCalled();

  await fakeCodex(answer, 402);
  const failed = await runCodexCliJudge({ ...input, quota, scoreModelFailure });
  expect(failed.error).toBe('Codex CLI subscription usage limit reached.');
  expect(quota.onRefusal).toHaveBeenCalledExactlyOnceWith(402);
  expect(scoreModelFailure).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(failed)).not.toContain('private upstream fixture');
  expect(quota.onProcessFailure).not.toHaveBeenCalled();

  await fakeCodex(answer, 503);
  const terminal = await runCodexCliJudge({ ...input, quota });
  expect(terminal.error).toMatch(/^Codex CLI judge failed/);
  expect(quota.onProcessFailure).toHaveBeenCalledExactlyOnceWith(expect.any(String));
  expect(quota.onRefusal).toHaveBeenCalledTimes(1);
});
