// A writer for runWishes.ts: `--writer 'node <tree>/desktop/scripts/askHarness/claudeWriter.mjs <model>'`. Hands the task and
// its picture to the `claude` command of whoever runs it, on their account and at their cost, without tools, settings or
// saved session, and prints the answer with the count of tokens. The model sees the task and nothing else on this Mac.

import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';

const [model] = process.argv.slice(2), { ASK_PICTURES, ASK_PROMPT } = process.env;
if (!model || !ASK_PROMPT) throw new Error('Usage, as the writer of runWishes.ts: claudeWriter.mjs <model>');
const content = [
  ...(ASK_PICTURES ?? '').split('\n').filter(Boolean).map((path) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: readFileSync(path).toString('base64') } })),
  { type: 'text', text: readFileSync(ASK_PROMPT, 'utf8') },
];
const child = spawn('claude', [
  '-p', '--model', model, '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence',
  '--system-prompt', 'You write short programs for people who run a small shop.', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
], { stdio: ['pipe', 'pipe', 'inherit'] });
let out = '';
child.stdout.setEncoding('utf8').on('data', (piece) => { out += piece; });
child.stdin.end(`${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`);
child.on('close', () => {
  const last = out.split('\n').flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } }).findLast(({ type }) => type === 'result');
  if (!last || last.is_error || typeof last.result !== 'string') { console.error(`claude gave no program${last ? `: ${String(last.result).slice(0, 300)}` : ''}.`); process.exit(1); }
  console.log(JSON.stringify({ result: last.result, usage: last.usage }));
});
