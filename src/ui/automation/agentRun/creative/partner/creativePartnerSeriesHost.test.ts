// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CreativePartnerSeriesRuntimeV1, CreativePartnerSeriesRuntimeDepsV1 } from '@/automationRuntime/creativePartnerSeriesRuntime';
import type { CreativePartnerKeptGraphSnapshotV1 } from '@/ui/canvas/agent/creativePartnerCandidateAdapter';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { rememberProjectDocumentLink, clearProjectDocumentLinks } from '@/ui/projects/projectDocumentLinkage';
import { bindCreativePartnerSeriesSourceV1, creativePartnerSeriesTargetIsOpenV1, disposeCreativePartnerSeriesHostV1, getCreativePartnerSeriesRuntimeV1 } from './creativePartnerSeriesHost';

const factory = vi.hoisted(() => vi.fn<(input: Pick<CreativePartnerSeriesRuntimeDepsV1, 'readKeptGraph' | 'isOpen'>) => CreativePartnerSeriesRuntimeV1>());
vi.mock('@/automationRuntime/creativePartnerSeriesRuntime', () => ({ createCreativePartnerSeriesRuntimeV1: factory }));
const fake = (): CreativePartnerSeriesRuntimeV1 => ({ getSnapshot: () => ({ sourceInspection: null, preparation: null, manifest: null, journal: null, review: null, previewUrls: {}, refusal: null, busy: false, stopRequested: false, remainingRefIds: [], putBackReview: null, putBackJournals: [] }), subscribe: () => () => undefined,
  inspectSource: vi.fn(async () => false), assessNeutral: vi.fn(() => null), closeSourceInspection: vi.fn(),
  prepare: vi.fn(async () => false), prepareKeep: vi.fn(async () => false), keep: vi.fn(async () => false), preparePutBack: vi.fn(async () => false), putBack: vi.fn(async () => false), createRemaining: vi.fn(() => null), stop: vi.fn(), dispose: vi.fn() });
afterEach(() => { disposeCreativePartnerSeriesHostV1(); factory.mockReset(); clearProjectDocumentLinks(); useEditorStore.setState({ document: null }); useDocumentTabsStore.setState({ tabs: [] }); });

describe('Creative Partner Series page lifetime', () => {
  it('creates no work on source binding and keeps the runtime when the Ask owner leaves', () => {
    factory.mockImplementation(fake);
    const first = vi.fn(() => null), second = vi.fn(() => null);
    const releaseFirst = bindCreativePartnerSeriesSourceV1(first);
    expect(factory).not.toHaveBeenCalled();
    const runtime = getCreativePartnerSeriesRuntimeV1();
    const releaseSecond = bindCreativePartnerSeriesSourceV1(second); releaseFirst();
    factory.mock.calls[0]![0].readKeptGraph(); expect(first).not.toHaveBeenCalled(); expect(second).toHaveBeenCalledOnce();
    releaseSecond(); expect(getCreativePartnerSeriesRuntimeV1()).toBe(runtime);
    expect(factory.mock.calls[0]![0].readKeptGraph()).toBeNull();
    expect(runtime.dispose).not.toHaveBeenCalled(); expect(runtime.stop).not.toHaveBeenCalled(); expect(runtime.prepare).not.toHaveBeenCalled();
  });
  it('keeps the adopted owner\u2019s kept graph when a discarded session is released after it', () => {
    factory.mockImplementation(fake);
    // The Ask workspace constructs a session, then constructs a second one before adopting
    // either; whichever it discards is disposed after both registered. The kept edit the
    // person is looking at belongs to the adopted owner, so releasing the discarded one must
    // not take the anchor away — Series preparation would otherwise refuse `needs-source`.
    const kept = { isCurrent: () => true } as unknown as CreativePartnerKeptGraphSnapshotV1;
    const adopted = vi.fn(() => kept);
    const releaseAdopted = bindCreativePartnerSeriesSourceV1(adopted);
    const releaseDiscarded = bindCreativePartnerSeriesSourceV1(vi.fn(() => null));
    getCreativePartnerSeriesRuntimeV1();
    releaseDiscarded();
    expect(factory.mock.calls[0]![0].readKeptGraph()).toBe(kept);
    // A superseded owner never supplies an anchor: only a current graph is ever returned.
    const stale = vi.fn(() => ({ isCurrent: () => false }) as unknown as CreativePartnerKeptGraphSnapshotV1);
    const releaseStale = bindCreativePartnerSeriesSourceV1(stale);
    expect(factory.mock.calls[0]![0].readKeptGraph()).toBe(kept);
    expect(stale).toHaveBeenCalled();
    releaseStale(); releaseAdopted();
    expect(factory.mock.calls[0]![0].readKeptGraph()).toBeNull();
  });

  it('protects linked saved heads in current and inactive editor tabs', () => {
    const current = createBlankDocument(2, 2), other = createBlankDocument(2, 2);
    rememberProjectDocumentLink(current.id, { projectId: 'p', refId: 'current' }); rememberProjectDocumentLink(other.id, { projectId: 'p', refId: 'other' });
    useEditorStore.setState({ document: other });
    const session = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.setState({ tabs: [{ ...createEmptyDocumentTab('other-tab'), kind: 'document', session }] });
    useEditorStore.setState({ document: current });
    expect(creativePartnerSeriesTargetIsOpenV1('p', 'current')).toBe(true); expect(creativePartnerSeriesTargetIsOpenV1('p', 'other')).toBe(true);
    expect(creativePartnerSeriesTargetIsOpenV1('q', 'other')).toBe(false); expect(creativePartnerSeriesTargetIsOpenV1('p', 'closed')).toBe(false);
  });
  it('stops a cached page and disposes resources on actual page destruction without restoring runnable state', () => {
    factory.mockImplementation(fake); const runtime = getCreativePartnerSeriesRuntimeV1();
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })); expect(runtime.stop).toHaveBeenCalledOnce(); expect(runtime.dispose).not.toHaveBeenCalled();
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false })); expect(runtime.dispose).toHaveBeenCalledOnce();
    const next = getCreativePartnerSeriesRuntimeV1(); expect(next).not.toBe(runtime); expect(next.prepare).not.toHaveBeenCalled();
  });
});
