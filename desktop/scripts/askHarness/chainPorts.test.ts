import { chmodSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it, onTestFinished, vi } from 'vitest';

import { askClaude } from './chainPorts';
import { Purse } from './purse';

it('starts the signed-in command in a folder that is none of the person’s, for it may tell its model where it stands', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'ask-where-')), command = join(folder, 'claude');
  onTestFinished(() => { vi.unstubAllEnvs(); rmSync(folder, { recursive: true, force: true }); });
  writeFileSync(command, '#!/bin/sh\ncat > /dev/null\nprintf \'{"type":"result","result":"%s"}\\n\' "$(pwd -P)"\n');
  chmodSync(command, 0o755);
  vi.stubEnv('PATH', `${folder}:${process.env.PATH ?? ''}`);
  const ask = askClaude({ asker: null, env: {}, desk: join(folder, 'desk'), effort: 'low', purse: new Purse(join(folder, 'none.jsonl'), { claude: 0, pictures: 0 }) });
  const { text } = await ask({ for: 'test', model: 'small', page: '', words: 'where?', pictures: [] } as unknown as Parameters<typeof ask>[0], AbortSignal.timeout(2500));
  expect(text).toBe(realpathSync(tmpdir()));
});
