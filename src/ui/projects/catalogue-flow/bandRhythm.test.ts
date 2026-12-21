import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect, it } from 'vitest';

const source = (name: string) => readFileSync(resolve(process.cwd(), 'src/ui/projects/catalogue-flow', name), 'utf8');

it('stacks the three grey panels above the grid at one 8 px distance', () => {
  expect(source('CatalogueBand.tsx')).toContain("'focus-ring mt-2 flex w-full min-w-0 flex-col");
  expect(source('CatalogueBand.tsx')).toContain("'focus-ring mt-2 flex min-h-9 w-full");
  expect(source('CatalogueLookProposal.tsx')).toContain('className={`mt-2 ${suspended');
  expect(source('NeedYouRow.tsx')).toContain('className="mt-2 rounded-panel bg-panel px-3 py-2" data-need-you-row');
});
