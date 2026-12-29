import { mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';

import { afterEach, expect, it, vi } from 'vitest';

import type { SectionContext } from './ipcRouter';
import { createSection as createAi } from './sections/ai';
import { createSection as createImage } from './sections/image';

let root = '';
afterEach(() => { vi.unstubAllEnvs(); rmSync(root, { recursive: true, force: true }); });

it.each([['gimpshop-heic-', createImage], ['gimpshop-ai-', createAi]] as const)('removes photos a crash left in %s folders at the next start, and only those', async (prefix, create) => {
  root = mkdtempSync(nodePath.join(tmpdir(), 'stale-test-'));
  vi.stubEnv('TMPDIR', root);
  const old = new Date(Date.now() - 3 * 3_600_000);
  for (const name of [`${prefix}left`, 'someone-else', `${prefix}in-use`]) mkdirSync(nodePath.join(root, name));
  for (const name of [`${prefix}left`, 'someone-else']) utimesSync(nodePath.join(root, name), old, old);
  await create({} as SectionContext).start?.();
  expect(readdirSync(root).sort()).toEqual([`${prefix}in-use`, 'someone-else'].sort());
});
