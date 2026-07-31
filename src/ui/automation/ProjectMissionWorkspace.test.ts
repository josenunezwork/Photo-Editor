// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { createProjectTargetCriteriaV1, resolveProjectTargetCriteriaV1 } from '@/lib/automation/project/projectTargetCriteria';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import {
  createProjectMissionHandoff,
  normalizeProjectMissionGoal,
  projectMissionBlockedReason,
  projectMissionPreviewIsAvailable,
  ProjectMissionWorkspace,
} from './ProjectMissionWorkspace';

const documents: LibraryDocumentRef[] = [
  { id: 'library-doc-ref-00000000-0000-4000-8000-000000000001', title: 'first.png', width: 1600, height: 900, layerCount: 1, thumbnail: 'data:image/png;base64,AA==', source: { kind: 'snapshot', tileDocumentId: 'tile-1' }, addedAt: 1, flag: 'pick' },
];
const project: LibraryProject = { id: 'project-1', name: 'Summer selects', createdAt: 1, updatedAt: 1, documents };
const criteria = createProjectTargetCriteriaV1({ match: 'all', predicates: [{ field: 'flag', operator: 'eq', value: 'pick' }], order: 'project-order', take: null });

describe('ProjectMissionWorkspace', () => {
  it('accepts only bounded local preview authority and a safe bounded goal', () => {
    expect(projectMissionPreviewIsAvailable('data:image/png;base64,AA==')).toBe(true);
    expect(projectMissionPreviewIsAvailable('https://example.test/private.png')).toBe(false);
    expect(normalizeProjectMissionGoal('  Warm portraits  ')).toBe('Warm portraits');
    expect(normalizeProjectMissionGoal('bad\u202Egoal')).toBeNull();
  });

  it('blocks confirmation until a previewable representative is chosen', () => {
    const resolution = resolveProjectTargetCriteriaV1(criteria, documents);
    expect(projectMissionBlockedReason('Warm portraits', resolution, null, documents)).toContain('previewable test photo');
    expect(projectMissionBlockedReason('Warm portraits', resolution, documents[0].id, documents)).toBeNull();
  });

  it('mounts the local mission review without calling provider or job boundaries', () => {
    render(createElement(ProjectMissionWorkspace, { project, onBack: vi.fn(), onConfirm: vi.fn() }));
    expect(screen.getByRole('heading', { name: /batch treatment/i })).toBeTruthy();
    expect(screen.getByText(/manual matching makes zero provider requests/i)).toBeTruthy();
  });

  it('emits a detached project-ordered local handoff', () => {
    const resolution = resolveProjectTargetCriteriaV1(criteria, documents);
    const handoff = createProjectMissionHandoff('Warm portraits', resolution, documents[0].id, documents);
    expect(handoff?.selectedTargetIds).toEqual([documents[0].id]);
  });
});
