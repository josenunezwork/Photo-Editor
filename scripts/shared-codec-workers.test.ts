import { readFileSync } from 'node:fs';

import { expect, it } from 'vitest';

import { sharedCodecWorkersInWorkerPass } from './shared-codec-workers';

it('takes the in-worker files for the recovery client and the folder dates in worker builds, and for nothing else', () => {
  const resolve = sharedCodecWorkersInWorkerPass('/app').resolveId as unknown as (source: string) => string | null;
  expect(resolve('@/lib/platform/recoveryResourceClient')).toBe('/app/src/lib/platform/recoveryResourceInWorker.ts');
  expect(resolve('./recoveryResourceClient')).toBe('/app/src/lib/platform/recoveryResourceInWorker.ts');
  expect(resolve('./linkedFolderDates')).toBe('/app/src/lib/library/linkedFolderDatesInWorker.ts');
  expect(resolve('./recoveryResourceCodec')).toBeNull();
});

it('leaves the PDF writer out of the encoders in worker builds', () => {
  const transform = sharedCodecWorkersInWorkerPass('/app').transform as unknown as (source: string, id: string) => { code: string };
  const { code } = transform(readFileSync('src/lib/export/exportEncoders.ts', 'utf8'), '/app/src/lib/export/exportEncoders.ts');
  expect(code).not.toContain("import('./pdf')");
  expect(code.split('is left out of workers.')).toHaveLength(3);
});
