import { expect, it } from 'vitest';
import { ASK_PROJECT_STORAGE_CLEAR, askProjectStorageFailed, recordAskProjectStorage } from './askProjectStorageFlag';

it('clears the warning when the next write to the same project saves', () => {
  const failed = recordAskProjectStorage(ASK_PROJECT_STORAGE_CLEAR, 'a', false);
  expect(askProjectStorageFailed(failed, 'a')).toBe(true);
  expect(askProjectStorageFailed(recordAskProjectStorage(failed, 'a', true), 'a')).toBe(false);
});
it('never shows one project failure in another project', () => {
  const failed = recordAskProjectStorage(ASK_PROJECT_STORAGE_CLEAR, 'a', false);
  expect(askProjectStorageFailed(failed, 'b')).toBe(false);
  expect(askProjectStorageFailed(failed, null)).toBe(false);
});
it('keeps a project failure when another project saves', () => {
  const failed = recordAskProjectStorage(ASK_PROJECT_STORAGE_CLEAR, 'a', false);
  const other = recordAskProjectStorage(failed, 'b', true);
  expect(askProjectStorageFailed(other, 'a')).toBe(true);
  expect(askProjectStorageFailed(other, 'b')).toBe(false);
  const both = recordAskProjectStorage(other, 'b', false);
  expect(askProjectStorageFailed(recordAskProjectStorage(both, 'a', true), 'b')).toBe(true);
});
it('starts clear, records nothing without a project and returns the same flag when nothing changes', () => {
  expect(askProjectStorageFailed(ASK_PROJECT_STORAGE_CLEAR, 'a')).toBe(false);
  expect(recordAskProjectStorage(ASK_PROJECT_STORAGE_CLEAR, null, false)).toBe(ASK_PROJECT_STORAGE_CLEAR);
  expect(recordAskProjectStorage(ASK_PROJECT_STORAGE_CLEAR, 'a', true)).toBe(ASK_PROJECT_STORAGE_CLEAR);
  const failed = recordAskProjectStorage(ASK_PROJECT_STORAGE_CLEAR, 'a', false);
  expect(recordAskProjectStorage(failed, 'a', false)).toBe(failed);
});
