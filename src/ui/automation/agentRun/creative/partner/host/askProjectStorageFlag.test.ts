import { expect, it } from 'vitest';
import { ASK_PROJECT_STORAGE_CLEAR, askProjectStorageFailed, recordAskProjectStorage } from './askProjectStorageFlag';

it('clears the warning when the next write to the same project saves', () => {
  const failed = recordAskProjectStorage('a', false);
  expect(askProjectStorageFailed(failed, 'a')).toBe(true);
  expect(askProjectStorageFailed(recordAskProjectStorage('a', true), 'a')).toBe(false);
});
it('never shows one project failure in another project', () => {
  const failed = recordAskProjectStorage('a', false);
  expect(askProjectStorageFailed(failed, 'b')).toBe(false);
  expect(askProjectStorageFailed(failed, null)).toBe(false);
});
it('keeps a failure for its project until that project or another one writes', () => {
  const failed = recordAskProjectStorage('a', false);
  expect(askProjectStorageFailed(failed, 'a')).toBe(true);
  const other = recordAskProjectStorage('b', true);
  expect(askProjectStorageFailed(other, 'a')).toBe(false);
  expect(askProjectStorageFailed(other, 'b')).toBe(false);
});
it('starts clear and records nothing without a project', () => {
  expect(askProjectStorageFailed(ASK_PROJECT_STORAGE_CLEAR, 'a')).toBe(false);
  expect(askProjectStorageFailed(recordAskProjectStorage(null, false), null)).toBe(false);
});
