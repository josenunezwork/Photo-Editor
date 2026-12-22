import { expect, it } from 'vitest';

import { withoutRepeatedDepthNote } from './depthNoteOnce';
import { imageImportNoteCopy } from './imageOpenCopy';

it('says each reduced depth once and keeps every other note', () => {
  const deep = imageImportNoteCopy.reducedTo8Bit(16, false);
  const hdr = imageImportNoteCopy.reducedTo8Bit(32, true);
  const page = imageImportNoteCopy.firstPageOnly('scan', 2);
  expect(withoutRepeatedDepthNote(null)).toBeNull();
  expect(withoutRepeatedDepthNote(deep)).toBe(deep);
  expect(withoutRepeatedDepthNote(deep)).toBeNull();
  expect(withoutRepeatedDepthNote(`${page} ${deep}`)).toBe(page);
  expect(withoutRepeatedDepthNote(page)).toBe(page);
  expect(withoutRepeatedDepthNote(hdr)).toBe(hdr);
  expect(withoutRepeatedDepthNote(hdr)).toBeNull();
  const kept = imageImportNoteCopy.keptAt16Bit;
  expect(withoutRepeatedDepthNote(`${page} ${kept}`)).toBe(`${page} ${kept}`);
  expect(withoutRepeatedDepthNote(`${page} ${kept}`)).toBe(page);
});
