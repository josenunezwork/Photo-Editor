// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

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

afterEach(cleanup);

function controlledAnimationFrames() {
  const pending = new Map<number, FrameRequestCallback>();
  let nextId = 0;
  const request = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    const id = ++nextId;
    pending.set(id, callback);
    return id;
  });
  const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
    pending.delete(id);
  });
  return {
    flush: () => {
      const callbacks = [...pending.values()];
      pending.clear();
      act(() => {
        for (const callback of callbacks) callback(performance.now());
      });
    },
    pending: () => pending.size,
    restore: () => {
      request.mockRestore();
      cancel.mockRestore();
    },
  };
}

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

  it('focuses its heading after the entry frames when nobody has claimed focus', () => {
    const frames = controlledAnimationFrames();
    const view = render(createElement(ProjectMissionWorkspace, { project, onBack: vi.fn(), onConfirm: vi.fn() }));
    try {
      const heading = screen.getByRole('heading', { name: 'Batch Treatment Scope' });
      expect(document.activeElement).not.toBe(heading);
      frames.flush();
      expect(document.activeElement).not.toBe(heading);
      frames.flush();
      expect(document.activeElement).toBe(heading);
      view.unmount();
      expect(frames.pending()).toBe(0);
    } finally {
      view.unmount();
      frames.restore();
    }
  });

  it('does not take focus from a goal draft typed before the entry frames finish', () => {
    const frames = controlledAnimationFrames();
    const view = render(createElement(ProjectMissionWorkspace, { project, onBack: vi.fn(), onConfirm: vi.fn() }));
    try {
      const goal = screen.getByRole('textbox', { name: 'What should this bounded treatment do?' }) as HTMLTextAreaElement;
      frames.flush();
      goal.focus();
      fireEvent.keyDown(goal, { key: 'W' });
      fireEvent.change(goal, { target: { value: 'W' } });
      frames.flush();
      expect(goal.value).toBe('W');
      expect(document.activeElement).toBe(goal);
    } finally {
      view.unmount();
      frames.restore();
    }
  });

  it('preserves a goal control that claimed focus without another input event', () => {
    const frames = controlledAnimationFrames();
    const view = render(createElement(ProjectMissionWorkspace, { project, onBack: vi.fn(), onConfirm: vi.fn() }));
    try {
      const goal = screen.getByRole('textbox', { name: 'What should this bounded treatment do?' });
      frames.flush();
      goal.focus();
      frames.flush();
      expect(document.activeElement).toBe(goal);
    } finally {
      view.unmount();
      frames.restore();
    }
  });

  it('yields pending entry focus to a newer pointer action', () => {
    const frames = controlledAnimationFrames();
    const outside = document.createElement('button');
    document.body.append(outside);
    const view = render(createElement(ProjectMissionWorkspace, { project, onBack: vi.fn(), onConfirm: vi.fn() }));
    try {
      frames.flush();
      outside.focus();
      fireEvent.pointerDown(outside);
      frames.flush();
      expect(document.activeElement).toBe(outside);
    } finally {
      view.unmount();
      outside.remove();
      frames.restore();
    }
  });

  it('cancels entry focus when the mission unmounts before the inner frame', () => {
    const frames = controlledAnimationFrames();
    const view = render(createElement(ProjectMissionWorkspace, { project, onBack: vi.fn(), onConfirm: vi.fn() }));
    try {
      frames.flush();
      expect(frames.pending()).toBe(1);
      view.unmount();
      expect(frames.pending()).toBe(0);
      frames.flush();
      expect(frames.pending()).toBe(0);
    } finally {
      view.unmount();
      frames.restore();
    }
  });

  it('emits a detached project-ordered local handoff', () => {
    const resolution = resolveProjectTargetCriteriaV1(criteria, documents);
    const handoff = createProjectMissionHandoff('Warm portraits', resolution, documents[0].id, documents);
    expect(handoff?.selectedTargetIds).toEqual([documents[0].id]);
  });
});
