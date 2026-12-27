/**
 * The tools of the program that gets a folder of photos, as an MCP server over stdin and stdout: a command line, a look at
 * a picture, and the end of the job. Every command runs in the sandbox of macOS: no network but this computer, no
 * key, nothing written outside the folder of the job, and neither the exam nor a closed folder can be read. Plain Node runs this file.
 */
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';

const { EXAM_JOB: job = '', EXAM_LOG: log = '', EXAM_TREE: tree = '' } = process.env;
const home = homedir(), LONGEST = 900_000, SHOWN = 9_000;
const text = { type: 'string' } as const;
const TOOLS = [
  { name: 'run', description: 'Runs one command line in the folder of the project and returns what it printed and its exit code. At most 15 minutes. There is no network.', inputSchema: { type: 'object', properties: { command: text }, required: ['command'], additionalProperties: false } },
  { name: 'look', description: 'Shows a picture file, at most 900 pixels long.', inputSchema: { type: 'object', properties: { file: text }, required: ['file'], additionalProperties: false } },
  { name: 'done', description: 'Ends the job. Say to the person what was done, which files need them, and what could not be done.', inputSchema: { type: 'object', properties: { summary: text }, required: ['summary'], additionalProperties: false } },
];

const quoted = (path: string) => JSON.stringify(path);
const RULES = `(version 1)(allow default)
(deny network-outbound)(allow network-outbound (remote ip "localhost:*"))(allow network-outbound (remote unix-socket))
(deny file-write* (subpath ${quoted(home)}))
(allow file-write* (subpath ${quoted(job)}) (subpath ${quoted(join(tree, 'node_modules/.cache'))}) (subpath ${quoted(join(tree, 'node_modules/.vite'))}) (subpath ${quoted(join(tree, 'node_modules/.vite-temp'))}) (subpath ${quoted(join(home, '.npm'))}))
(deny file-read* (subpath ${quoted(join(home, '.claude'))}) (subpath ${quoted(join(home, '.gimpshop-tools/handbook'))}) (subpath ${quoted(join(home, '.config'))}) (subpath ${quoted(join(home, '.ssh'))}) (subpath ${quoted(join(home, 'Library/Keychains'))}) (regex #"/(heldout|holdout|holdout-fixtures|smb)(/|$)"))
(deny file-read-data (regex #"/scripts/agent-exam/.*[.]ts$"))`;

function run(command: string): Promise<string> {
  const env = Object.fromEntries(['HOME', 'USER', 'LOGNAME', 'PATH', 'SHELL', 'TMPDIR', 'LANG'].flatMap((name) => (process.env[name] === undefined ? [] : [[name, process.env[name]]])));
  return new Promise((resolve) => {
    // A group of its own, so that everything it started ends with it.
    const child = spawn('/usr/bin/sandbox-exec', ['-p', RULES, '/bin/zsh', '-c', command], { cwd: tree, env: { ...env, GIMPSHOP_ENGINE_KEYS: 'ambient' }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    let said = '';
    const hear = (part: Buffer) => { said += part.toString(); };
    child.stdout.on('data', hear); child.stderr.on('data', hear);
    const clock = setTimeout(() => { said += '\n(stopped after 15 minutes)'; try { process.kill(-child.pid!, 'SIGTERM'); } catch { /* over already */ } }, LONGEST);
    child.on('close', (code) => {
      clearTimeout(clock);
      const plain = said.replace(/\u001b\[[0-9;]*m/gu, '');
      const shown = plain.length > SHOWN ? `${plain.slice(0, SHOWN * 0.6)}\n… (${String(plain.length - SHOWN)} letters left out) …\n${plain.slice(-SHOWN * 0.4)}` : plain;
      resolve(`${shown.trim()}\n[exit code ${String(code)}]`);
    });
  });
}

function look(file: string): { data?: string; refused?: string } {
  const path = isAbsolute(file) ? file : existsSync(join(job, file)) ? join(job, file) : join(tree, file), small = join(job, `.look-${String(process.pid)}.jpg`);
  if (!path.startsWith(job) || !existsSync(path)) return { refused: `There is no picture ${file} in the folder of this job.` };
  const made = spawnSync('/usr/bin/sips', ['-Z', '900', '-s', 'format', 'jpeg', path, '--out', small]);
  if (made.status !== 0 || !existsSync(small)) return { refused: `${file} cannot be opened as a picture.` };
  const data = readFileSync(small).toString('base64'); rmSync(small);
  return { data };
}

type Request = { id?: number | string; method: string; params?: { name?: string; arguments?: Record<string, unknown>; protocolVersion?: string } };
async function call(tool: string, input: Record<string, unknown>): Promise<unknown> {
  const started = Date.now(), seen = tool === 'look' ? look(String(input.file)) : null;
  const said = seen ? seen.refused ?? '(a picture)' : tool === 'run' ? await run(String(input.command)) : 'Thank you.';
  appendFileSync(log, `${JSON.stringify({ tool, input, answer: said, seconds: Math.round((Date.now() - started) / 1000) })}\n`);
  return { content: seen?.data ? [{ type: 'text', text: String(input.file) }, { type: 'image', data: seen.data, mimeType: 'image/jpeg' }] : [{ type: 'text', text: said }], ...(seen?.refused ? { isError: true } : {}) };
}
async function answer({ method, params }: Request): Promise<unknown> {
  if (method === 'initialize') return { protocolVersion: params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'desk', version: '1' } };
  if (method === 'tools/list') return { tools: TOOLS };
  return method === 'tools/call' ? call(params?.name ?? '', params?.arguments ?? {}) : {};
}
createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return;
  const request = JSON.parse(line) as Request;
  if (request.id === undefined) return;
  const send = (body: object) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: request.id, ...body })}\n`);
  answer(request).then((result) => send({ result }), (error: unknown) => send({ error: { code: -32000, message: String(error) } }));
});
