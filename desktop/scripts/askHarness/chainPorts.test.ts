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
  expect([first.slice(1), second.slice(1), first[0] === second[0], existsSync(first[0]!)]).toEqual([['0', '1111'], ['0', '1111'], false, false]);
});

it('a later question of the desk ends a piece where the first one ended, letter by letter, and keeps it for five minutes', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'ask-again-')), command = join(folder, 'claude'), heard = join(folder, 'heard');
  onTestFinished(() => { vi.unstubAllEnvs(); rmSync(folder, { recursive: true, force: true }); });
  writeFileSync(command, `#!/bin/sh\ncat > '${heard}'\nprintf '{"type":"result","result":"%s"}\\n' "$FORCE_PROMPT_CACHING_5M.$DISABLE_PROMPT_CACHING"\n`);
  chmodSync(command, 0o755);
  vi.stubEnv('PATH', `${folder}:${process.env.PATH ?? ''}`);
  const ask = askClaude({ asker: null, env: {}, desk: join(folder, 'desk'), effort: 'low', purse: new Purse(join(folder, 'none.jsonl'), { claude: 0, pictures: 0 }) });
  const said = async (page: string, words: string): Promise<readonly unknown[]> => { const { text } = await ask({ for: 'desk', model: 'large', page, words, pictures: [] }, AbortSignal.timeout(2500)); return [text, ...(JSON.parse(readFileSync(heard, 'utf8')) as { message: { content: unknown[] } }).message.content]; };
  const page = 'You write. '.repeat(400), wish = 'The wish:\nblue', more = `${wish}\nYou wrote this, and it ran.`, piece = (text: string): object => ({ type: 'text', text });
  expect([await said(page, wish), await said(page, more), await said('You look.', more)]).toEqual([['1.', piece(wish)], ['1.', { ...piece(wish), cache_control: { type: 'ephemeral' } }, piece('\nYou wrote this, and it ran.')], ['.1', piece(more)]]);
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
