import { afterEach, describe, expect, it } from 'vitest';

import {
  clearProjectDocumentLinks,
  forgetProjectDocumentLink,
  getProjectDocumentLink,
  rememberProjectDocumentLink,
} from './projectDocumentLinkage';

afterEach(() => {
  clearProjectDocumentLinks();
});

describe('projectDocumentLinkage', () => {
  it('returns undefined for an unknown document id', () => {
    expect(getProjectDocumentLink('doc-missing')).toBeUndefined();
  });

  it('remembers and reads back a project/ref link', () => {
    rememberProjectDocumentLink('doc-1', { projectId: 'proj-1', refId: 'ref-1' });
    expect(getProjectDocumentLink('doc-1')).toEqual({ projectId: 'proj-1', refId: 'ref-1' });
  });

  it('overwrites a prior link for the same document id', () => {
    rememberProjectDocumentLink('doc-1', { projectId: 'proj-1', refId: 'ref-1' });
    rememberProjectDocumentLink('doc-1', { projectId: 'proj-2', refId: 'ref-2' });
    expect(getProjectDocumentLink('doc-1')).toEqual({ projectId: 'proj-2', refId: 'ref-2' });
  });

  it('stores an independent copy (mutating the input does not leak in)', () => {
    const link = { projectId: 'proj-1', refId: 'ref-1' };
    rememberProjectDocumentLink('doc-1', link);
    link.refId = 'mutated';
    expect(getProjectDocumentLink('doc-1')).toEqual({ projectId: 'proj-1', refId: 'ref-1' });
  });

  it('forgets a single document id without disturbing others', () => {
    rememberProjectDocumentLink('doc-1', { projectId: 'proj-1', refId: 'ref-1' });
    rememberProjectDocumentLink('doc-2', { projectId: 'proj-1', refId: 'ref-2' });
    forgetProjectDocumentLink('doc-1');
    expect(getProjectDocumentLink('doc-1')).toBeUndefined();
    expect(getProjectDocumentLink('doc-2')).toEqual({ projectId: 'proj-1', refId: 'ref-2' });
  });

  it('clears every recorded link', () => {
    rememberProjectDocumentLink('doc-1', { projectId: 'proj-1', refId: 'ref-1' });
    rememberProjectDocumentLink('doc-2', { projectId: 'proj-1', refId: 'ref-2' });
    clearProjectDocumentLinks();
    expect(getProjectDocumentLink('doc-1')).toBeUndefined();
    expect(getProjectDocumentLink('doc-2')).toBeUndefined();
  });

  it('keeps same-name documents separate because links key exact live document ids', () => {
    rememberProjectDocumentLink('document-a', { projectId: 'project-a', refId: 'ref-a' });
    rememberProjectDocumentLink('document-b', { projectId: 'project-a', refId: 'ref-b' });

    expect(getProjectDocumentLink('document-a')).toEqual({ projectId: 'project-a', refId: 'ref-a' });
    expect(getProjectDocumentLink('document-b')).toEqual({ projectId: 'project-a', refId: 'ref-b' });
  });
});
