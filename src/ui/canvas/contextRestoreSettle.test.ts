import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { createHistoryState } from '@/state/history';

import { reopenContextFromSources, restoreContextFromCheckpoint } from './contextRestoreApply';
import { noteContextLost, noteContextPagesMoved, settleContextRestore, type ContextRestoreRefs } from './contextRestoreSettle';

/** A resource manager reduced to what owns cold pages. */
class FakeManager {
  readonly pages = new Set<string>();
  pagingStarted = false;
  suspended = false;
  constructor(readonly name: string) {}
  pagedResourceSignature(): string { return JSON.stringify([this.pagingStarted, ...[...this.pages].sort()]); }
  suspendPaging(): void { this.suspended = true; }
  transferPagedResourcesTo(target: FakeManager): void {
    for (const id of this.pages) if (target.pages.has(id)) throw new Error('overlap');
    target.pagingStarted = this.pagingStarted;
    for (const id of this.pages) target.pages.add(id);
    this.pages.clear();
  }
}

interface FakeCompositor { readonly resources: FakeManager; lost: boolean }
type LossAt = 'none' | 'before' | 'during' | 'after';

const history = createHistoryState();
const document = { id: 'doc-1', revision: 1 };
const liveTab = { id: 'tab-1', session: { document, history } };

/** The CanvasView handlers, reduced to the steps that touch ownership and settling. */
function world() {
  const refs: ContextRestoreRefs<FakeManager> = { pending: { current: false }, halted: { current: false }, owner: { current: null } };
  const first: FakeCompositor = { resources: new FakeManager('c1'), lost: false };
  first.resources.pagingStarted = true;
  first.resources.pages.add('cold-1');
  let compositorRef = first as FakeCompositor | null;
  const loseContext = () => {
    noteContextLost(refs, compositorRef?.resources ?? null);
    compositorRef = null;
  };
  const checkpoint = {
    signature: 'sig', pagedSignature: first.resources.pagedResourceSignature(), tabs: [liveTab], activeTabId: 'tab-1', snapshot: {},
  };
  const adopt = (compositor: FakeCompositor, lossAt: LossAt) => (owner: FakeManager) => {
    if (lossAt === 'during') throw new Error('context lost while moving pages');
    owner.transferPagedResourcesTo(compositor.resources);
    noteContextPagesMoved(refs, compositor.resources);
    if (lossAt === 'after') compositor.lost = true;
  };
  const target = (compositor: FakeCompositor, lossAt: LossAt) => ({
    restoreResourceSnapshot: () => {},
    adoptPagedResources: adopt(compositor, lossAt),
    clearRestoredResources: () => {},
  });

  const restoreByCheckpoint = (name: string, lossAt: LossAt) => {
    const compositor: FakeCompositor = { resources: new FakeManager(name), lost: lossAt === 'before' };
    const outcome = restoreContextFromCheckpoint({
      checkpoint,
      resourceOwner: refs.owner.current,
      target: target(compositor, lossAt),
      currentSignature: 'sig',
      currentTabs: [liveTab],
      currentActiveTabId: 'tab-1',
      currentActiveHistory: history,
      currentActiveDocument: document,
      tabTransitionActive: false,
      publishActiveSession: () => {},
      captureActiveSession: () => liveTab.session,
      publishTabs: () => {},
    });
    compositorRef = compositor;
    const resumed = settleContextRestore(refs, outcome.kind !== 'none', compositor.lost);
    if (compositor.lost || lossAt === 'during') { compositor.lost = true; loseContext(); }
    return resumed;
  };

  const restoreByReopen = async (name: string, lossAt: LossAt) => {
    const compositor: FakeCompositor = { resources: new FakeManager(name), lost: false };
    compositorRef = compositor;
    const outcome = await reopenContextFromSources({
      readState: () => ({
        checkpoint: null, signature: 'sig', currentTabs: [liveTab], currentActiveTabId: 'tab-1',
        currentActiveDocument: document, currentActiveHistory: history, tabTransitionActive: false, storeBusy: false,
      }),
      stillAllowed: () => compositorRef === compositor && !compositor.lost && refs.pending.current && refs.halted.current,
      resourceOwner: refs.owner.current,
      target: target(compositor, lossAt),
      reopenSourceRevision: () => 1,
      prepare: async () => {
        if (lossAt === 'before') compositor.lost = true;
        return {};
      },
      install: () => {},
      release: () => {},
      publishActiveSession: () => {},
      captureActiveSession: () => liveTab.session,
      publishTabs: () => {},
    });
    const resumed = compositorRef === compositor && settleContextRestore(refs, outcome.kind === 'reopened', compositor.lost);
    if (compositor.lost || lossAt === 'during') { compositor.lost = true; loseContext(); }
    return resumed;
  };

  return { refs, first, loseContext, restoreByCheckpoint, restoreByReopen };
}

describe('context restore ownership and settling', () => {
  for (const path of ['checkpoint', 'reopen'] as const) {
    for (const lossAt of ['none', 'before', 'during', 'after'] as const) {
      it(`${path} path, second loss ${lossAt === 'none' ? 'never' : `${lossAt} the page transfer`}: the cold pages and the retry survive`, async () => {
        const w = world();
        w.loseContext();
        expect(w.refs.owner.current).toBe(w.first.resources);
        const restore = path === 'checkpoint' ? w.restoreByCheckpoint : w.restoreByReopen;

        const resumed = await restore('c2', lossAt);
        expect(resumed).toBe(lossAt === 'none');
        expect(w.refs.pending.current).toBe(lossAt !== 'none');
        expect(w.refs.halted.current).toBe(lossAt !== 'none');
        // The owner always names whoever holds the page, never null.
        expect(w.refs.owner.current?.pages.has('cold-1')).toBe(true);

        if (lossAt === 'none') return;
        // The next restore retries from the current owner and finishes.
        expect(await restore('c3', 'none')).toBe(true);
        expect(w.refs.pending.current).toBe(false);
        expect(w.refs.halted.current).toBe(false);
        expect(w.refs.owner.current?.name).toBe('c3');
        expect(w.refs.owner.current?.pages.has('cold-1')).toBe(true);
      });
    }
  }

  it('a loss with no restore pending takes the lost context as owner and suspends its paging', () => {
    const refs: ContextRestoreRefs<FakeManager> = { pending: { current: false }, halted: { current: false }, owner: { current: null } };
    const live = new FakeManager('live');
    noteContextLost(refs, live);
    expect(refs.owner.current).toBe(live);
    expect(live.suspended).toBe(true);
    noteContextLost(refs, new FakeManager('empty'));
    expect(refs.owner.current).toBe(live);
  });
});

describe('CanvasView follows the one rule', () => {
  const canvasView = readFileSync(new URL('./CanvasView.tsx', import.meta.url), 'utf8');

  it('never clears the page owner and never sets pending outside the helpers', () => {
    expect(canvasView).not.toContain('contextResourceOwnerRef.current = null');
    expect(canvasView).not.toMatch(/contextRestorePendingRef\.current = (false|true|reopening|!restoreSettled)/);
  });

  it('records the new owner in the same step as every page transfer', () => {
    const transfers = [...canvasView.matchAll(/adoptPagedResources: \(owner\) => \{ owner\.transferPagedResourcesTo\(compositor\.resources\); noteContextPagesMoved\(contextRestoreRefs, compositor\.resources\); \}/g)];
    expect(transfers).toHaveLength(2);
    expect(canvasView).not.toContain('adoptPagedResources: (owner) => owner.transferPagedResourcesTo(compositor.resources),');
  });

  it('settles both restore paths through settleContextRestore and the loss through noteContextLost', () => {
    const lost = canvasView.slice(canvasView.indexOf('const handleContextLost ='), canvasView.indexOf('const handleContextRestored ='));
    expect(lost).toContain('noteContextLost(contextRestoreRefs, compositorRef.current?.resources ?? null);');
    const initialize = canvasView.slice(canvasView.indexOf('const initialize = ({ Compositor }'), canvasView.indexOf('initializeRendererRef.current = initialize;'));
    expect(initialize).toContain('settleContextRestore(contextRestoreRefs, exactContextRestore, compositor.isContextLost())');
    const settle = initialize.slice(initialize.indexOf('const settleReopen'));
    expect(settle).toContain("settleContextRestore(contextRestoreRefs, outcome.kind === 'reopened', compositor.isContextLost())");
    expect(initialize).toContain('if (restoreSettled) { pendingCompositor = null; compositorRef.current = compositor; }');
    expect(initialize).toContain('if (restoreSettled) publishBridge();');
    expect(settle).toContain('publishBridge();');
    expect(settle.indexOf('publishBridge();')).toBeLessThan(settle.indexOf('dirtyRef.current = true;'));
  });
});
