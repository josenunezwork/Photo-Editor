import { describe, it } from 'vitest';
import { LIMIT_MS, rowsOf, walkRow } from './sentPhotoTable.testFixture';

describe('a marked area: the share of the photo that leaves decides whether the page asks', () => {
  it.each(rowsOf('sentPhotoTable.geminiTaggedMask.test.ts'))('$name, $cap, canvas $canvas', walkRow, LIMIT_MS);
});
