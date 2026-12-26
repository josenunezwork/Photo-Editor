import { describe, expect, it } from 'vitest';
import { PROJECT_MANAGEMENT_SCHEMAS, parseProjectManagementRequest, type ProjectManagementCommand } from './projectManagement';
import { parseAutomationCommand } from './commands';
import { automationCommandDescriptor } from './commandManifest';
import { AUTOMATION_AGENT_CAPABILITIES } from './agentCapabilities';
import { automationToolCallToAgentCommand } from './toolCalls';
import { mcpToolCatalogV1 } from '@/lib/automation/agent/mcp/mcpToolCatalog';

export const projectManagementExamples: Record<ProjectManagementCommand, unknown> = {
  'list-project-looks': { projectId: 'p' },
  'get-project-look-results': { projectId: 'p', methodId: 'm', version: 1, jobId: 'j' },
  'list-project-photo-measurements': { projectId: 'p' },
  'run-project-look': { projectId: 'p', methodId: 'm', documentIds: ['d'] },
  'get-project-batch-status': { projectId: 'p', jobId: 'job' },
  'list-project-documents': { projectId: 'p', thumbnails: true, limit: 20 },
  'query-project-documents': { projectId: 'p', query: { rating: 4, flag: 'pick' } },
  'add-photos-to-project': { projectId: 'p', photos: [{ name: 'photo.jpg', dataUrl: 'data:image/jpeg;base64,/9j/' }] },
  'set-document-rating': { projectId: 'p', documentIds: ['d'], rating: 5 },
  'set-document-flag': { projectId: 'p', documentIds: ['d'], flag: 'pick' },
  'rename-documents': { projectId: 'p', documentIds: ['d'], pattern: 'Pick {n}' },
  'undo-rename-documents': { projectId: 'p', undoToken: 'undo-1' },
  'save-document-version': { projectId: 'p', documentId: 'd' },
  'list-versions': { projectId: 'p', documentId: 'd' },
  'restore-version': { projectId: 'p', documentId: 'd', versionId: 'v' },
  'export-documents': { projectId: 'p', documentIds: ['d'], preset: { format: 'jpeg', longEdge: 2000 } },
  'archive-project': { projectId: 'p' }, 'unarchive-project': { projectId: 'p' },
  'delete-project': { projectId: 'p' }, 'restore-project': { projectId: 'p' },
  'get-project-brief': { projectId: 'p' },
  'set-project-brief': { projectId: 'p', brief: { objective: 'A consistent shoot', keep: [], avoid: [], successChecks: [] } },
  'rename-project': { projectId: 'p', name: 'Shoot' },
  'run-project-selection': { projectId: 'p', documentIds: ['d'], recipe: '{}' },
};

describe('closed project management capabilities', () => {
  it.each(Object.keys(PROJECT_MANAGEMENT_SCHEMAS) as ProjectManagementCommand[])('%s has browser, inbox, tool and CLI discovery, and refuses malformed inputs', command => {
    const example = projectManagementExamples[command];
    expect(parseAutomationCommand({ command, payload: example }).errors).toEqual([]);
    expect(parseAutomationCommand({ command, payload: {} }).command).toBeNull();
    expect(() => parseProjectManagementRequest(command, { ...(example as object), projectId: ' ' })).toThrow(/length/);
    expect(() => parseProjectManagementRequest(command, { ...(example as object), permanent: true })).toThrow(/not allowed/);
    const capability = AUTOMATION_AGENT_CAPABILITIES.find(item => item.command === command);
    const descriptor = automationCommandDescriptor(command);
    const readOnly = !!descriptor && 'sideEffect' in descriptor && descriptor.sideEffect === 'none';
    expect(capability).toMatchObject({ sideEffect: readOnly ? 'none' : 'project-library', cliRoute: expect.stringContaining('automation:project'), inputSchema: PROJECT_MANAGEMENT_SCHEMAS[command] });
    const tool = automationToolCallToAgentCommand({ name: 'gimpshop.' + command.replaceAll('-', '_'), arguments: example as Record<string, unknown> });
    expect(tool.errors).toEqual([]);
    expect(tool.result?.agentCommand).toEqual({ command, payload: example });
    const mcp = mcpToolCatalogV1().find(tool => tool.name === command);
    expect(mcp?.inputSchema).toEqual(PROJECT_MANAGEMENT_SCHEMAS[command]);
    if (descriptor && 'sideEffect' in descriptor) expect(mcp?.annotations.readOnlyHint).toBe(readOnly);
  });
  it('refuses ratings, flags, duplicate IDs, arbitrary file authority, invalid briefs and oversized exports', () => {
    expect(() => parseProjectManagementRequest('set-document-rating', { projectId: 'p', documentIds: ['d'], rating: 6 })).toThrow();
    expect(() => parseProjectManagementRequest('set-document-flag', { projectId: 'p', documentIds: ['d'], flag: 'delete' })).toThrow();
    expect(() => parseProjectManagementRequest('rename-documents', { projectId: 'p', documentIds: ['d', 'd'], pattern: 'Pick' })).toThrow();
    expect(() => parseProjectManagementRequest('add-photos-to-project', { projectId: 'p', paths: ['/private/photo.jpg'] })).toThrow();
    expect(() => parseProjectManagementRequest('set-project-brief', { projectId: 'p', brief: { objective: 'x'.repeat(401), keep: [], avoid: [], successChecks: [] } })).toThrow();
    expect(() => parseProjectManagementRequest('rename-project', { projectId: 'p', name: 'x'.repeat(201) })).toThrow(/length/);
    expect(parseProjectManagementRequest('rename-project', { projectId: 'p', name: 'x'.repeat(200) }).name).toHaveLength(200);
    expect(() => parseProjectManagementRequest('export-documents', { projectId: 'p', documentIds: ['d'], preset: { format: 'jpeg', longEdge: 9000 } })).toThrow();
    expect(parseAutomationCommand({ command: 'permanently-delete-project', payload: { projectId: 'p' } }).command).toBeNull();
  });
  it('refuses publication, provider and file authority in look requests', () => {
    for (const forbidden of [{ keep: true }, { provider: 'remote' }, { path: '/local/look.json' }, { version: 0 }, { documentIds: [] }]) {
      expect(() => parseProjectManagementRequest('run-project-look', { projectId: 'p', methodId: 'm', ...forbidden })).toThrow();
    }
  });

  it('detaches request authority before asynchronous work', () => {
    const input = { projectId: 'p', documentIds: ['d'], rating: 5 };
    const captured = parseProjectManagementRequest('set-document-rating', input);
    input.documentIds.push('other');
    expect(captured.documentIds).toEqual(['d']);
  });
});
