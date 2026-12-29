// Experiment: the geared writer straight over the Messages API. The page is the cached system part; the wish follows. Never prints the key.
import { appendFileSync, readFileSync } from 'node:fs';
const { ANTHROPIC_API_KEY: key, ASK_PICTURES = '', ASK_PICTURE, ASK_PROMPT, GEAR_FIRST = 'low', GEAR_LATER = 'low', GEAR_LOG, GEAR_MODEL = 'claude-haiku-5-5' } = process.env;
if (!/^claude-(?:haiku|sonnet)-/u.test(GEAR_MODEL)) { console.error('only Haiku and Sonnet go over the API'); process.exit(1); }
const text = readFileSync(ASK_PROMPT, 'utf8'), at = text.indexOf('# Your task'), task = text.slice(at), isCheck = text.includes('Nothing has reached the person yet'), isLater = task.includes('## Program ');
const note = (line) => { if (GEAR_LOG) appendFileSync(GEAR_LOG, `${line}\n`); };
const last = task.slice(task.lastIndexOf('## Program ')), delivered = !/did: ?['"](?:refuse|ask)['"]/u.test(last.slice(0, last.lastIndexOf('```')));
const files = new Set([...task.slice(0, task.indexOf('## Program ')).matchAll(/^(.+?\.ps[db])(?:, number \d+ on the sheet)?:$/gmu)].map(([, name]) => name)).size;
if (isCheck && files !== 1 && !/: photo, \d+x\d+/u.test(task) && !last.includes('\nCareful: ') && delivered) { note('skipped'); console.log(JSON.stringify({ result: 'KEEP', usage: { input_tokens: 0, output_tokens: 0 } })); process.exit(0); }
const gear = isLater ? GEAR_LATER : GEAR_FIRST, pictures = (ASK_PICTURES || ASK_PICTURE || '').split('\n').filter(Boolean);
const kind = (bytes) => (bytes[0] === 0x89 ? 'image/png' : 'image/jpeg');
const content = [...pictures.map((p) => { const bytes = readFileSync(p); return { type: 'image', source: { type: 'base64', media_type: kind(bytes), data: bytes.toString('base64') } }; }), { type: 'text', text: task }];
const from = Date.now(), response = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, body: JSON.stringify({ model: GEAR_MODEL, max_tokens: 16000,
  system: [{ type: 'text', text: 'You write short programs for people who run a small shop.\n\n' + text.slice(0, at), cache_control: { type: 'ephemeral' } }], ...(gear === 'off' ? { thinking: { type: 'disabled' } } : { output_config: { effort: gear } }), messages: [{ role: 'user', content }] }) });
const answer = await response.json();
if (!response.ok || answer.stop_reason !== 'end_turn') { console.error('no program', response.status, answer.error?.message ?? answer.stop_reason); note(`failed ${response.status} ${answer.stop_reason ?? ''}`); process.exit(1); }
const u = answer.usage; note(`${GEAR_MODEL.split('-')[1]} ${isCheck ? 'look' : isLater ? 'again' : 'first'} ${gear} in ${u.input_tokens} read ${u.cache_read_input_tokens} write ${u.cache_creation_input_tokens} out ${u.output_tokens} ms ${Date.now() - from}`);
console.log(JSON.stringify({ result: answer.content.filter((b) => b.type === 'text').map((b) => b.text).join(''), usage: { input_tokens: u.input_tokens, cache_read_input_tokens: u.cache_read_input_tokens, cache_creation_input_tokens: u.cache_creation_input_tokens, output_tokens: u.output_tokens } }));
