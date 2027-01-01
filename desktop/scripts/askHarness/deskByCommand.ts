/**
 * The desk led by the signed-in `claude` command: it keeps the conversation, and calls the same four tools through a small server of
 * its own kind (MCP) that only hands each call on to this process, as files in the folder of the run: nothing listens on any address.
 * It costs no API money. For models that the API key is not for.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { atDesk, deskTools, saidOf, type DeskEnd, type DeskTask } from '@/lib/automation/askDesk/takeDesk';
import type { Said } from '@/lib/automation/askDesk/talk';
import { openClock } from '@/lib/automation/askDesk/waits';

import { saveHandImage } from '../../../scripts/hand/io';
import { CLAUDE_ALONE } from '../../src/claudeAlone';
import { spawnTied } from '../../src/spawnTied';

/** Speaks MCP on stdin and stdout, and lays each call down as a file until its answer lies there. Kept as text so that it runs outside of the tree. */
const relayFor = (all: ReturnType<typeof deskTools>): string => `import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
const folder = process.argv[2], tools = ${JSON.stringify(all.map(({ description, input_schema: inputSchema, name }) => ({ name, description, inputSchema })))};
const say = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\\n');
let left = '', count = 0;
const pause = () => new Promise((done) => { setTimeout(done, 60); });
process.stdin.setEncoding('utf8').on('data', (piece) => { left += piece; const lines = left.split('\\n'); left = lines.pop(); for (const line of lines) if (line.trim()) void take(JSON.parse(line)); });
async function take({ id, method, params }) {
  if (method === 'initialize') return say(id, { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'desk', version: '1' } });
  if (method === 'tools/list') return say(id, { tools });
  if (method === 'tools/call') { const mine = folder + '/call-' + (count += 1); writeFileSync(mine + '.new', JSON.stringify({ name: params.name, input: params.arguments ?? {} })); renameSync(mine + '.new', mine + '.json'); while (!existsSync(mine + '.reply.json')) await pause(); return say(id, JSON.parse(readFileSync(mine + '.reply.json', 'utf8'))); }
  if (id !== undefined) say(id, {});
}
`;

export interface CommandLead { readonly model: string; readonly effort: string; /** Where the views and the relay lie. */ readonly desk: string }
/** At the end of its time the command is stopped, and what is saved goes out. */
export async function takeDeskByCommand(given: Omit<DeskTask, 'model' | 'talk'>, lead: CommandLead): Promise<DeskEnd> {
  const clock = openClock(given.limits.ms, given.waited);
  try { return await leadByCommand({ ...given, signal: AbortSignal.any([given.signal, clock.signal]) }, lead); } finally { clock.end(); }
}
async function leadByCommand(task: Omit<DeskTask, 'model' | 'talk'>, { desk: folder, effort, model }: CommandLead): Promise<DeskEnd> {
  const tools = deskTools(task.front), desk = await atDesk(task), { onTurn, page, signal } = task;
  let count = 0, end: DeskEnd | null = null;
  mkdirSync(folder, { recursive: true });
  const part = async (one: Said): Promise<{ readonly type: 'text'; readonly text: string } | { readonly type: 'image'; readonly data: string; readonly mimeType: string }> => {
    if (one.is === 'words') return { type: 'text', text: one.text };
    const path = join(folder, `${process.pid.toString()}-view-${(count += 1).toString().padStart(3, '0')}.jpg`);
    await saveHandImage(path, one.pixels.width, one.pixels.height, one.pixels.data, { quality: 90 });
    return { type: 'image', data: readFileSync(path).toString('base64'), mimeType: 'image/jpeg' };
  };
  const answer = async (call: { name: string; input: unknown }): Promise<object> => {
    if (end) return { content: [{ type: 'text', text: 'The work has ended. Say nothing more.' }] };
    const { turn } = desk.pay(0);
    onTurn?.(`turn ${turn.toString()}: [${call.name} ${JSON.stringify(call.input).slice(0, 300)}]`);
    const reply = await desk.call({ id: turn.toString(), ...call });
    if ('outcome' in reply) { end = reply; return { content: [{ type: 'text', text: 'Handed over. The work has ended; say nothing more.' }] }; }
    const note = desk.note();
    return { ...(reply.isError ? { isError: true } : {}), content: await Promise.all([...saidOf(reply), ...(note ? [{ is: 'words', text: note } as const] : [])].map(part)) };
  };
  const relay = resolve(folder, 'relay.mjs');
  writeFileSync(relay, relayFor(tools));
  let isOver = false;
  /** One call after the other, as they come. */
  const serve = async (): Promise<void> => {
    for (let n = 1; !isOver;) {
      const mine = join(folder, `call-${n.toString()}`);
      if (!existsSync(`${mine}.json`)) { await new Promise((done) => { setTimeout(done, 60); }); continue; }
      const reply = await answer(JSON.parse(readFileSync(`${mine}.json`, 'utf8')) as { name: string; input: unknown }).catch((error: unknown) => ({ isError: true, content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }] }));
      writeFileSync(`${mine}.reply.new`, JSON.stringify(reply)); renameSync(`${mine}.reply.new`, `${mine}.reply.json`);
      n += 1;
    }
  };
  const first = await Promise.all(desk.first.map(async (one) => { const said = await part(one); return said.type === 'text' ? said : { type: 'image', source: { type: 'base64', media_type: said.mimeType, data: said.data } }; }));
  // The person's own sign-in, and nothing of their settings, tools or keys.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== 'CLAUDE_CONFIG_DIR' && !/ANTHROPIC|EMAIL|KEY|TOKEN|SECRET/u.test(name)));
  const child = spawnTied('claude', ['-p', '--model', model, '--effort', effort, '--tools', '', '--strict-mcp-config', '--mcp-config', JSON.stringify({ mcpServers: { desk: { command: process.execPath, args: [relay, resolve(folder)] } } }), '--allowedTools', tools.map(({ name }) => `mcp__desk__${name}`).join(','), '--permission-mode', 'dontAsk', '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence', '--system-prompt', page, '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'], { stdio: ['pipe', 'pipe', 'inherit'], signal, cwd: folder, env: { ...env, ...CLAUDE_ALONE } });
  let out = '';
  child.stdout.setEncoding('utf8').on('data', (piece: string) => { out += piece; });
  child.stdin.on('error', () => undefined).end(`${JSON.stringify({ type: 'user', message: { role: 'user', content: first } })}\n`);
  const serving = serve();
  await new Promise<void>((done) => { child.once('error', () => { done(); }); child.once('close', () => { done(); }); });
  isOver = true;
  await serving;
  const last = out.split('\n').filter((line) => line.includes('"type":"result"')).map((line) => JSON.parse(line) as { is_error?: boolean; result?: string; total_cost_usd?: number }).at(-1), usd = last?.total_cost_usd ?? 0;
  onTurn?.(`the command says $${usd.toFixed(4)} and: ${last?.result?.slice(0, 300) ?? 'nothing'}`);
  return { ...(end ?? desk.best() ?? desk.nothing()), usd };
}
