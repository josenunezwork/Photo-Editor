import { expect, it } from 'vitest';

import { sharedCodecWorkersInWorkerPass } from './shared-codec-workers';

it('takes the in-worker files for the recovery client and the folder dates in worker builds, and for nothing else', () => {
  const resolve = sharedCodecWorkersInWorkerPass('/app').resolveId as unknown as (source: string) => string | null;
  expect(resolve('@/lib/platform/recoveryResourceClient')).toBe('/app/src/lib/platform/recoveryResourceInWorker.ts');
  expect(resolve('./recoveryResourceClient')).toBe('/app/src/lib/platform/recoveryResourceInWorker.ts');
  expect(resolve('./linkedFolderDates')).toBe('/app/src/lib/library/linkedFolderDatesInWorker.ts');
  expect(resolve('./recoveryResourceCodec')).toBeNull();
});
