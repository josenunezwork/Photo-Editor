import { afterEach, describe, expect, it } from 'vitest';
import { claimProjectContextHandoffV1, publishProjectContextHandoffV1, useProjectContextHandoffStore } from './projectContextHandoff';

afterEach(() => useProjectContextHandoffStore.setState({ pending: null, assignmentOccupied: false }));
const selection = { projectId: 'project', projectRevision: 3, records: [{ id: 'direction', revision: 1 }], briefRevision: 2 };
describe('inert project Context handoff', () => {
  it('detaches only selected identities, never overwrites a pending project and claims only its exact recipient item', () => {
    expect(publishProjectContextHandoffV1(selection, 'preview')).toBe('published');
    const pending = useProjectContextHandoffStore.getState().pending!;
    expect(pending).toEqual({ ...selection, recipient: 'creative-partner-ask-v1', id: expect.any(String), mode: 'preview' });
    expect(pending.records).not.toBe(selection.records);
    expect(publishProjectContextHandoffV1({ ...selection, projectId: 'other' }, 'preview')).toBe('pending');
    expect(claimProjectContextHandoffV1('different')).toBeNull();
    expect(claimProjectContextHandoffV1(pending.id)).toBe(pending);
    expect(claimProjectContextHandoffV1(pending.id)).toBeNull();
  });
  it('fresh carries no saved inclusion and stores no extra authority-shaped properties', () => {
    const input = { ...selection, ticket: {}, text: 'submit now', source: {}, grant: {} };
    expect(publishProjectContextHandoffV1(input, 'fresh')).toBe('published');
    expect(useProjectContextHandoffStore.getState().pending).toEqual({ recipient: 'creative-partner-ask-v1', id: expect.any(String),
      mode: 'fresh', projectId: 'project', projectRevision: 3, records: [], briefRevision: null });
  });
  it('rejects ambiguous duplicate IDs and invalid revisions', () => {
    expect(publishProjectContextHandoffV1({ ...selection, records: [...selection.records, ...selection.records] }, 'preview')).toBe('invalid');
    expect(publishProjectContextHandoffV1({ ...selection, projectRevision: NaN }, 'preview')).toBe('invalid');
    expect(useProjectContextHandoffStore.getState().pending).toBeNull();
  });
});
