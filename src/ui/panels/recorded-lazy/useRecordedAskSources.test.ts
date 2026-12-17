// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseSelectOption } from '@/ui/automation/agentRun/chooseSelectOption';

import { sampleRecordedAutomationJson } from '@/lib/automation/recorded/recordedAutomationFixtures';
import { parseStoredRecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationValidation';
import {
  RECORDED_WEB_SOURCE_PREFIX_V1,
  type DesktopCliSourceV1,
  type RecordedAskAiV1,
} from '@/lib/automation/recorded/recordedModelCompile';
import type { DesktopAiCatalog, DesktopAiRunRequest, DesktopReply } from '@/lib/platform/host/desktopBridgeContract';
import { installPlatformHost, webPlatformHost, type PlatformAiSection } from '@/lib/platform/host/platformHost';

const WEB_OPENAI: DesktopCliSourceV1 = Object.freeze({
  id: RECORDED_WEB_SOURCE_PREFIX_V1 + 'openai',
  kind: 'cli',
  label: 'OpenAI (your own key, sent from this browser)',
  billing: 'own-account',
  availability: 'offered',
});

const WEB_GEMINI: DesktopCliSourceV1 = Object.freeze({
  id: RECORDED_WEB_SOURCE_PREFIX_V1 + 'gemini',
  kind: 'cli',
  label: 'Gemini (your own key, sent from this browser)',
  billing: 'own-account',
  availability: 'offered',
});

const webMock: {
  sources: () => Promise<readonly DesktopCliSourceV1[]>;
  ai: RecordedAskAiV1;
} = {
  sources: async () => [],
  ai: {
    run: vi.fn(async () => ({ ok: true as const, value: { text: '{"answers":[]}' } })),
    cancel: vi.fn(async () => ({ ok: true as const, value: null })),
  },
};

const recordedWebSourcesSpy = vi.fn(() => webMock.sources());
const recordedWebAiSpy = vi.fn(() => webMock.ai);

vi.mock('@/lib/automation/provider/recordedBrowserProviderTurn', () => ({
  recordedWebSourcesV1: () => recordedWebSourcesSpy(),
  recordedWebAiV1: () => recordedWebAiSpy(),
}));

import { RecordedAskModelCard } from './RecordedAskModelCard';
import { RecordedSteerAskCard } from './RecordedSteerAskCard';
import { dispatchRecordedAskAiV1, useRecordedAskSourcesV1 } from './useRecordedAskSources';

function makeDesktopAi(
  listReply: () => Promise<DesktopReply<DesktopAiCatalog>>,
): PlatformAiSection & {
  readonly list: ReturnType<typeof vi.fn<PlatformAiSection['list']>>;
  readonly run: ReturnType<typeof vi.fn<PlatformAiSection['run']>>;
  readonly cancel: ReturnType<typeof vi.fn<PlatformAiSection['cancel']>>;
} {
  return {
    list: vi.fn<PlatformAiSection['list']>(listReply),
    run: vi.fn<PlatformAiSection['run']>(async () => ({ ok: true as const, value: { text: '{"answers":[]}' } })),
    cancel: vi.fn<PlatformAiSection['cancel']>(async () => ({ ok: true as const, value: null })),
  };
}

function makeFakeAi(text = '{"answers":[]}'): RecordedAskAiV1 & {
  readonly run: ReturnType<typeof vi.fn<RecordedAskAiV1['run']>>;
  readonly cancel: ReturnType<typeof vi.fn<RecordedAskAiV1['cancel']>>;
} {
  return {
    run: vi.fn<RecordedAskAiV1['run']>(async () => ({ ok: true as const, value: { text } })),
    cancel: vi.fn<RecordedAskAiV1['cancel']>(async () => ({ ok: true as const, value: null })),
  };
}

function makeRequest(id: string, runId = 'a'.repeat(32)): DesktopAiRunRequest {
  return { runId, id, prompt: 'test prompt', timeoutMs: 5000 };
}

interface ProbeSnapshot {
  sources: readonly DesktopCliSourceV1[] | null;
  ai: RecordedAskAiV1 | null;
}

function renderProbe(): { readonly latest: () => ProbeSnapshot; readonly unmount: () => void } {
  let snapshot: ProbeSnapshot = { sources: null, ai: null };
  function Probe() {
    const state = useRecordedAskSourcesV1();
    snapshot = state;
    if (state.sources === null) return createElement('div', { 'data-testid': 'status' }, 'loading');
    return createElement(
      'div',
      { 'data-testid': 'status' },
      state.sources.map((source) => source.id).join(',') || 'empty',
    );
  }
  const view = render(createElement(Probe));
  return { latest: () => snapshot, unmount: view.unmount };
}

beforeEach(() => {
  installPlatformHost(webPlatformHost);
  webMock.sources = async () => [];
  webMock.ai = makeFakeAi();
  recordedWebSourcesSpy.mockClear();
  recordedWebAiSpy.mockClear();
});

afterEach(() => {
  cleanup();
  installPlatformHost(webPlatformHost);
  vi.unstubAllGlobals();
});

describe('useRecordedAskSourcesV1', () => {
  it('F8: desktop with no CLIs/local models offers stored-key browser sources and dispatches only web- ids to webAi', async () => {
    const desktopAi = makeDesktopAi(async () => ({ ok: true, value: { clis: [], local: [] } }));
    const webAi = makeFakeAi('{"answers":[]}');
    webMock.sources = async () => [WEB_OPENAI, WEB_GEMINI];
    webMock.ai = webAi;
    installPlatformHost({ ...webPlatformHost, ai: desktopAi });

    const { latest } = renderProbe();
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('web-openai,web-gemini'));

    // Listing sends nothing automatically.
    expect(desktopAi.run).not.toHaveBeenCalled();
    expect(webAi.run).not.toHaveBeenCalled();
    expect(latest().ai).not.toBeNull();

    // A web-prefixed turn goes strictly to webAi, never desktopAi.
    const webReply = await latest().ai!.run(makeRequest(WEB_OPENAI.id, '1'.repeat(32)));
    expect(webReply).toEqual({ ok: true, value: { text: '{"answers":[]}' } });
    expect(webAi.run).toHaveBeenCalledTimes(1);
    expect(desktopAi.run).not.toHaveBeenCalled();

    // A non-web id fails closed when desktop reported no sources: neither adapter is called.
    const desktopReply = await latest().ai!.run(makeRequest('claude', '2'.repeat(32)));
    expect(desktopReply).toEqual({ ok: false, code: 'unavailable' });
    expect(webAi.run).toHaveBeenCalledTimes(1);
    expect(desktopAi.run).not.toHaveBeenCalled();
  });

  it('desktop with CLI or local models stays unchanged and never queries browser stored keys', async () => {
    const desktopAi = makeDesktopAi(async () => ({
      ok: true,
      value: {
        clis: [{ id: 'claude', version: '2.1.0', status: 'offered' }],
        local: [{ id: 'ollama:llama3', label: 'Ollama llama3' }],
      },
    }));
    webMock.sources = async () => [WEB_OPENAI];
    installPlatformHost({ ...webPlatformHost, ai: desktopAi });

    const { latest } = renderProbe();
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('claude,ollama:llama3'));

    expect(latest().ai).toBe(desktopAi);
    expect(recordedWebSourcesSpy).not.toHaveBeenCalled();
    expect(recordedWebAiSpy).not.toHaveBeenCalled();
  });

  it('browser-only (host.ai === null) stays unchanged and returns the web adapter directly', async () => {
    const webAi = makeFakeAi();
    webMock.sources = async () => [WEB_OPENAI];
    webMock.ai = webAi;
    installPlatformHost(webPlatformHost);

    const { latest } = renderProbe();
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('web-openai'));

    expect(latest().sources).toEqual([WEB_OPENAI]);
    expect(latest().ai).toBe(webAi);
  });

  it('desktop with no CLIs and no stored keys resolves to empty sources and null ai', async () => {
    const desktopAi = makeDesktopAi(async () => ({ ok: true, value: { clis: [], local: [] } }));
    webMock.sources = async () => [];
    installPlatformHost({ ...webPlatformHost, ai: desktopAi });

    const { latest } = renderProbe();
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('empty'));

    expect(latest().sources).toEqual([]);
    expect(latest().ai).toBeNull();
    expect(recordedWebAiSpy).not.toHaveBeenCalled();
  });

  it('desktop ai.list failure still falls back to stored-key sources', async () => {
    const desktopAi = makeDesktopAi(async () => ({ ok: false, code: 'failed' }));
    webMock.sources = async () => [WEB_GEMINI];
    installPlatformHost({ ...webPlatformHost, ai: desktopAi });

    const { latest } = renderProbe();
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('web-gemini'));
    expect(latest().sources).toEqual([WEB_GEMINI]);
    expect(latest().ai).not.toBeNull();
  });

  it('web source errors and unprefixed web ids fail closed to empty sources and null ai', async () => {
    const desktopAi = makeDesktopAi(async () => ({ ok: true, value: { clis: [], local: [] } }));
    installPlatformHost({ ...webPlatformHost, ai: desktopAi });

    // Rejection in recordedWebSourcesV1 fails closed to empty + null.
    webMock.sources = async () => { throw new Error('storage error'); };
    const { latest: latestAfterError } = renderProbe();
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('empty'));
    expect(latestAfterError().ai).toBeNull();
    expect(recordedWebAiSpy).not.toHaveBeenCalled();
    cleanup();

    // Non-web-prefixed entries from the web path are never offered.
    webMock.sources = async () => [{ ...WEB_OPENAI, id: 'claude' }];
    const { latest: latestUnprefixed } = renderProbe();
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('empty'));
    expect(latestUnprefixed().sources).toEqual([]);
    expect(latestUnprefixed().ai).toBeNull();
    expect(recordedWebAiSpy).not.toHaveBeenCalled();
  });

  it('unmounting before desktop listing settles skips loading web sources', async () => {
    let resolveList = null as ((reply: DesktopReply<DesktopAiCatalog>) => void) | null;
    const desktopAi = makeDesktopAi(() => new Promise<DesktopReply<DesktopAiCatalog>>((resolve) => { resolveList = resolve; }));
    webMock.sources = async () => [WEB_OPENAI];
    installPlatformHost({ ...webPlatformHost, ai: desktopAi });

    const { unmount } = renderProbe();
    await waitFor(() => expect(desktopAi.list).toHaveBeenCalledTimes(1));
    unmount();
    resolveList?.({ ok: true, value: { clis: [], local: [] } });
    await Promise.resolve();
    await Promise.resolve();

    expect(recordedWebSourcesSpy).not.toHaveBeenCalled();
  });

  it('RecordedAskModelCard on desktop with no CLIs names the stored-key recipient, never auto-sends, and sends to webAi only on Send', async () => {
    const desktopAi = makeDesktopAi(async () => ({ ok: true, value: { clis: [], local: [] } }));
    const webAi = makeFakeAi('{"answers":[]}');
    webMock.sources = async () => [WEB_OPENAI, WEB_GEMINI];
    webMock.ai = webAi;
    installPlatformHost({ ...webPlatformHost, ai: desktopAi });

    const parsed = parseStoredRecordedAutomationV1(sampleRecordedAutomationJson());
    if (!parsed.ok) throw new Error('fixture');

    render(createElement(RecordedAskModelCard, {
      automation: parsed.automation,
      contexts: new Map(),
      documentId: 'doc-1',
      mode: 'check',
      onDecided: () => undefined,
      onSuggested: () => undefined,
    }));

    const select = await screen.findByRole('combobox');
    await waitFor(() => expect(select.textContent).toBe(WEB_OPENAI.label));
    act(() => { select.focus(); });
    fireEvent.keyDown(select, { key: 'Enter' });
    expect(screen.getByRole('option', { name: WEB_OPENAI.label })).toBeTruthy();
    expect(screen.getByRole('option', { name: WEB_GEMINI.label })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });

    // Person switches recipient to Gemini; still nothing is sent.
    chooseSelectOption(select, WEB_GEMINI.label);
    expect(select.textContent).toBe(WEB_GEMINI.label);
    expect(webAi.run).not.toHaveBeenCalled();
    expect(desktopAi.run).not.toHaveBeenCalled();

    const sendButton = screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement;
    await waitFor(() => expect(sendButton.disabled).toBe(false));

    vi.stubGlobal('navigator', { userActivation: { isActive: true } });
    fireEvent.click(sendButton);

    await waitFor(() => expect(webAi.run).toHaveBeenCalledTimes(1));
    expect(webAi.run.mock.calls[0]![0].id).toBe(WEB_GEMINI.id);
    expect(desktopAi.run).not.toHaveBeenCalled();
  });

  it('RecordedSteerAskCard on desktop with no CLIs names the stored-key recipient and sends to webAi only on Send', async () => {
    const desktopAi = makeDesktopAi(async () => ({ ok: true, value: { clis: [], local: [] } }));
    const webAi = makeFakeAi('{"mappings":[]}');
    webMock.sources = async () => [WEB_OPENAI];
    webMock.ai = webAi;
    installPlatformHost({ ...webPlatformHost, ai: desktopAi });

    const parsed = parseStoredRecordedAutomationV1(sampleRecordedAutomationJson());
    if (!parsed.ok) throw new Error('fixture');

    render(createElement(RecordedSteerAskCard, {
      automation: parsed.automation,
      documentId: 'doc-1',
      phrases: ['Leave small pictures at their size'],
      onKeep: () => undefined,
    }));

    const select = await screen.findByRole('combobox');
    await waitFor(() => expect(select.textContent).toBe(WEB_OPENAI.label));
    expect(webAi.run).not.toHaveBeenCalled();
    expect(desktopAi.run).not.toHaveBeenCalled();

    const sendButton = screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement;
    await waitFor(() => expect(sendButton.disabled).toBe(false));

    vi.stubGlobal('navigator', { userActivation: { isActive: true } });
    fireEvent.click(sendButton);

    await waitFor(() => expect(webAi.run).toHaveBeenCalledTimes(1));
    expect(webAi.run.mock.calls[0]![0].id).toBe(WEB_OPENAI.id);
    expect(desktopAi.run).not.toHaveBeenCalled();
  });
});

describe('dispatchRecordedAskAiV1', () => {
  it('returns null when neither adapter is present', () => {
    expect(dispatchRecordedAskAiV1(null, null)).toBeNull();
  });

  it('routes web-prefixed ids strictly to web, other ids strictly to desktop, and cancels only the owning adapter', async () => {
    let finishDesktop = null as (() => void) | null;
    let finishWeb = null as (() => void) | null;
    const desktop = makeFakeAi('{"from":"desktop"}');
    const web = makeFakeAi('{"from":"web"}');
    desktop.run.mockImplementationOnce(() => new Promise((resolve) => {
      finishDesktop = () => resolve({ ok: true, value: { text: '{"from":"desktop"}' } });
    }));
    web.run.mockImplementationOnce(() => new Promise((resolve) => {
      finishWeb = () => resolve({ ok: true, value: { text: '{"from":"web"}' } });
    }));

    const dispatched = dispatchRecordedAskAiV1(desktop, web)!;
    const desktopRunId = 'd'.repeat(32);
    const webRunId = 'w'.repeat(32);

    const pendingDesktop = dispatched.run(makeRequest('claude', desktopRunId));
    const pendingWeb = dispatched.run(makeRequest(WEB_OPENAI.id, webRunId));

    expect(desktop.run).toHaveBeenCalledTimes(1);
    expect(desktop.run.mock.calls[0]![0].id).toBe('claude');
    expect(web.run).toHaveBeenCalledTimes(1);
    expect(web.run.mock.calls[0]![0].id).toBe(WEB_OPENAI.id);

    // Cancel routes only to the matching in-flight adapter.
    await dispatched.cancel({ runId: webRunId });
    expect(web.cancel).toHaveBeenCalledWith({ runId: webRunId });
    expect(desktop.cancel).not.toHaveBeenCalled();

    await dispatched.cancel({ runId: desktopRunId });
    expect(desktop.cancel).toHaveBeenCalledWith({ runId: desktopRunId });
    expect(web.cancel).toHaveBeenCalledTimes(1);

    finishDesktop?.();
    finishWeb?.();
    await expect(pendingDesktop).resolves.toEqual({ ok: true, value: { text: '{"from":"desktop"}' } });
    await expect(pendingWeb).resolves.toEqual({ ok: true, value: { text: '{"from":"web"}' } });

    // Cancelling a settled or unknown runId touches neither adapter.
    await expect(dispatched.cancel({ runId: webRunId })).resolves.toEqual({ ok: true, value: null });
    expect(desktop.cancel).toHaveBeenCalledTimes(1);
    expect(web.cancel).toHaveBeenCalledTimes(1);
  });

  it('fails closed with unavailable when the adapter for the requested prefix is missing', async () => {
    const desktop = makeFakeAi();
    const web = makeFakeAi();

    const desktopOnly = dispatchRecordedAskAiV1(desktop, null)!;
    await expect(desktopOnly.run(makeRequest(WEB_OPENAI.id))).resolves.toEqual({ ok: false, code: 'unavailable' });
    expect(desktop.run).not.toHaveBeenCalled();

    const webOnly = dispatchRecordedAskAiV1(null, web)!;
    await expect(webOnly.run(makeRequest('claude'))).resolves.toEqual({ ok: false, code: 'unavailable' });
    expect(web.run).not.toHaveBeenCalled();
  });
});
