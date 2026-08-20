import { describe, expect, it } from 'vitest';

import {
  AUTOMATION_COMMAND_MANIFEST,
  AUTOMATION_MANIFEST_BROWSER_API_METHODS,
  AUTOMATION_MANIFEST_BROWSER_API_METHOD_NAMES,
  AUTOMATION_MANIFEST_EVENT_COMMANDS,
  AUTOMATION_MANIFEST_VISIBLE_FALLBACK_COMMANDS,
  automationBrowserApiMethodName,
  automationCommandDescriptor,
  type AutomationCommandDescriptorShape,
  type AutomationCommandName,
} from './commandManifest';
import { AUTOMATION_BROWSER_API_METHODS, AUTOMATION_EVENT_COMMANDS } from './bridge';
import { parseAutomationCommand, type AutomationPanelCommand } from './commands';
import { AUTOMATION_AGENT_CAPABILITIES } from './agentCapabilities';
import { AUTOMATION_LLM_TOOL_MANIFEST } from './llmToolManifest';

const entries: readonly AutomationCommandDescriptorShape[] = AUTOMATION_COMMAND_MANIFEST;

/**
 * Compile-time lock: the parser's command union and the manifest's command names
 * must be the same set. Either one growing without the other stops compiling.
 */
type Covers<Superset, Subset extends Superset> = [Superset, Subset];
type CommandSetsMatch = [
  Covers<AutomationCommandName, AutomationPanelCommand['command']>,
  Covers<AutomationPanelCommand['command'], AutomationCommandName>,
];

describe('automation command manifest', () => {
  it('is the sole source for both published transport lists', () => {
    // bridge.ts re-exports the derived arrays under their contract names, so
    // these must be the very same values, not parallel copies.
    expect(AUTOMATION_BROWSER_API_METHODS).toBe(AUTOMATION_MANIFEST_BROWSER_API_METHODS);
    expect(AUTOMATION_EVENT_COMMANDS).toBe(AUTOMATION_MANIFEST_EVENT_COMMANDS);

    // The published manifest JSON must serve the derived lists too.
    expect(AUTOMATION_LLM_TOOL_MANIFEST.browserApi.methods).toBe(AUTOMATION_BROWSER_API_METHODS);
    expect(AUTOMATION_LLM_TOOL_MANIFEST.browserApi.domEvents.commands).toBe(AUTOMATION_EVENT_COMMANDS);
  });

  it('declares a unique, non-empty name for every command and method', () => {
    const commands = entries.map((entry) => entry.command).filter((command): command is string => command !== null);
    const methods = entries.map((entry) => entry.browserMethod).filter((method): method is string => method !== null);

    expect(new Set(commands).size).toBe(commands.length);
    expect(new Set(methods).size).toBe(methods.length);
    expect(commands.every((command) => command.length > 0)).toBe(true);
    expect(methods.every((method) => method.endsWith(')'))).toBe(true);
  });

  it('keeps every declared transport reachable', () => {
    for (const entry of entries) {
      // A window API declaration needs a method; a DOM event declaration needs a name.
      if (entry.transports.includes('window-api')) expect(entry.browserMethod).not.toBeNull();
      if (entry.transports.includes('dom-event')) expect(entry.command).not.toBeNull();

      // The visible Agent Command inbox parses the same command names the DOM
      // event gateway does, so it can never be the only declared transport.
      if (entry.transports.includes('visible-fallback')) expect(entry.transports).toContain('dom-event');

      // A command with no transport must not claim a dispatch route that runs it.
      if (entry.transports.length === 0) expect(entry.dispatch).toBe('removed-provider');

      // A window-api-only entry has no command name for a gateway to route.
      if (entry.dispatch === 'window-api-only') {
        expect(entry.command).toBeNull();
        expect(entry.transports).toEqual(['window-api']);
        expect(entry.payload).toBe('not-parseable');
      }
    }
  });

  it('binds every parseable command to a payload parser', () => {
    for (const entry of entries) {
      if (entry.command === null) {
        expect(entry.payload).toBe('not-parseable');
        continue;
      }

      expect(entry.payload).not.toBe('not-parseable');

      // The descriptor must be reachable by name, or the parser cannot fail closed.
      expect(automationCommandDescriptor(entry.command)).toBe(entry);
    }
  });

  it('rejects any command name the manifest does not declare', () => {
    expect(automationCommandDescriptor('delete-everything')).toBeUndefined();
    expect(parseAutomationCommand({ command: 'delete-everything' })).toEqual({
      command: null,
      errors: ['Unsupported agent command: delete-everything'],
    });

    // Window-API-only methods must not become commands by guessing their name.
    expect(automationCommandDescriptor('list-recent-files')).toBeUndefined();
    expect(automationCommandDescriptor('open-project-document')).toBeUndefined();
    expect(parseAutomationCommand({ command: 'open-project-document', payload: { projectId: 'p1' } }).command).toBeNull();
  });

  it('parses every declared DOM event command name to that same command', () => {
    for (const command of AUTOMATION_EVENT_COMMANDS) {
      const parsed = parseAutomationCommand({ command, payload: undefined });

      // Payload-bearing commands legitimately fail with an empty payload; what
      // must never happen is a declared command being reported as unsupported.
      expect(parsed.errors).not.toContain('Unsupported agent command: ' + command);

      if (parsed.command) {
        expect(parsed.command.command).toBe(command);
      }
    }
  });

  it('gives the visible fallback the same command set as the DOM event gateway', () => {
    expect(AUTOMATION_MANIFEST_VISIBLE_FALLBACK_COMMANDS).toEqual(AUTOMATION_EVENT_COMMANDS);
  });

  it('derives the capability registry command set from the manifest, in order', () => {
    expect(AUTOMATION_AGENT_CAPABILITIES.map((capability) => capability.command)).toEqual([...AUTOMATION_EVENT_COMMANDS]);

    // Each capability must name the manifest's method for its command.
    const methodByCommand = new Map(
      entries
        .filter((entry) => entry.command !== null && entry.browserMethod !== null)
        .map((entry) => [entry.command as string, entry.browserMethod as string]),
    );

    for (const capability of AUTOMATION_AGENT_CAPABILITIES) {
      expect(capability.browserMethod).toBe(methodByCommand.get(capability.command));
    }
  });

  it('maps method signatures to their window API property names', () => {
    expect(automationBrowserApiMethodName('listRecipes()')).toBe('listRecipes');
    expect(automationBrowserApiMethodName('runRecipeById(id, variables?)')).toBe('runRecipeById');
    expect(automationBrowserApiMethodName('version')).toBe('version');
    expect(AUTOMATION_MANIFEST_BROWSER_API_METHOD_NAMES).toHaveLength(AUTOMATION_BROWSER_API_METHODS.length);
    expect(AUTOMATION_MANIFEST_BROWSER_API_METHOD_NAMES).toContain('getProjectAnalytics');
  });

  it('keeps the command-set compile-time lock referenced', () => {
    const locked: CommandSetsMatch | null = null;

    expect(locked).toBeNull();
  });
});
