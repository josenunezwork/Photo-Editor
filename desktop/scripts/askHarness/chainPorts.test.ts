import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it, onTestFinished, vi } from 'vitest';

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
