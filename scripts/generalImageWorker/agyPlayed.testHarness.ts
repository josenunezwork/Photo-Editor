import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAgyImageService } from './agyImageService';

const ID = '11111111-2222-4333-8444-555555555555';

/** A made-up agy with the real process, gate and checks around it. `root` is the caller's to remove. */
export async function playedAgy(body: string, signedIn = true, asksGate = true, version = '1.6.4', choiceFile?: string) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'gia-agy-service-'))), path = join(root, 'agy'), results = join(root, 'brain');
  await mkdir(join(results, ID), { recursive: true });
  const script = `#!${process.execPath}
const fs = require('fs'), path = require('path'), root = ${JSON.stringify(root)}, folder = path.join(${JSON.stringify(results)}, ${JSON.stringify(ID)});
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('${version}'); process.exit(0); }
if (args[0] === 'login') fs.writeFileSync(path.join(root, 'asked-sign-in'), '');
if (args[0] === 'login') process.exit(${signedIn ? '0' : '1'});
fs.appendFileSync(path.join(root, 'calls'), JSON.stringify(process.cwd()) + '\\n');
const reply = response => process.stdout.write(JSON.stringify({ event: 'result', result: { conversation_id: ${JSON.stringify(ID)}, status: 'SUCCESS', response } }) + '\\n');
/** Asks this call's gate the way agy does before a tool call, and says whether it allowed it. */
const hook = (event, input) => {
  const entry = JSON.parse(fs.readFileSync('.agents/hooks.json', 'utf8'))['gimpshop-image-gate'][event]?.[0], command = (entry?.hooks?.[0] ?? entry)?.command;
  return command ? JSON.parse(require('child_process').execFileSync('/bin/sh', ['-c', command], { input: JSON.stringify({ hookEventName: event, ...input }), encoding: 'utf8' })) : {};
};
const gate = (name, args = {}) => hook('PreToolUse', { toolCall: { name, args } }).decision === 'allow';
const turn = JSON.parse(fs.readFileSync(0, 'utf8')), brief = turn.message.content;
const given = (more = {}) => ({ ImagePaths: fs.readdirSync('.').filter(name => name.startsWith('image-')).sort().map(name => path.join(process.cwd(), name)),
  Prompt: JSON.parse(brief.split('Prompt (a JSON string): ')[1]), ImageName: 'edit', AspectRatio: '4:3', ...more });
const agent = (more = {}) => ({ TypeName: 'image-generator', Role: 'Image Editor', Prompt: 'Call generate_image once.', ...more });
const edits = () => gate('invoke_subagent', agent()) && gate('generate_image', given());
if (${String(asksGate)}) hook('PreInvocation', { invocationNum: 0 });
if (${String(asksGate)}) edits();
${body}
`;
  await writeFile(path, script);
  await chmod(path, 0o700);
  const profile = { version: 'test', versionLine: version, bytes: (await stat(path)).size, sha256: createHash('sha256').update(script).digest('hex') };
  const said: string[] = [];
  const service = createAgyImageService({ onUnavailable: reason => { said.push(reason); }, executablePath: path, executableProfile: profile, ...(choiceFile === undefined ? {} : { choiceFile }), process: { resultRoot: results, retryWaitMs: 1, killGraceMs: 100 } });
  const calls = () => readFile(join(root, 'calls'), 'utf8').then(text => text.trim().split('\n').map(line => JSON.parse(line) as string), () => []);
  return { root, service, calls, said };
}
