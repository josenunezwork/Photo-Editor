import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import tasks from './tasks.json';
import { EvalBudgetTracker } from './budget';
import { CODEX_JUDGE_MODEL, runCodexCliJudge, runMultimodalJudge } from './judge';
import { encodePngBytes } from './imageIo';
import type { EvalTaskDefinition } from './types';

const fixture = vi.hoisted(() => ({ executable: '' }));
vi.mock('../generalImageWorker/codexCliProcess', async importOriginal => ({
  ...await importOriginal<typeof import('../generalImageWorker/codexCliProcess')>(),
  get CODEX_CLI_DEFAULT_EXECUTABLE() { return fixture.executable; },
}));

const task: EvalTaskDefinition = {
  ...tasks.tasks[0] as EvalTaskDefinition,
  rubric: [{ id: 'one', check: 'Respect the edit mask.' }, { id: 'two', check: 'Preserve the original framing.' }],
};
const source = { width: 1, height: 1, data: Uint8Array.of(10, 20, 30, 255) };
const result = { width: 1, height: 1, data: Uint8Array.of(15, 30, 45, 255) };
const input = { task, runKey: task.id, source, result };
const tempDirs: string[] = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  for (const dir of tempDirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function fakeCodex(answer: string): Promise<string> {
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
  const images = args.flatMap((v, i) => v === '--image' ? [fs.readFileSync(args[i + 1]).toString('base64')] : []);
  const schema = JSON.parse(fs.readFileSync(args[args.indexOf('--output-schema') + 1], 'utf8'));
  let prompt = '';
  process.stdin.on('data', data => { prompt += data; });
  process.stdin.on('end', () => {
    fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, cwd: process.cwd(), images, schema, prompt, hasApiKey: !!process.env.OPENAI_API_KEY }) + '\\n');
    fs.writeFileSync(args[args.indexOf('-o') + 1], ${JSON.stringify(answer)});
  });
}
`, { mode: 0o700 });
  return log;
}

it('uses fresh read-only subscription sessions, identical attachments and rubric, and the Gemini parser', async () => {
  const text = JSON.stringify({ overallPass: true, checks: [{ id: 'one', pass: true, reason: '  Within mask. ' }] });
  const log = await fakeCodex(text);
  vi.stubEnv('OPENAI_API_KEY', 'fixture-key');
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ candidates: [{ content: { parts: [{ text }] } }] }));
  const gemini = await runMultimodalJudge({ ...input, apiKey: 'fixture-key', budget: new EvalBudgetTracker(), fetcher });
  const first = await runCodexCliJudge(input);
  expect(first).toMatchObject({ provider: 'codex-cli', model: CODEX_JUDGE_MODEL, usageStatus: 'subscription', settledMicros: 0, error: null, overallPass: false });
  const second = await runCodexCliJudge(input);
  expect(second).toMatchObject({ overallPass: gemini.overallPass, checks: gemini.checks, summary: gemini.summary });
  const calls = (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line) as { cwd: string; args: string[]; images: string[]; schema: unknown; prompt: string; hasApiKey: boolean });
  expect(calls).toHaveLength(2);
  expect(calls[0]!.cwd).not.toBe(calls[1]!.cwd);
  const geminiBody = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body));
  for (const call of calls) {
    expect(call.args).toEqual(expect.arrayContaining(['exec', '--ephemeral', '--sandbox', 'read-only', '-m', CODEX_JUDGE_MODEL, 'service_tier="ultrafast"', 'model_reasoning_effort="high"', 'forced_login_method="chatgpt"']));
    expect(call.args).not.toContain('resume');
    expect(call.hasApiKey).toBe(false);
    expect(call.images).toEqual([source, result].map(image => Buffer.from(encodePngBytes(image)).toString('base64')));
    expect(call.prompt).toBe([geminiBody.systemInstruction.parts[0].text, geminiBody.contents[0].parts[4].text].join('\n\n'));
    expect(call.schema).toMatchObject({ type: 'object', additionalProperties: false, required: ['overallPass', 'summary', 'checks'] });
    expect(JSON.parse(JSON.stringify(call.schema, (key, value: unknown) => key === 'additionalProperties' ? undefined : key === 'type' && typeof value === 'string' ? value.toUpperCase() : value))).toEqual(geminiBody.generationConfig.responseFormat.text.schema);
    await expect(stat(call.cwd)).rejects.toMatchObject({ code: 'ENOENT' });
  }
}, 15_000);

it('reports malformed structured output as a failed, unmetered judgement', async () => {
  await fakeCodex('{malformed');
  await expect(runCodexCliJudge(input)).resolves.toMatchObject({
    settledMicros: 0, usageStatus: 'subscription', overallPass: false, error: 'Judge returned invalid JSON.',
  });
});
