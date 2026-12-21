import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect, it } from 'vitest';

const SOURCE = readFileSync(resolve(process.cwd(), 'src/ui/automation/agentRun/generalImage/GeneralImageTaskPanel.tsx'), 'utf8');

it('starts an image-engine turn at the same 4 px inset as the rest of the Ask thread, and leaves the standalone panel alone', () => {
  expect(SOURCE).toContain("inThread ? 'flex shrink-0 items-center justify-end gap-2 px-1 pt-1' : 'flex min-h-11 shrink-0 items-center justify-between gap-2 border-b border-border px-3'");
  expect(SOURCE).toContain("inThread ? 'min-w-0 px-1 py-2' : 'min-h-0 flex-1 overflow-y-auto p-3'");
});
