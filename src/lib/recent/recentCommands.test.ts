// @vitest-environment jsdom
import { expect, it } from 'vitest';

import { MAX_RECENT_COMMANDS, RECENT_COMMANDS_STORAGE_KEY, loadRecentCommands, rememberRecentCommand } from './recentCommands';

it('puts the latest command first, once, and caps the list', () => {
  const overflow = Array.from({ length: MAX_RECENT_COMMANDS + 4 }, (_, index) => 'command-' + index.toString());
  localStorage.setItem(RECENT_COMMANDS_STORAGE_KEY, JSON.stringify(['  command-2  ', '', ...overflow]));
  const result = rememberRecentCommand('command-7');
  expect(result).toHaveLength(MAX_RECENT_COMMANDS);
  expect(result[0]).toBe('command-7');
  expect(new Set(result).size).toBe(result.length);
  expect(result).not.toContain('');
  expect(loadRecentCommands()).toEqual(result);
});
