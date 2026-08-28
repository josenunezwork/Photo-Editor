import { readFileSync } from 'node:fs';

import { describe, expect, it, vi } from 'vitest';

import {
  AGENT_BRIEF_SCOPE_PROJECT_NAME_CHAR_CAP_V1,
  MAX_AGENT_BRIEF_SCOPE_DOCUMENT_REFS_V1,
  parseAgentBriefScopeV1,
} from './agentBriefScopeDraft';

const validScope = () => ({
  briefId: 'brief-ax16',
  projectId: 'project.autumn-2026',
  projectName: 'Autumn Shoot',
  pilotDocumentRefId: 'document-2',
  documentRefIds: ['document-1', 'document-2', 'document-3'],
});

describe('Agent brief project scope', () => {
  it('parses one exact frozen record without changing supplied order', () => {
    const input = validScope();
    const parsed = parseAgentBriefScopeV1(input);
    expect(parsed).toEqual(input);
    expect(parsed?.documentRefIds).toEqual([
      'document-1',
      'document-2',
      'document-3',
    ]);
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen(parsed?.documentRefIds)).toBe(true);

    input.documentRefIds[0] = 'changed-after-parse';
    expect(parsed?.documentRefIds[0]).toBe('document-1');
  });

  it('refuses an empty, duplicate, oversized, or pilot-less ref list', () => {
    expect(
      parseAgentBriefScopeV1({ ...validScope(), documentRefIds: [] }),
    ).toBeNull();
    expect(
      parseAgentBriefScopeV1({
        ...validScope(),
        documentRefIds: ['document-1', 'document-1'],
        pilotDocumentRefId: 'document-1',
      }),
    ).toBeNull();
    expect(
      parseAgentBriefScopeV1({
        ...validScope(),
        pilotDocumentRefId: 'document-missing',
      }),
    ).toBeNull();
    expect(
      parseAgentBriefScopeV1({
        ...validScope(),
        documentRefIds: Array.from(
          { length: MAX_AGENT_BRIEF_SCOPE_DOCUMENT_REFS_V1 + 1 },
          (_, index) => `document-${String(index)}`,
        ),
      }),
    ).toBeNull();
  });

  it('refuses unsafe ids, names, authority fields, and accessors', () => {
    expect(
      parseAgentBriefScopeV1({ ...validScope(), briefId: 'brief/unsafe' }),
    ).toBeNull();
    expect(
      parseAgentBriefScopeV1({ ...validScope(), projectId: '../project' }),
    ).toBeNull();
    expect(
      parseAgentBriefScopeV1({
        ...validScope(),
        projectName: `A${'x'.repeat(
          AGENT_BRIEF_SCOPE_PROJECT_NAME_CHAR_CAP_V1,
        )}`,
      }),
    ).toBeNull();
    expect(
      parseAgentBriefScopeV1({
        ...validScope(),
        projectName: 'Unsafe\u202ename',
      }),
    ).toBeNull();
    expect(
      parseAgentBriefScopeV1({ ...validScope(), projectName: ' padded ' }),
    ).toBeNull();
    expect(
      parseAgentBriefScopeV1({ ...validScope(), consent: 'granted' }),
    ).toBeNull();

    const getter = vi.fn(() => 'project-unsafe');
    const accessor = validScope();
    Object.defineProperty(accessor, 'projectId', {
      enumerable: true,
      get: getter,
    });
    expect(parseAgentBriefScopeV1(accessor)).toBeNull();
    expect(getter).not.toHaveBeenCalled();
  });

  it('keeps the frozen-scope module out of Agent and UI value-import graphs', () => {
    const source = readFileSync(
      new URL('./agentBriefScopeDraft.ts', import.meta.url),
      'utf8',
    );
    const imports = [...source.matchAll(/\bfrom\s+['"]([^'"]+)['"]/gu)].map(
      (match) => match[1],
    );
    expect(imports).toEqual(['@/lib/automation/core/exactData']);
  });
});
