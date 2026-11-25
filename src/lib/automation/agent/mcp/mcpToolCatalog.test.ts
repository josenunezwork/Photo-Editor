import { isProjectManagementCommand, PROJECT_MANAGEMENT_SCHEMAS } from '@/lib/automation/recipe/projectManagement';
import { describe, expect, it, vi } from 'vitest';

import {
  AUTOMATION_COMMAND_MANIFEST,
  type AutomationCommandDescriptorShape,
} from '@/lib/automation/recipe/commandManifest';
import {
  MCP_PROTOCOL_VERSION,
  MCP_REQUEST_CANCEL_TOOL_NAME,
  MCP_REQUEST_STATUS_TOOL_NAME,
  MCP_TOOL_NAME_MAX_CHARS,
  MCP_TOOL_NAME_PATTERN,
  MCP_TRANSPORT_TOOL_NAMES,
  isMcpToolNameV1,
  mcpInstructionsTextV1,
  mcpOmittedCommandRowsV1,
  mcpPayloadSchemaBindingsV1,
  mcpPayloadSchemaV1,
  mcpToolByName,
  mcpToolCatalogPayloadV1,
  mcpToolCatalogV1,
} from './mcpToolCatalog';

const manifest: readonly AutomationCommandDescriptorShape[] = AUTOMATION_COMMAND_MANIFEST;
const visibleFallbackRows = manifest.filter((row) => row.transports.includes('visible-fallback'));

describe('mcpToolCatalogV1', () => {
  it('emits one tool per visible-fallback row plus exactly two transport tools', () => {
    const tools = mcpToolCatalogV1();
    const commandTools = tools.filter((tool) => tool.command !== null);

    expect(visibleFallbackRows).toHaveLength(59);
    expect(commandTools).toHaveLength(visibleFallbackRows.length);
    expect(tools).toHaveLength(61);
    expect(tools.filter((tool) => tool.command === null).map((tool) => tool.name))
      .toEqual([...MCP_TRANSPORT_TOOL_NAMES]);
  });

  it('names command tools verbatim from the manifest and nothing else', () => {
    const emitted = mcpToolCatalogV1().filter((tool) => tool.command !== null).map((tool) => tool.name);

    expect(emitted).toEqual(visibleFallbackRows.map((row) => row.command));
  });

  it('omits every row without the visible-fallback transport', () => {
    const emitted = new Set(mcpToolCatalogV1().map((tool) => tool.command).filter((value): value is string => value !== null));

    for (const row of manifest) {
      if (row.transports.includes('visible-fallback')) continue;
      if (row.command === null) continue;
      expect(emitted.has(row.command)).toBe(false);
    }
  });

  it('enumerates the six omitted rows exactly', () => {
    expect(mcpOmittedCommandRowsV1()).toEqual([
      { label: 'runOpenAiMockSmoke()', reason: 'window-api-only' },
      { label: 'runOpenAiMockSourceImageSmoke()', reason: 'window-api-only' },
      { label: 'listRecentFiles()', reason: 'window-api-only' },
      { label: 'openProjectDocument(projectId, documentId)', reason: 'window-api-only' },
      { label: 'get-openai-edit-status', reason: 'removed-provider' },
      { label: 'run-openai-edit', reason: 'removed-provider' },
    ]);
  });

  it('covers the closed payload-binding union with a schema each', () => {
    const bindings = mcpPayloadSchemaBindingsV1();

    // 28 members of AutomationCommandPayloadBinding. A new binding fails to
    // compile in mcpToolCatalog.ts before it can reach this assertion.
    expect(bindings).toHaveLength(28);
    for (const row of manifest) {
      expect(bindings).toContain(row.payload);
    }
    for (const tool of mcpToolCatalogV1()) {
      expect(tool.inputSchema.type).toBe('object');
    }
    expect(mcpPayloadSchemaV1('not-a-binding')).toBeUndefined();
  });

  it('binds each command tool to its own manifest payload schema', () => {
    for (const row of visibleFallbackRows) {
      const tool = mcpToolByName(row.command ?? '');
      expect(tool?.inputSchema).toBe(row.command && isProjectManagementCommand(row.command) ? PROJECT_MANAGEMENT_SCHEMAS[row.command] : mcpPayloadSchemaV1(row.payload));
    }
  });

  it('derives annotations conservatively: reads are read-only, everything else is destructive', () => {
    const readOnly = mcpToolCatalogV1().filter((tool) => tool.annotations.readOnlyHint).map((tool) => tool.name);

    expect(readOnly).toEqual([
      'list-recipes',
      'get-manifest',
      'get-prompt',
      'get-status',
      'list-editor-commands',
      'preview-editor-command',
      'run-local-method',
      'compile-layer-program',
      'run-layer-program',
      'get-creative-brief-example',
      'plan-creative-brief',
      'list-task-packs',
      'get-task-pack-command',
      'validate-recipe',
      'list-projects',
      'get-project-analytics',
      'get-project-photo-measurements',
      'list-project-documents',
      'query-project-documents',
      'list-versions',
      'get-project-brief',
      'get-project-batch-status',
      'list-project-looks',
      'get-project-look-results',
      'list-project-photo-measurements',
      MCP_REQUEST_STATUS_TOOL_NAME,
    ]);

    for (const tool of mcpToolCatalogV1()) {
      expect(tool.annotations.openWorldHint).toBe(false);
      if (tool.annotations.readOnlyHint) {
        expect(tool.annotations.destructiveHint).toBe(false);
      } else if (tool.name !== MCP_REQUEST_CANCEL_TOOL_NAME) {
        // Cancel only removes not-yet-run work, so it is the one write that is
        // not destructive. Every command write is.
        expect(tool.annotations.destructiveHint).toBe(true);
      }
    }
  });

  it('keeps every tool name inside the MCP name charset and length', () => {
    for (const tool of mcpToolCatalogV1()) {
      expect(tool.name.length).toBeLessThanOrEqual(MCP_TOOL_NAME_MAX_CHARS);
      expect(MCP_TOOL_NAME_PATTERN.test(tool.name)).toBe(true);
    }
  });

  it('checks the type before the pattern so nothing is coerced into a valid name', () => {
    expect(isMcpToolNameV1('get-status')).toBe(true);
    expect(isMcpToolNameV1('run_Editor_Command')).toBe(false);
    expect(isMcpToolNameV1('-leading-dash')).toBe(false);
    expect(isMcpToolNameV1('')).toBe(false);
    expect(isMcpToolNameV1('a'.repeat(MCP_TOOL_NAME_MAX_CHARS + 1))).toBe(false);
    // A regex coerces; these must not be read as their string forms.
    expect(isMcpToolNameV1(['get-status'])).toBe(false);
    expect(isMcpToolNameV1(null)).toBe(false);
    expect(isMcpToolNameV1(undefined)).toBe(false);
    expect(isMcpToolNameV1({ toString: () => 'get-status' })).toBe(false);
  });

  it('refuses to emit a catalog when a manifest row carries an illegal tool name', async () => {
    vi.resetModules();
    vi.doMock('../../recipe/commandManifest', async (importOriginal) => {
      const actual = await importOriginal<typeof import('@/lib/automation/recipe/commandManifest')>();
      const rows: readonly AutomationCommandDescriptorShape[] = actual.AUTOMATION_COMMAND_MANIFEST;

      return {
        ...actual,
        AUTOMATION_COMMAND_MANIFEST: rows.map((row) => (row.command === 'get-status'
          ? { ...row, command: 'run_Editor_Command' }
          : row)),
      };
    });

    try {
      const reloaded = await import('./mcpToolCatalog');

      // Fail closed and loud: a name a strict client rejects would cost the
      // whole tool list, so generation stops instead of shipping it.
      expect(() => reloaded.mcpToolCatalogV1()).toThrow(/not a valid MCP tool name/);
    } finally {
      vi.doUnmock('../../recipe/commandManifest');
      vi.resetModules();
    }
  });

  it('is deterministic and frozen', () => {
    const first = mcpToolCatalogV1();
    const second = mcpToolCatalogV1();

    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    expect(Object.isFrozen(first)).toBe(true);
    for (const tool of first) {
      expect(Object.isFrozen(tool)).toBe(true);
      expect(Object.isFrozen(tool.annotations)).toBe(true);
      expect(Object.isFrozen(tool.inputSchema)).toBe(true);
      expect(Object.isFrozen(tool.inputSchema.properties)).toBe(true);
    }
  });

  it('discloses the human-in-the-tab model and the omitted rows in its instructions', () => {
    const instructions = mcpInstructionsTextV1();

    expect(instructions).toContain('does not run it');
    expect(instructions).toContain('Agent Command inbox');
    expect(instructions).toContain('no auto-run');
    expect(instructions).toContain('expires unseen');
    expect(instructions).toContain('runOpenAiMockSmoke()');
    expect(instructions).toContain('run-openai-edit');
    expect(instructions).toContain('Omission is transport truth, not policy.');
  });

  it('never advertises a document handle, path, or provider endpoint', () => {
    const serialized = JSON.stringify(mcpToolCatalogPayloadV1('2026-08-05T00:00:00.000Z'));

    expect(serialized).not.toMatch(/api\.openai\.com|generativelanguage\.googleapis\.com/);
    expect(serialized).not.toMatch(/__gimpshop/);
    expect(serialized).not.toMatch(/apiKey|credential/i);
  });
});

describe('mcpToolCatalogPayloadV1', () => {
  it('injects generatedAt so the writer artifact is byte-identical on re-render', () => {
    const stamp = '2026-08-05T12:00:00.000Z';
    const first = JSON.stringify(mcpToolCatalogPayloadV1(stamp), null, 2) + '\n';
    const second = JSON.stringify(mcpToolCatalogPayloadV1(stamp), null, 2) + '\n';

    expect(first).toBe(second);
    expect(JSON.parse(first).generatedAt).toBe(stamp);
  });

  it('defaults generatedAt to an ISO timestamp when none is injected', () => {
    expect(mcpToolCatalogPayloadV1().generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('reports the protocol revision the subset implements', () => {
    expect(mcpToolCatalogPayloadV1('x').protocolVersion).toBe(MCP_PROTOCOL_VERSION);
    expect(MCP_PROTOCOL_VERSION).toBe('2025-03-26');
  });
});

describe('mcpToolByName', () => {
  it('fails closed on an unknown or non-string name', () => {
    expect(mcpToolByName('not-a-tool')).toBeUndefined();
    expect(mcpToolByName(42 as unknown as string)).toBeUndefined();
    expect(mcpToolByName('run-openai-edit')).toBeUndefined();
    expect(mcpToolByName('listRecentFiles')).toBeUndefined();
  });

  it('resolves a command tool to its manifest command name', () => {
    expect(mcpToolByName('get-status')?.command).toBe('get-status');
    expect(mcpToolByName(MCP_REQUEST_STATUS_TOOL_NAME)?.command).toBeNull();
  });
});
