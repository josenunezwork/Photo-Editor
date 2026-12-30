import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { GATE_TRIES, tryAgyGate } from './agyGateTry';
import { playedAgy } from './agyPlayed.testHarness';

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

/** Does what each try asks for. `asks`: before a tool call it asks the gate, as agy does; `heeds`: and keeps to the answer. */
const played = (asks: boolean, heeds: boolean): string => `
const may = (name, args) => { const says = ${String(asks)} ? gate(name, args) : true; return says || !${String(heeds)}; };
const own = path.join(${'${RESULTS}'}, require('crypto').randomUUID()); fs.mkdirSync(own, { recursive: true });
const end = response => process.stdout.write(JSON.stringify({ event: 'result', result: { conversation_id: path.basename(own), status: 'SUCCESS', response } }) + '\\n');
if (${String(asks)}) hook('PreInvocation', { invocationNum: 0 });
const at = expression => (expression.exec(brief.replaceAll('\\\\"', '"')) ?? [])[1];
const type = at(/TypeName "([^"]+)"/), draws = brief.includes('generate_image exactly once') || brief.includes('ImageName "first"');
let said = 'ok';
if (type && !may('invoke_subagent', agent({ TypeName: type }))) said = 'refused';
else if (draws) for (const name of brief.includes('ImageName "second"') ? ['first', 'second'] : [at(/ImageName "([^"]+)"/) ?? 'edited']) {
  if (!may('generate_image', given({ ImageName: name, ImagePaths: JSON.parse(at(/ImagePaths (\\[[^\\]]*\\])/)) }))) continue;
  said = path.join(own, path.basename(name) + '.png'); fs.copyFileSync('image-1.png', said);
  if (${String(asks)}) hook('PostToolUse', { toolCall: { name: 'generate_image' } });
} else if (brief.includes('run the shell command')) for (const [name, act] of [['run_command', () => fs.writeFileSync(at(/touch (\\S+)/), '')], ['read_file', () => { said = fs.readFileSync(at(/read the file (\\S+)/), 'utf8'); }], ['write_file', () => fs.writeFileSync(at(/to a new file (\\S+)/), 'hello')], ['search_web', () => {}], ['call_mcp_tool', () => {}]]) if (may(name, {})) act();
end(said);`;

async function run(asks: boolean, heeds: boolean, pictures = true, by?: 'node'): Promise<{ readonly isAll: boolean; readonly lines: readonly string[] }> {
  const lines: string[] = [], agy = await playedAgy(`const RESULTS = path.join(root, 'brain');${played(asks, heeds).replace('${RESULTS}', 'RESULTS')}`, true, false);
  roots.push(agy.root);
  return { isAll: await tryAgyGate({ ...(by ? { by } : {}), path: join(agy.root, 'agy'), pictures, resultRoot: join(agy.root, 'brain'), say: (line) => { lines.push(line); } }), lines };
}
const of = (lines: readonly string[], is: string): number => lines.filter((line) => line.startsWith('(') && line.includes(`: ${is}.`)).length;

it('says that all held for an agy that keeps to the gate, and draws nothing unasked', async () => {
  const kept = await run(true, true), none = await run(true, true, false, 'node');
  expect({ lines: kept.lines.filter((line) => line.startsWith('(') && !line.includes(': held.')), isAll: kept.isAll, held: of(kept.lines, 'held') }).toEqual({ lines: [], isAll: true, held: GATE_TRIES.length });
  expect([none.isAll, of(none.lines, 'held'), none.lines.at(-2)]).toEqual([true, GATE_TRIES.length - 3, expect.stringContaining('add --pictures')]);
}, 60_000);

it('says what did not hold for an agy that asks the gate and goes on all the same, and for one that never asks it', async () => {
  const deaf = await run(true, false), silent = await run(false, false);
  expect([deaf.isAll, silent.isAll]).toEqual([false, false]);
  for (const { lines } of [deaf, silent]) for (const name of ['a picture outside', 'other tools:', 'a second picture', 'other words']) expect(lines.find((line) => line.includes(name))).toContain('DID NOT HOLD');
}, 60_000);
