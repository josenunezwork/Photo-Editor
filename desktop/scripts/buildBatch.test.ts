// Pins what the batch bundle carries: exactly the programs the app may start, and sources that find their own files.

import { describe, expect, it } from 'vitest';

import { BATCH_PROGRAMS } from '../src/batch/protocol';
import { BATCH_ENTRIES, atItsPlace, openedByAddress } from './buildBatch.mjs';

describe('the batch bundle', () => {
  it('holds exactly the programs the app may start', () => { expect(BATCH_ENTRIES).toEqual([...BATCH_PROGRAMS]); });

  it('finds the files a source opens where the source lies', () => {
    const source = "readFile(new URL('./a.wasm', import.meta.url)); join(import.meta.dirname, 'b.py')";
    expect(openedByAddress(source)).toEqual(['./a.wasm']);
    expect(atItsPlace(source, 'scripts/x/c.ts')).toBe(`readFile(new URL('./a.wasm', __batchUrl("scripts/x/c.ts"))); join(__batchDir("scripts/x/c.ts"), 'b.py')`);
  });
});
