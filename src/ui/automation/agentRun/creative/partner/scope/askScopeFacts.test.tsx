// @vitest-environment jsdom
// The facts adapter reads the stores once, two ways: `readAskScopeFacts` now, and `useAskScopeFacts` subscribed. They
// must agree on every store state, and the seat they compute must be the rule Ask's scope always had.
import { act, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { renderHookStrict } from '@/ui/automation/agentRun/creative/partner/testing/renderStrict';
import { readAskScopeFacts, readAskSetBindingFacts, readEffectiveAskProjectScopeId, useAskScopeFacts, useEffectiveAskProjectScopeId } from './askScopeFacts';

const P = 'project-p';
const Q = 'project-q';
const project = (id: string, deleted = false): LibraryProject => ({
  id, name: id, createdAt: 1, updatedAt: 1, documents: [], ...(deleted ? { deletedAt: 2 } : {}),
});

/** The seat as the hand-kept pair in host/askProjectContext computed it before the adapter. */
function oracleSeat(): string | null {
  const workspace = useAgentWorkspaceStore.getState();
  if (workspace.hubAskProjectId !== null) {
    if (workspace.hubAskTransientLeaseCount > 0 || useEditorStore.getState().automationDocumentIsolationActive) return workspace.hubAskProjectId;
    const library = useLibraryStore.getState();
    return useEditorStore.getState().hubOpen && library.hubSection === 'projects' && library.hubProjectId === workspace.hubAskProjectId
      ? workspace.hubAskProjectId
      : workspace.editorAskBeforeHub?.projectScopeId ?? null;
  }
  return workspace.projectScopeId;
}

const linkedPhoto = createBlankDocument(10, 10, 'Linked');
const loosePhoto = createBlankDocument(10, 10, 'Loose');
rememberProjectDocumentLink(linkedPhoto.id, { projectId: P, refId: 'p-1' });

/** Thirty store states, varied on every field the facts read. */
function storeStates() {
  const states: (() => void)[] = [];
  for (let i = 0; i < 30; i += 1) {
    states.push(() => {
      useEditorStore.setState({
        hubOpen: i % 2 === 0,
        automationDocumentIsolationActive: i % 7 === 3,
        document: [null, linkedPhoto, loosePhoto][i % 3]!,
      });
      useLibraryStore.setState({
        hubSection: i % 5 === 4 ? 'start' : 'projects',
        hubProjectId: [null, P, Q][(i >> 1) % 3]!,
        projects: i % 4 === 1 ? [project(P, true), project(Q)] : [project(P), project(Q)],
      });
      useAgentWorkspaceStore.setState({
        projectScopeId: [null, P, Q][(i >> 2) % 3]!,
        hubAskProjectId: [null, P, Q, null][i % 4]!,
        hubAskTransientLeaseCount: i % 6 === 5 ? 1 : 0,
        editorAskBeforeHub: i % 3 === 2 ? { projectScopeId: Q } as never : null,
      });
    });
  }
  return states;
}

afterEach(() => { cleanup(); });

describe('askScopeFacts', () => {
  it('reads the same facts as it subscribes to, on thirty store states', () => {
    const hook = renderHookStrict(() => ({ facts: useAskScopeFacts(), seat: useEffectiveAskProjectScopeId() }));
    const seats = new Set<string | null>();
    const shownProjects = new Set<string | null | undefined>();
    for (const apply of storeStates()) {
      act(apply);
      expect(hook.result.current.facts).toEqual(readAskScopeFacts());
      expect(hook.result.current.seat).toBe(readEffectiveAskProjectScopeId());
      expect(readEffectiveAskProjectScopeId()).toBe(oracleSeat());
      seats.add(oracleSeat());
      const { shown } = readAskScopeFacts();
      shownProjects.add(shown.kind === 'photo' ? shown.projectId : undefined);
    }
    // The states reach every seat, so the comparison is not vacuous.
    expect([...seats].sort()).toEqual([null, P, Q].sort());
    expect(shownProjects).toEqual(new Set([undefined, P, null]));
  });

  it('is a new object only when a fact changes', () => {
    const [first] = storeStates();
    act(first!);
    const hook = renderHookStrict(() => useAskScopeFacts());
    const before = hook.result.current;
    hook.rerender();
    expect(hook.result.current).toBe(before);
    act(() => { useEditorStore.setState({ hubOpen: !useEditorStore.getState().hubOpen }); });
    expect(hook.result.current).not.toBe(before);
  });

  it('binds a project the library lists even when deleted; only live projects count for the watcher', () => {
    act(() => { useLibraryStore.setState({ projects: [project(P, true), project(Q)] }); });
    expect([...readAskScopeFacts().liveProjectIds]).toEqual([Q]);
    expect([...readAskSetBindingFacts().liveProjectIds].sort()).toEqual([P, Q].sort());
  });
});
