import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it, onTestFinished, vi } from 'vitest';

import { photo, secretsIn } from '@/lib/automation/programBox/privatePlaces.harness';

import { readPhotos } from '../ask/askRun';
import { askClaude } from './chainPorts';
import { Purse } from './purse';

it('starts the signed-in command in an empty folder of its own each time, without any notes of the person, for it keeps some for each folder it ever stood in', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'ask-where-')), command = join(folder, 'claude');
  onTestFinished(() => { vi.unstubAllEnvs(); rmSync(folder, { recursive: true, force: true }); });
  writeFileSync(command, '#!/bin/sh\ncat > /dev/null\nprintf \'{"type":"result","result":"%s"}\\n\' "$(pwd -P) $(($(ls -A | wc -l))) $CLAUDE_CODE_DISABLE_CLAUDE_MDS$CLAUDE_CODE_DISABLE_AUTO_MEMORY$CLAUDE_CODE_DISABLE_ENVIRONMENT_INFO$CLAUDE_CODE_DISABLE_CURRENT_DATE"\n');
  chmodSync(command, 0o755);
  vi.stubEnv('PATH', `${folder}:${process.env.PATH ?? ''}`);
  const ask = askClaude({ asker: null, env: {}, desk: join(folder, 'desk'), effort: 'low', purse: new Purse(join(folder, 'none.jsonl'), { claude: 0, pictures: 0 }) });
  const once = async (): Promise<string[]> => (await ask({ for: 'test', model: 'small', page: '', words: 'where?', pictures: [] } as unknown as Parameters<typeof ask>[0], AbortSignal.timeout(2500))).text.split(' ');
  const [first, second] = [await once(), await once()];
  expect([first.slice(1), second.slice(1), first[0] === second[0]]).toEqual([['0', '1111'], ['0', '1111'], false]);
  await vi.waitFor(() => { expect([first, second].map(([own]) => existsSync(own!))).toEqual([false, false]); });
});

it('a later question of the desk ends a piece where the first one ended, letter by letter, and keeps it for five minutes', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'ask-again-')), command = join(folder, 'claude'), heard = join(folder, 'heard');
  onTestFinished(() => { vi.unstubAllEnvs(); rmSync(folder, { recursive: true, force: true }); });
  writeFileSync(command, `#!/bin/sh\n[ "$1" = --version ] && { echo '2.1.346 (Claude Code)'; exit; }\ncat > '${heard}'\nprintf '{"type":"result","result":"%s"}\\n' "$FORCE_PROMPT_CACHING_5M.$DISABLE_PROMPT_CACHING"\n`);
  chmodSync(command, 0o755);
  vi.stubEnv('PATH', `${folder}:${process.env.PATH ?? ''}`);
  const ask = askClaude({ asker: null, env: {}, desk: join(folder, 'desk'), effort: 'low', purse: new Purse(join(folder, 'none.jsonl'), { claude: 0, pictures: 0 }) });
  const said = async (page: string, words: string): Promise<readonly unknown[]> => { const { text } = await ask({ for: 'desk', model: 'large', page, words, pictures: [] }, AbortSignal.timeout(2500)); return [text, ...(JSON.parse(readFileSync(heard, 'utf8')) as { message: { content: unknown[] } }).message.content]; };
  const page = 'You write. '.repeat(400), wish = 'The wish:\nblue', more = `${wish}\nYou wrote this, and it ran.`, piece = (text: string): object => ({ type: 'text', text });
  expect([await said(page, wish), await said(page, more), await said('You look.', more)]).toEqual([['1.', piece(wish)], ['1.', { ...piece(wish), cache_control: { type: 'ephemeral' } }, piece('\nYou wrote this, and it ran.')], ['.1', piece(more)]]);
});

it.each([['2.1.346', [0, 1, 0, 0]], ['2.1.107', [0, 0, 0]], ['none', [0, 0, 0]]] as const)('a question that comes back for too many marks goes once more without ours, and so do all after it; claude %s', async (version, marks) => {
  const folder = mkdtempSync(join(tmpdir(), 'ask-many-')), command = join(folder, 'claude'), heard = join(folder, 'heard');
  onTestFinished(() => { vi.unstubAllEnvs(); rmSync(folder, { recursive: true, force: true }); });
  writeFileSync(command, `#!/bin/sh\n[ "$1" = --version ] && { echo '${version}'; exit; }\nread -r line; printf '%s\\n' "$line" >> '${heard}'\ncase "$line" in *cache_control*) echo '{"type":"result","is_error":true,"result":"API Error: 400 A maximum of 4 blocks with cache_control may be provided. Found 5."}'; exit 1;; esac\necho '{"type":"result","result":"fine"}'\n`);
  chmodSync(command, 0o755);
  vi.stubEnv('PATH', `${folder}:${process.env.PATH ?? ''}`);
  const ask = askClaude({ asker: null, env: {}, desk: join(folder, 'desk'), effort: 'low', purse: new Purse(join(folder, 'none.jsonl'), { claude: 0, pictures: 0 }) }), page = 'You write. '.repeat(400);
  for (const words of ['The wish:\nblue', 'The wish:\nblue\nYou wrote this.', 'The wish:\nblue\nYou wrote that.']) expect((await ask({ for: 'desk', model: 'large', page, words, pictures: [] }, AbortSignal.timeout(20_000))).text).toBe('fine');
  expect(readFileSync(heard, 'utf8').trim().split('\n').map((line) => line.split('cache_control').length - 1)).toEqual(marks);
});

it('takes an answer when it is whole and does not wait for the command to end; Stop still ends the command, and its folder goes', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'ask-early-')), command = join(folder, 'claude'), halt = new AbortController(), isThere = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
  onTestFinished(() => { halt.abort(); vi.unstubAllEnvs(); rmSync(folder, { recursive: true, force: true }); });
  writeFileSync(command, `#!/bin/sh\ncat > /dev/null\nprintf '{"type":"result","res'\nsleep 0.1\nprintf 'ult":"%s"}\\n' "$$ $(pwd -P)"\nexec sleep 60\n`);
  chmodSync(command, 0o755);
  vi.stubEnv('PATH', `${folder}:${process.env.PATH ?? ''}`);
  const ask = askClaude({ asker: null, env: {}, desk: join(folder, 'desk'), effort: 'low', purse: new Purse(join(folder, 'none.jsonl'), { claude: 0, pictures: 0 }) });
  const { text } = await ask({ for: 'test', model: 'small', page: '', words: 'who?', pictures: [] } as unknown as Parameters<typeof ask>[0], halt.signal), [pid, own] = [Number(text.split(' ')[0]), text.slice(text.indexOf(' ') + 1)];
  expect([isThere(pid), existsSync(own)]).toEqual([true, true]);
  halt.abort();
  await vi.waitFor(() => { expect([isThere(pid), existsSync(own)]).toEqual([false, false]); }, { timeout: 4000 });
});

it('ignores non-JSON lines and non-result frames that mention type result', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'ask-noise-')), command = join(folder, 'claude');
  onTestFinished(() => { vi.unstubAllEnvs(); rmSync(folder, { recursive: true, force: true }); });
  writeFileSync(command, `#!/bin/sh\ncat > /dev/null\necho 'WARN: saw "type":"result" in text'\necho '{"type":"assistant","meta":{"type":"result"},"result":"wrong"}'\nsleep 0.05\necho '{"type":"result","result":"real answer"}'\n`);
  chmodSync(command, 0o755);
  vi.stubEnv('PATH', `${folder}:${process.env.PATH ?? ''}`);
  const ask = askClaude({ asker: null, env: {}, desk: join(folder, 'desk'), effort: 'low', purse: new Purse(join(folder, 'none.jsonl'), { claude: 0, pictures: 0 }) });
  expect((await ask({ for: 'test', model: 'small', page: '', words: 'who?', pictures: [] } as unknown as Parameters<typeof ask>[0], AbortSignal.timeout(5000))).text).toBe('real answer');
});

it('sends a photo as pixels alone: what the camera wrote into the file stays out of the question', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'ask-photo-')), command = join(folder, 'claude'), heard = join(folder, 'heard');
  onTestFinished(() => { vi.unstubAllEnvs(); rmSync(folder, { recursive: true, force: true }); });
  writeFileSync(command, `#!/bin/sh\ncat > '${heard}'\necho '{"type":"result","result":"fine"}'\n`);
  chmodSync(command, 0o755);
  vi.stubEnv('PATH', `${folder}:${process.env.PATH ?? ''}`);
  writeFileSync(join(folder, 'trip.jpg'), photo);
  expect(secretsIn(readFileSync(join(folder, 'trip.jpg'))).length).toBeGreaterThan(2);
  const picture = readPhotos({ folder, names: ['trip.jpg'], left: [] }).get('trip.jpg')!, ask = askClaude({ asker: null, env: {}, desk: join(folder, 'desk'), effort: 'low', purse: new Purse(join(folder, 'none.jsonl'), { claude: 0, pictures: 0 }) });
  await ask({ for: 'test', model: 'small', page: '', words: 'Given: trip.jpg', pictures: [picture] } as unknown as Parameters<typeof ask>[0], AbortSignal.timeout(2500));
  const { message: { content } } = JSON.parse(readFileSync(heard, 'utf8')) as { message: { content: { source?: { data: string }; text?: string }[] } };
  expect([content.map(({ source, text }) => (source ? 'picture' : text)), content.flatMap(({ source }) => (source ? secretsIn(Buffer.from(source.data, 'base64')) : []))]).toEqual([['picture', 'Given: trip.jpg'], []]);
});
