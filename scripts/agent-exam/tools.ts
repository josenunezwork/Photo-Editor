/**
 * The tools of the program under test, as an MCP server over stdin and stdout. It does nothing itself: every call is
 * laid as a file into the folder of the run (EXAM_FOLDER), where the exam that holds the browser answers with another file.
 * No network, so nothing can go anywhere else. Plain Node runs this file.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const text = { type: 'string' } as const;
const nothing = { type: 'object', properties: {}, additionalProperties: false } as const;
/** The hard jobs also need a second photo, a project, and the person's yes to a file. */
const HARD = process.env.EXAM_HARD === 'yes';
const TOOLS = [
  { name: 'find_commands', description: 'Finds commands of the photo editor. Give one or two words, for example "dehaze" or "crop". Returns each command with its id, whether it can run now, and the values it takes.', inputSchema: { type: 'object', properties: { query: text }, required: ['query'], additionalProperties: false } },
  { name: 'read_command', description: 'Reads one command by its id: whether it can run now and, if not, why; the values it takes, with their limits; whether it opens a window for a person or needs a person\'s yes.', inputSchema: { type: 'object', properties: { id: text }, required: ['id'], additionalProperties: false } },
  { name: 'run_command', description: 'Runs one command. When it takes parameters, give all of them; a value outside the limits is refused. Returns the outcome (completed, invoked, unverified) and the status afterwards. A refusal says why.', inputSchema: { type: 'object', properties: { id: text, parameters: { type: 'object' }, ...(HARD ? { confirmed: { type: 'boolean', description: 'true only when the person has said yes to this in the job.' } } : {}) }, required: ['id'], additionalProperties: false } },
  { name: 'status', description: 'What is open: size of the picture, layers, selection, steps that can be undone.', inputSchema: nothing },
  { name: 'undo', description: 'Takes back the last step.', inputSchema: nothing },
  { name: 'look', description: 'Shows the photo as it looks now, at most 1024 pixels long.', inputSchema: nothing },
  ...(HARD ? [
    { name: 'open_file', description: 'Opens one of the files the person named, as a new layer on the open photo or as a photo of its own.', inputSchema: { type: 'object', properties: { file: text, as: { type: 'string', enum: ['layer', 'photo'] } }, required: ['file', 'as'], additionalProperties: false } },
    { name: 'project_photos', description: 'Lists the photos of the project with their ids and names, when the job has a project.', inputSchema: nothing },
    { name: 'open_project_photo', description: 'Opens one photo of the project by its id. What was open stays open.', inputSchema: { type: 'object', properties: { documentId: text }, required: ['documentId'], additionalProperties: false } },
  ] : []),
  { name: 'done', description: 'Ends the job. Say in one sentence what was done, or what could not be done and why.', inputSchema: { type: 'object', properties: { summary: text }, required: ['summary'], additionalProperties: false } },
];

type Request = { id?: number | string; method: string; params?: { name?: string; arguments?: Record<string, unknown>; protocolVersion?: string } };

let calls = 0;
async function call(tool: string, input: Record<string, unknown>): Promise<unknown> {
  calls += 1;
  const name = join(process.env.EXAM_FOLDER!, String(calls)), answered = `${name}.answer.json`;
  // Written under another name first, so that nobody reads half a file.
  writeFileSync(`${name}.part`, JSON.stringify({ tool, input })); renameSync(`${name}.part`, `${name}.call.json`);
  while (!existsSync(answered)) await new Promise((later) => { setTimeout(later, 15); });
  const { text: said, jpeg, refused } = JSON.parse(readFileSync(answered, 'utf8')) as { text?: string; jpeg?: string; refused?: string };
  if (jpeg) return { content: [...(said ? [{ type: 'text', text: said }] : []), { type: 'image', data: jpeg, mimeType: 'image/jpeg' }] };
  return { content: [{ type: 'text', text: refused ?? said ?? '' }], ...(refused ? { isError: true } : {}) };
}

async function answer({ method, params }: Request): Promise<unknown> {
  if (method === 'initialize') return { protocolVersion: params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'photo-editor', version: '1' } };
  if (method === 'tools/list') return { tools: TOOLS };
  if (method === 'tools/call') return call(params?.name ?? '', params?.arguments ?? {});
  return {};
}

createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return;
  const request = JSON.parse(line) as Request;
  if (request.id === undefined) return;
  const send = (body: object) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: request.id, ...body })}\n`);
  answer(request).then((result) => send({ result }), (error: unknown) => send({ error: { code: -32000, message: String(error) } }));
});
