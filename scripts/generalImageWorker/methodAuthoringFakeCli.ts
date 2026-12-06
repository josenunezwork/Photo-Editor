/**
 * Test support: stand-in `agy` and `codex` executables for the look author's signed-in CLI adapters. Each one
 * answers `--version`, records what a turn received beside itself, and replies from `answer.txt` in the same
 * folder, so a test can change the reply between turns and read back exactly what was sent. No model is called.
 */
import { createHash } from 'node:crypto';
import { chmod, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface FakeMethodAuthorCli {
  readonly path: string;
  readonly profile: { readonly bytes: number; readonly sha256: string; readonly versionLine: string };
  setAnswer(text: string): Promise<void>;
  /** One entry per turn that reached the executable. */
  turns(): Promise<readonly FakeMethodAuthorTurn[]>;
}
export interface FakeMethodAuthorTurn {
  readonly argv: readonly string[];
  readonly model?: string;
  readonly text: string;
  /** Base64 image payloads in the order they were sent. */
  readonly images: readonly string[];
}

async function install(root: string, name: string, versionLine: string, body: string): Promise<FakeMethodAuthorCli> {
  const path = join(root, name), log = join(root, `${name}-turns.jsonl`), answer = join(root, `${name}-answer.txt`);
  const source = `#!${process.execPath}
const fs = require('node:fs');
const LOG = ${JSON.stringify(log)}, ANSWER = ${JSON.stringify(answer)};
const argv = process.argv.slice(2);
if (argv[0] === '--version') { console.log(${JSON.stringify(versionLine)}); process.exit(0); }
const record = turn => fs.appendFileSync(LOG, JSON.stringify({ argv, ...turn }) + '\\n');
const answer = () => fs.readFileSync(ANSWER, 'utf8');
${body}
`;
  await writeFile(path, source);
  await chmod(path, 0o700);
  await writeFile(answer, '{}');
  const bytes = await readFile(path);
  return {
    path,
    profile: { bytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex'), versionLine },
    setAnswer: text => writeFile(answer, text),
    async turns() {
      const text = await readFile(log, 'utf8').catch(() => '');
      return text.split('\n').filter(Boolean).map(line => JSON.parse(line) as FakeMethodAuthorTurn);
    },
  };
}

/**
 * An ACP stdio server. The answer file selects the turn: `HANG` never replies, `TOOL` asks for a tool permission
 * before answering `{}`, `AUTH` exits as a signed-out CLI does, and anything else is sent back as the message.
 */
export function installFakeAgyCli(root: string, versionLine = '9.9.9'): Promise<FakeMethodAuthorCli> {
  return install(root, 'fake-agy', versionLine, `
const send = value => console.log(JSON.stringify({ jsonrpc: '2.0', ...value }));
let model;
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const message = JSON.parse(line);
  if (message.method === 'initialize') send({ id: message.id, result: { protocolVersion: 1 } });
  else if (message.method === 'session/new') send({ id: message.id, result: { sessionId: 'session-1', configOptions: [{ id: 'thought_level', currentValue: 'low', options: [{ value: 'low' }] }] } });
  else if (message.method === 'session/set_model') { model = message.params.modelId; send({ id: message.id, result: {} }); }
  else if (message.method === 'session/set_config_option') send({ id: message.id, result: { configOptions: [] } });
  else if (message.method === 'session/prompt') {
    const blocks = message.params.prompt;
    record({ model, text: blocks.filter(block => block.type === 'text').map(block => block.text).join('\\n'), images: blocks.filter(block => block.type === 'image').map(block => block.data) });
    const reply = answer();
    if (reply === 'HANG') return;
    if (reply === 'AUTH') { process.stderr.write('authentication required\\n'); process.exit(1); }
    if (reply === 'TOOL') send({ method: 'session/update', params: { sessionId: 'session-1', update: { sessionUpdate: 'tool_call', toolCallId: 'tool-1' } } });
    send({ method: 'session/update', params: { sessionId: 'session-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: reply === 'TOOL' ? '{}' : reply } } } });
    send({ id: message.id, result: { stopReason: 'end_turn', usage: { inputTokens: 100, outputTokens: 10, cachedReadTokens: 0, cachedWriteTokens: 0, totalTokens: 110 } } });
  }
});`);
}

/** A one-shot `codex exec` stand-in: it writes the answer file to the `-o` path the runner names. */
export function installFakeCodexCli(root: string, versionLine = 'codex-cli 9.9.9'): Promise<FakeMethodAuthorCli> {
  return install(root, 'fake-codex', versionLine, `
let input = '';
process.stdin.on('data', chunk => { input += chunk; });
process.stdin.on('end', () => {
  const images = argv.flatMap((value, index) => argv[index - 1] === '--image' ? [fs.readFileSync(value).toString('base64')] : []);
  record({ text: input, images });
  fs.writeFileSync(argv[argv.indexOf('-o') + 1], answer());
});`);
}
