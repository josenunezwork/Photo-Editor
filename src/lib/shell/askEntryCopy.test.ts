import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { ASK_ENTRY_COPY, commandSearchClearCopy, commandSearchDescription, commandSearchLauncherCopy, commandSearchPlaceholder } from './askEntryCopy';

/*
 * R59: an Agent-disabled build (`GIMPSHOP_AGENT_RUNS=0`) has no Ask entry —
 * `ProjectHub.tsx:486`, `MenuBar.tsx:2025` (`openAgentRunWorkspace`) and
 * `AutomationPanel.tsx:122` all gate theirs on `__AGENT_RUNS__` — so the command
 * palette's accessible description must not tell the reader to describe a change
 * in Ask. Those three numbers drift every time the files move; `grep -rn
 * '__AGENT_RUNS__' src/ui` is the durable way to find them.
 *
 * `__AGENT_RUNS__` is a Vite `define` (`vite.config.ts:917`), replaced textually
 * at transform time and pinned to `true` for Vitest (`vitest.config.ts:13`), so
 * it cannot be flipped at runtime. Both build flags are exercised through the
 * copy selector, and the source assertion below pins the one call site that
 * feeds the flag into it.
 */
describe('command palette description across build flags', () => {
  it('offers Ask only in a build that ships the Ask entry', () => {
    expect(commandSearchDescription(true)).toBe(
      'Search every command, tool, preset and filter. Describe a change in Ask.',
    );
    expect(commandSearchDescription(false)).toBe('Search every command, tool, preset and filter.');
  });

  it('keeps the shared sentence identical in both builds and adds only the Ask sentence', () => {
    expect(commandSearchDescription(false)).toBe(ASK_ENTRY_COPY.searchDescription);
    expect(commandSearchDescription(true)).toBe(
      commandSearchDescription(false) + ASK_ENTRY_COPY.searchDescriptionAskSuffix,
    );
    expect(commandSearchDescription(false)).not.toContain('Ask');
  });

  it('feeds the palette description from the build flag rather than a fixed sentence', () => {
    const palette = readFileSync(resolve(import.meta.dirname, '../../ui/layout/CommandPalette.tsx'), 'utf8');
    expect(palette).toContain('{commandSearchDescription(__AGENT_RUNS__)}');
    expect(palette).not.toContain('{ASK_ENTRY_COPY.searchDescription}');
  });
});

describe('command search spoken labels', () => {
  it('says "Clear search", never "command search"', () => {
    expect(commandSearchClearCopy('blur').ariaLabel).toBe('Clear search “blur”');
    expect(commandSearchClearCopy('').ariaLabel).toBe('Clear search');
  });
});

describe('command search entry words', () => {
  it('names Ask in the placeholder only where Ask ships', () => {
    expect(commandSearchPlaceholder(true)).toBe('Search commands or describe a change…');
    expect(commandSearchPlaceholder(false)).toBe('Search commands…');
    expect(commandSearchPlaceholder(false)).not.toContain('Ask');
  });

  it('feeds the placeholder from the build flag', () => {
    const palette = readFileSync(resolve(import.meta.dirname, '../../ui/layout/CommandPalette.tsx'), 'utf8');
    expect(palette).toContain('placeholder={commandSearchPlaceholder(__AGENT_RUNS__)}');
  });

  it('words the launcher tooltip as the name and the key', () => {
    expect(commandSearchLauncherCopy('1,234 commands', '⌘K').tooltip).toBe('Search Commands (⌘K)');
  });
});
