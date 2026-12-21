// @vitest-environment jsdom
// The runtime starts each request once even when the controller hands it new callbacks on every render: what the
// `started` mark guards, since the start effect re-runs whenever those callbacks change.
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AskProjectRepeatPlan } from './askProjectRepeatFix';

const calls = vi.hoisted(() => ({ repeat: 0 }));
vi.mock('./useAskSetController', () => ({
  // New functions every render, as a controller whose state moved would give.
  useAskSetController: () => ({
    view: { open: false, onGrid: false, intent: null, scope: 'project', projectId: null, projectName: null, tiles: [], keepingAll: false, inspection: null, preparing: false },
    repeatKeptFix: async () => { calls.repeat += 1; return null; },
    startSetDraft: async () => undefined,
    retire: () => undefined,
  }),
}));
vi.mock('./askSetProgress', async importOriginal => ({ ...await importOriginal<typeof import('./askSetProgress')>(), askSetProgress: () => '' }));
vi.mock('@/ui/projects/catalogue-flow/useObjectModelDownload', () => ({ useObjectModelDownload: () => null }));

const { AskSetRuntime } = await import('./AskSetRuntime');

afterEach(() => { cleanup(); calls.repeat = 0; });

describe('AskSetRuntime starts a request once', () => {
  it('a re-render with the same request starts nothing, though the controller\'s callbacks are new', async () => {
    const request = { id: 1, repeat: { projectId: 'p', refIds: ['r'], words: 'white background', needsConsent: false } as unknown as AskProjectRepeatPlan };
    const runtime = () => <AskSetRuntime request={request} actions={null} visible={false} engineCost={null} onReply={vi.fn()}
      bind={vi.fn()} onOpenChange={vi.fn()} onStatusChange={vi.fn()} onScopeLabelChange={vi.fn()} />;
    const mounted = render(runtime());
    await act(async () => { await Promise.resolve(); });
    mounted.rerender(runtime());
    mounted.rerender(runtime());
    await act(async () => { await Promise.resolve(); });
    expect(calls.repeat).toBe(1);
    // A new request is a new press: it starts once more.
    mounted.rerender(<AskSetRuntime request={{ ...request, id: 2 }} actions={null} visible={false} engineCost={null} onReply={vi.fn()}
      bind={vi.fn()} onOpenChange={vi.fn()} onStatusChange={vi.fn()} onScopeLabelChange={vi.fn()} />);
    await act(async () => { await Promise.resolve(); });
    expect(calls.repeat).toBe(2);
  });
});
