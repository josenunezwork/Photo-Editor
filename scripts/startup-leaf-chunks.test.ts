import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { manualChunkForPinnedSource } from '../vite.config';

it.each([
  'src/lib/automation/core/modelOperationRanges.ts',
  'src/lib/automation/core/upscaleLimits.ts',
  'src/ui/projects/projectRunStatusCopy.ts',
])('keeps shared startup values outside optional manual chunks: %s', source => {
  expect(existsSync(resolve(source))).toBe(true);
  expect(manualChunkForPinnedSource(resolve(source))).toBeUndefined();
});
