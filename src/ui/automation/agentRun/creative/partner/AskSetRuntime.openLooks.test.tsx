// @vitest-environment jsdom
// "Looks…" on the line shown after Save as Look opens the project's Looks dialog the way Ask's Make These Consistent
// does: a queued project request the project page takes, with the hub shown on that project.
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { takeProjectMethodsRequest } from '@/ui/projects/projectMethodsRequest';
import type { AskProjectRepeatPlan } from './askProjectRepeatFix';
import type { AskSetReviewSurfaceProps } from './AskSetReviewSurface';

const seen = vi.hoisted(() => ({ props: null as AskSetReviewSurfaceProps | null }));
vi.mock('./useAskSetController', async () => {
  const { openAskSetProjectLooks } = await import('./askSetOpenProjectLooks');
  return { useAskSetController: () => ({
    view: { open: true, onGrid: false, intent: null, scope: 'project', projectId: 'p', projectName: 'Catalogue', tiles: [], keepingAll: false, inspection: null, preparing: false },
    repeatKeptFix: async () => null,
    startSetDraft: async () => undefined,
    retire: () => undefined,
    openProjectLooks: openAskSetProjectLooks,
  }) };
});
vi.mock('./AskSetReviewSurface', async importOriginal => ({
  ...await importOriginal<typeof import('./AskSetReviewSurface')>(),
  AskSetReviewSurface: (props: AskSetReviewSurfaceProps) => { seen.props = props; return null; },
}));
vi.mock('./askSetProgress', async importOriginal => ({ ...await importOriginal<typeof import('./askSetProgress')>(), askSetProgress: () => '' }));
vi.mock('@/ui/projects/catalogue-flow/useObjectModelDownload', () => ({ useObjectModelDownload: () => null }));

const { AskSetRuntime } = await import('./AskSetRuntime');

afterEach(() => { cleanup(); seen.props = null; });

it('opens the saved look\'s project Looks dialog from the review surface', async () => {
  const request = { id: 1, repeat: { projectId: 'p', refIds: ['r'], words: 'white background', needsConsent: false } as unknown as AskProjectRepeatPlan };
  render(<AskSetRuntime request={request} actions={null} visible engineCost={null} onReply={vi.fn()}
    bind={vi.fn()} onOpenChange={vi.fn()} onStatusChange={vi.fn()} onScopeLabelChange={vi.fn()} />);
  await act(async () => { await Promise.resolve(); });
  const open = seen.props?.onOpenProjectLooks;
  expect(open).toBeTypeOf('function');
  expect(takeProjectMethodsRequest('proj-saved')).toBeNull();
  act(() => { open!('proj-saved'); });
  expect(takeProjectMethodsRequest('proj-saved')).toEqual({ projectId: 'proj-saved', looks: true });
  expect(useLibraryStore.getState().hubProjectId).toBe('proj-saved');
  expect(useEditorStore.getState().hubOpen).toBe(true);
});
