import { describe, expect, it } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { initialAskSetScope, resolveAskScope, resolveLiveSetProjectId } from './askSetProjectScope';

const project: LibraryProject = { id: 'project', name: 'Spring', createdAt: 1, updatedAt: 1,
  documents: ['source', 'one', 'two'].map(id => ({ id, title: id, width: 4000, height: 3000, layerCount: 1, addedAt: 1, thumbnail: null,
    source: { kind: 'snapshot', tileDocumentId: id } })) };

it('starts with selected other project photos, including a selection made before visiting the editor', () => {
  expect(initialAskSetScope(project, ['source', 'two'], 'source')).toBe('selection');
});
it('starts with the project if only the source or stale references are selected', () => {
  expect(initialAskSetScope(project, ['source', 'removed'], 'source')).toBe('project');
  expect(initialAskSetScope(project, [], 'source')).toBe('project');
});
it('retains open photos for work outside a project', () => {
  expect(initialAskSetScope(undefined, [], undefined)).toBe('tabs');
});

describe('resolveAskScope', () => {
  it('always yields photo when a photo is open in the photo editor, regardless of prior project scope', () => {
    expect(resolveAskScope({ hasOpenPhoto: true })).toBe('photo');
    expect(resolveAskScope({
      hasOpenPhoto: true,
      hubOpen: false,
      hubProjectId: 'sample-products',
      projectScopeId: 'sample-products',
      lastProjectScope: 'project',
    })).toBe('photo');
    expect(resolveAskScope({
      hasOpenPhoto: true,
      hubOpen: false,
      hubProjectId: 'sample-products',
      lastProjectScope: 'selection',
    })).toBe('photo');
    expect(resolveAskScope({
      hasOpenPhoto: true,
      hubOpen: false,
      hubProjectId: 'sample-products',
      lastProjectScope: 'tabs',
    })).toBe('photo');
  });

  it('uses project scope while viewing a project in the hub even with a photo behind the hub', () => {
    expect(resolveAskScope({
      hasOpenPhoto: true,
      hubOpen: true,
      hubProjectId: 'sample-products',
    })).toBe('project');
    expect(resolveAskScope({
      hasOpenPhoto: false,
      hubOpen: true,
      projectScopeId: 'sample-products',
      lastProjectScope: 'selection',
    })).toBe('selection');
  });

  it('defaults to photo when no project is active', () => {
    expect(resolveAskScope({ hasOpenPhoto: false, hubOpen: true, hubProjectId: null, projectScopeId: null })).toBe('photo');
  });
});

describe('resolveLiveSetProjectId', () => {
  it('returns null when leaving a project-scoped session for an open photo, linked or unlinked', () => {
    expect(resolveLiveSetProjectId({
      hubOpen: false,
      hasOpenPhoto: true,
      explicitProjectScopeId: null,
      linkedProjectId: null,
      hubProjectId: 'sample-products',
      startedInProjectScope: true,
    })).toBeNull();
    expect(resolveLiveSetProjectId({
      hubOpen: false,
      hasOpenPhoto: true,
      explicitProjectScopeId: null,
      linkedProjectId: 'sample-products',
      hubProjectId: 'sample-products',
      startedInProjectScope: true,
    })).toBeNull();
  });

  it('never falls back to a stale hubProjectId for an unlinked open photo in the editor', () => {
    expect(resolveLiveSetProjectId({
      hubOpen: false,
      hasOpenPhoto: true,
      explicitProjectScopeId: null,
      linkedProjectId: null,
      hubProjectId: 'sample-products',
      startedInProjectScope: false,
    })).toBeNull();
  });

  it('keeps an editor-originated set review bound to its linked photo project', () => {
    expect(resolveLiveSetProjectId({
      hubOpen: false,
      hasOpenPhoto: true,
      explicitProjectScopeId: null,
      linkedProjectId: 'sample-products',
      hubProjectId: 'other-project',
      startedInProjectScope: false,
    })).toBe('sample-products');
  });

  it('resolves the active project id while in the hub', () => {
    expect(resolveLiveSetProjectId({
      hubOpen: true,
      hasOpenPhoto: false,
      explicitProjectScopeId: 'project-b',
      linkedProjectId: null,
      hubProjectId: 'project-a',
      startedInProjectScope: true,
    })).toBe('project-b');
  });
});
