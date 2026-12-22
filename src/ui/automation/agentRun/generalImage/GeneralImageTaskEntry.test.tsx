// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeAll, afterEach, describe, expect, it, vi } from 'vitest';
import { useEffect } from 'react';
import type { GeneralImageTaskHostProps } from './GeneralImageTaskHost';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as RESULT_COPY } from './generalImageCanvasResultCopy';
import { GeneralImageTaskEntry } from './GeneralImageTaskEntry';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { GENERAL_IMAGE_SETUP_COPY as SETUP_COPY } from './generalImageSetupCopy';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ENGINE_DOOR_COPY } from './engineDoorCopy';
import { generalImageSessionSetup } from './generalImageSessionSetup';
import type { EngineConnection } from './generalImageConnection';
import { preloadEngineDoorBody } from '@/ui/automation/agentRun/generalImage/engineDoorSeat';

// The surfaces these tests read load behind lazy seats; fetch them first so they draw at once, as after Ask paints.
beforeAll(() => Promise.all([preloadEngineDoorBody()]));

const connection = vi.hoisted(() => ({
  state: { phase: 'checking', worker: null } as EngineConnection,
  listeners: new Set<() => void>(),
  connect: vi.fn<() => Promise<void>>(),
}));
vi.mock('./generalImageConnection', () => ({ generalImageConnection: {
  get: () => connection.state,
  subscribe: (listener: () => void) => { connection.listeners.add(listener); return () => connection.listeners.delete(listener); },
  reconnect: connection.connect,
  disconnect: vi.fn(async () => generalImageSessionSetup.clear()),
} }));

function setConnection(state: EngineConnection) {
  connection.state = state;
  for (const listener of connection.listeners) listener();
}

const hostMounts = vi.hoisted(() => ({ count: 0 }));
vi.mock('./GeneralImageTaskHost', () => ({
  GeneralImageTaskHost: ({ initialGoal, express, autoStartLocalUpscale, revealAddress, confirmFromAsk, reviewBeforeSend, deviceCannot, restored, onClose, onComplete, onOpenEngineDoor, continueGoal, onContinueDeclined }: GeneralImageTaskHostProps) => {
    useEffect(() => { hostMounts.count++; }, []);
    return <div data-testid="task-host" data-continue-goal={continueGoal ? JSON.stringify(continueGoal) : ''} data-express={String(!!express)} data-local-upscale={String(!!autoStartLocalUpscale)} data-reveal-address={String(!!revealAddress)} data-confirm={String(!!confirmFromAsk)} data-review-before-send={String(!!reviewBeforeSend)} data-restored={restored?.references.map(reference => reference.name).join() ?? ''} data-device-cannot={String(!!deviceCannot)} data-has-open-engine-door={String(Boolean(onOpenEngineDoor))}><section tabIndex={-1} data-general-image-send-card={confirmFromAsk ? 'true' : undefined}><textarea defaultValue={initialGoal} /></section><button type="button" onClick={() => onClose()}>close</button><button type="button" onClick={() => onClose(UNSENT)}>close-unsent</button><button type="button" onClick={() => onOpenEngineDoor?.()}>open-engine-door</button><button type="button" onClick={() => onContinueDeclined?.('Declined goal')}>decline-continue</button><button type="button" onClick={() => onComplete?.({ outcome: 'discarded' })}>discard</button><button type="button" onClick={() => {
      const history = useEditorStore.getState().history;
      const before = { undo: [...history.undoStack], redo: [...history.redoStack] };
      useEditorStore.getState().addLayer({ name: 'Engine result' });
      onComplete?.({ outcome: 'kept', before, layerId: useEditorStore.getState().activeLayerId!, ...(autoStartLocalUpscale ? { upscale: true } : {}) });
    }}>keep</button></div>;
  },
}));

const UNSENT = vi.hoisted(() => ({ goal: 'Edited words', askedGoal: 'Remove this', askImage: undefined,
  references: [{ id: 'logo', name: 'logo.png', role: 'reference' as const, width: 1, height: 1, rgbaBase64: 'AAAAAA==' }] }));
const setup = { pairingAddress: 'pair', sharePreviews: true, maxModelCostMicros: 900_000, pace: 'until-accepted' as const, allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null };
const base = { initialGoal: 'Draft words', actions: null, projectId: null, projects: [] };

afterEach(() => {
  cleanup();
  hostMounts.count = 0;
  useEditorStore.getState().clearHistory();
  generalImageSessionSetup.clear();
  setConnection({ phase: 'checking', worker: null });
  connection.connect.mockReset();
});

describe('GeneralImageTaskEntry (ASK2)', () => {
  it.each([
    { change: 'another project', projectId: 'proj-beta', alphaCreated: 1 },
    { change: 'standalone', projectId: null, alphaCreated: 1 },
    { change: 'a replacement with the same project ID', projectId: 'proj-alpha', alphaCreated: 3 },
  ])('closes a kept task when the open project changes to $change', async ({ projectId, alphaCreated }) => {
    act(() => useEditorStore.setState({ document: createBlankDocument(8, 8, 'Photo') }));
    const alpha = { id: 'proj-alpha', name: 'Alpha', createdAt: 1 };
    const beta = { id: 'proj-beta', name: 'Beta', createdAt: 2 };
    const props = { ...base, projects: [alpha, beta] };
    const onOpenChange = vi.fn();
    const openRequest = { id: 1, goal: 'Brighten the product by +0.3 EV' };
    const { rerender } = render(<GeneralImageTaskEntry {...props} projectId="proj-alpha" onOpenChange={onOpenChange} openRequest={openRequest} />);
    const oldHost = await screen.findByTestId('task-host');
    fireEvent.click(screen.getByRole('button', { name: 'keep' }));
    expect(oldHost).toBeTruthy();
    rerender(<GeneralImageTaskEntry {...props} projects={[{ ...alpha, createdAt: alphaCreated }, beta]} projectId={projectId} onOpenChange={onOpenChange} openRequest={openRequest} />);
    expect(screen.queryByTestId('task-host')).toBeNull();
    expect(screen.queryByRole('button', { name: COPY.refineKept })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: ENGINE_DOOR_COPY.entry }));
    expect((await screen.findByTestId('task-host')).querySelector('textarea')?.value).toBe(base.initialGoal);
  });

  it('tries reconnect once and opens explicit Send review while keeping the request words', async () => {
    setConnection({ phase: 'interrupted', worker: null, needsReconnect: true });
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    connection.connect.mockImplementation(async () => {
      await pending;
      generalImageSessionSetup.offer('e'.repeat(64));
      setConnection({ phase: 'connected', worker: null });
    });
    const capture = vi.fn();
    render(<GeneralImageTaskEntry {...base} actions={{ generalImage: { capture } } as unknown as CanvasActions} />);
    const reconnect = screen.getByRole('button', { name: SETUP_COPY.engineReconnect });
    // The engine door's one button: no Terminal command beside a lost pairing.
    expect(document.querySelector('[data-engine-command]')).toBeNull();
    expect(connection.connect).not.toHaveBeenCalled();
    fireEvent.click(reconnect);
    fireEvent.click(reconnect);
    expect(connection.connect).toHaveBeenCalledOnce();
    expect(screen.getByText(ENGINE_DOOR_COPY.sentence.reconnecting)).toBeTruthy();
    expect(screen.queryByTestId('task-host')).toBeNull();
    await act(async () => finish());
    const host = await screen.findByTestId('task-host');
    expect(host.dataset).toMatchObject({ express: 'false', confirm: 'true', reviewBeforeSend: 'true' });
    expect(host.querySelector('textarea')!.value).toBe(base.initialGoal);
    expect(capture).not.toHaveBeenCalled();
  });

  it('keeps an express request out of the engine until an explicit reconnect opens Send review', async () => {
    generalImageSessionSetup.set(setup);
    setConnection({ phase: 'interrupted', worker: null, needsReconnect: true });
    connection.connect.mockImplementation(async () => {
      generalImageSessionSetup.clear();
      generalImageSessionSetup.offer('e'.repeat(64));
      setConnection({ phase: 'connected', worker: null });
    });
    render(<GeneralImageTaskEntry {...base} expressRequest={{ id: 1, goal: 'Edit the sign' }} />);
    expect(screen.queryByTestId('task-host')).toBeNull();
    expect(screen.getByText(SETUP_COPY.requestQuote('Edit the sign'))).toBeTruthy();
    expect(connection.connect).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.engineReconnect }));
    const host = await screen.findByTestId('task-host');
    expect(host.dataset).toMatchObject({ express: 'false', confirm: 'true', reviewBeforeSend: 'true' });
    expect(host.querySelector('textarea')!.value).toBe('Edit the sign');
  });

  it('opens Send review for a parked goal once the pairing returns without the Reconnect button', async () => {
    setConnection({ phase: 'interrupted', worker: null, needsReconnect: true });
    render(<GeneralImageTaskEntry {...base} openRequest={{ id: 1, goal: 'Remove this' }} />);
    expect(screen.queryByTestId('task-host')).toBeNull();
    expect(screen.getByText(SETUP_COPY.requestQuote('Remove this'))).toBeTruthy();
    act(() => setConnection({ phase: 'absent', worker: null, needsReconnect: false }));
    expect(screen.queryByTestId('task-host')).toBeNull();
    act(() => { generalImageSessionSetup.offer('e'.repeat(64)); setConnection({ phase: 'connected', worker: null, needsReconnect: false }); });
    const host = await screen.findByTestId('task-host');
    expect(host.dataset).toMatchObject({ express: 'false', confirm: 'true', reviewBeforeSend: 'true' });
    expect(host.querySelector('textarea')!.value).toBe('Remove this');
    expect(connection.connect).not.toHaveBeenCalled();
    expect(hostMounts.count).toBe(1);
  });

  it.each([
    { by: 'the pairing returning', press: false, deviceCannot: true as const },
    { by: 'the Reconnect button', press: true, deviceCannot: true as const },
    { by: 'the pairing returning', press: false, deviceCannot: undefined },
  ])('a review parked for reconnect keeps why Ask opened it, by $by: $deviceCannot', async ({ press, deviceCannot }) => {
    setConnection({ phase: 'interrupted', worker: null, needsReconnect: true });
    const back = () => { generalImageSessionSetup.offer('e'.repeat(64)); setConnection({ phase: 'connected', worker: null, needsReconnect: false }); };
    connection.connect.mockImplementation(async () => back());
    render(<GeneralImageTaskEntry {...base} openRequest={{ id: 1, goal: 'Remove this', deviceCannot }} />);
    if (press) fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.engineReconnect }));
    else act(back);
    const host = await screen.findByTestId('task-host');
    expect(host.dataset).toMatchObject({ express: 'false', confirm: 'true', reviewBeforeSend: 'true', deviceCannot: String(deviceCannot === true) });
    expect(host.querySelector('textarea')!.value).toBe('Remove this');
  });

  it.each([false, true])('hands on what an unsent card held, and shows it again with its references (engine to reconnect first: %s)', async parked => {
    generalImageSessionSetup.offer('e'.repeat(64));
    const onOpenChange = vi.fn();
    const { rerender } = render(<GeneralImageTaskEntry {...base} onOpenChange={onOpenChange} openRequest={{ id: 1, goal: 'Remove this' }} />);
    expect((await screen.findByTestId('task-host')).dataset.restored).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'close-unsent' }));
    expect(onOpenChange).toHaveBeenLastCalledWith(false, undefined, UNSENT);
    if (parked) act(() => setConnection({ phase: 'interrupted', worker: null, needsReconnect: true }));
    rerender(<GeneralImageTaskEntry {...base} onOpenChange={onOpenChange} openRequest={{ id: 2, goal: UNSENT.goal, restored: UNSENT }} />);
    if (parked) act(() => setConnection({ phase: 'connected', worker: null, needsReconnect: false }));
    const host = await screen.findByTestId('task-host');
    expect(host.dataset).toMatchObject({ restored: 'logo.png', express: 'false', confirm: 'true' });
    expect(host.querySelector('textarea')!.value).toBe('Edited words');
  });

  it('draws Reconnect filled on its own, and plain beside a reply that has the filled button', () => {
    setConnection({ phase: 'interrupted', worker: null, needsReconnect: true });
    const { rerender } = render(<GeneralImageTaskEntry {...base} />);
    const reconnect = () => screen.getByRole('button', { name: SETUP_COPY.engineReconnect });
    expect(reconnect().className).toContain(ASK_PRIMARY_CLASS);
    rerender(<GeneralImageTaskEntry {...base} replyHasPrimary />);
    expect(reconnect().className).toContain(ASK_CONTROL_CLASS);
    expect(reconnect().className).not.toContain(ASK_PRIMARY_CLASS);
  });

  it.each([false, true])('returns focus to Ask after idle reconnect if focus stayed on the retry: %s', async moved => {
    setConnection({ phase: 'interrupted', worker: null, needsReconnect: true });
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    connection.connect.mockImplementation(async () => {
      await pending;
      generalImageSessionSetup.offer('e'.repeat(64));
      setConnection({ phase: 'connected', worker: null });
    });
    render(<section data-creative-partner-host>
      <GeneralImageTaskEntry {...base} initialGoal="" />
      <textarea data-ask-composer aria-label="Ask" />
      <button type="button">Other control</button>
    </section>);
    const retry = screen.getByRole('button', { name: SETUP_COPY.engineReconnect });
    retry.focus();
    fireEvent.click(retry);
    const other = screen.getByRole('button', { name: 'Other control' });
    if (moved) other.focus();
    await act(async () => finish());
    expect(document.activeElement).toBe(moved ? other : screen.getByLabelText('Ask'));
    expect(screen.queryByTestId('task-host')).toBeNull();
  });

  it('shows the one fix for a refused page after reconnect is blocked', async () => {
    setConnection({ phase: 'interrupted', worker: null, needsReconnect: true });
    connection.connect.mockImplementation(async () => {
      setConnection({ phase: 'origin-refused', worker: null, needsReconnect: true });
    });
    render(<GeneralImageTaskEntry {...base} />);
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.engineReconnect }));
    // This test page is on localhost, which the engine never pairs with: the door's one fix opens it on 127.0.0.1.
    expect(await screen.findByRole('link', { name: /^Open this page on / })).toBeTruthy();
    expect(screen.queryByRole('button', { name: SETUP_COPY.engineReconnect })).toBeNull();
    expect(screen.queryByTestId('task-host')).toBeNull();
  });

  it('requires a first-request confirmation when only discovery offered a connection, even for express ingress', async () => {
    act(() => generalImageSessionSetup.offer('e'.repeat(64)));
    render(<GeneralImageTaskEntry {...base} expressRequest={{ id: 1, goal: 'Add a shadow' }} />);
    const host = await screen.findByTestId('task-host');
    expect(host.dataset.express).toBe('false');
    expect(host.dataset.confirm).toBe('true');
    expect(document.activeElement).toBe(host.querySelector('[data-general-image-send-card]'));
    expect(host.dataset.reviewBeforeSend).toBe('true');
    expect(generalImageSessionSetup.get()).toBeNull();
  });

  it('opens a local upscale directly from Ask even when paid preferences are remembered', async () => {
    act(() => generalImageSessionSetup.set({ ...setup, allowImageServices: true, maxImageCostMicros: 1_000_000, imageServiceName: 'gemini / image-model' }));
    const goal = 'Upscale to 1000 × 1000';
    const onOpenChange = vi.fn();
    render(<GeneralImageTaskEntry {...base} openRequest={{ id: 1, goal, localUpscale: true }} onOpenChange={onOpenChange} />);
    const host = await screen.findByTestId('task-host');
    expect(onOpenChange).toHaveBeenCalledWith(true, true);
    expect(host.dataset).toMatchObject({ localUpscale: 'true', express: 'false', confirm: 'false', revealAddress: 'false' });
    expect(host.querySelector('textarea')!.value).toBe(goal);
  });

  it('says whether the engine is connected and lets the person disconnect', () => {
    const view = render(<GeneralImageTaskEntry {...base} />);
    expect(view.container.querySelector('[data-general-image-engine]')).toBeNull();
    // The door entry and the setup launch share the name "Image Engine…"; only one of them shows.
    expect(COPY.launch).toBe(ENGINE_DOOR_COPY.entry);
    expect(screen.getAllByRole('button', { name: ENGINE_DOOR_COPY.entry })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: COPY.engineDisconnect })).toBeNull();
    act(() => generalImageSessionSetup.set(setup));
    // How long and how much, from the limits chosen at setup, before anything is sent.
    expect(screen.getByText(COPY.engineBounds(20, '$0.90'))).toBeTruthy();
    act(() => generalImageSessionSetup.set({ ...setup, maxModelCostMicros: 1_999_000 }));
    expect(screen.getByText(COPY.engineBounds(20, '$1.999'))).toBeTruthy();
    act(() => generalImageSessionSetup.set(setup));
    expect(screen.getByText(/on the model\. You can stop/)).toBeTruthy();
    // With the image service allowed, the line names both limits.
    act(() => generalImageSessionSetup.set({ ...setup, allowImageServices: true, maxImageCostMicros: 1_000_000, imageServiceName: 'gemini / image-model' }));
    expect(screen.getByText(COPY.engineBounds(20, '$0.90', '$1.00'))).toBeTruthy();
    expect(screen.getByText(/image reservation limit, and the provider’s final charge could exceed it/)).toBeTruthy();
    expect(screen.getByRole('button', { name: COPY.engineOptions })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.engineDisconnect }));
    expect(generalImageSessionSetup.get()).toBeNull();
    expect(screen.getByRole('button', { name: ENGINE_DOOR_COPY.entry })).toBeTruthy();
  });

  it('offers to set up the first request when the engine’s own link offered a connection (ADR 0097)', () => {
    window.history.replaceState(null, '', '/#engine=' + 'ab'.repeat(32));
    act(() => { generalImageSessionSetup.consumeOfferFromLocation(); });
    render(<GeneralImageTaskEntry {...base} />);
    expect(screen.getAllByRole('button', { name: COPY.launch })).toHaveLength(1);
  });

  it('opens the ordinary panel from its button and an express one for each new request from Ask', async () => {
    const onOpenChange = vi.fn();
    const view = render(<GeneralImageTaskEntry {...base} onOpenChange={onOpenChange} />);
    fireEvent.click(screen.getByRole('button', { name: ENGINE_DOOR_COPY.entry }));
    const manual = await screen.findByTestId('task-host');
    expect(manual.dataset.express).toBe('false');
    expect(manual.dataset.revealAddress).toBe('false');
    expect(manual.dataset.confirm).toBe('false');
    expect(manual.querySelector('textarea')!.value).toBe('Draft words');
    fireEvent.click(screen.getByRole('button', { name: 'close' }));
    await waitFor(() => expect(screen.queryByTestId('task-host')).toBeNull());

    act(() => generalImageSessionSetup.set(setup));
    view.rerender(<GeneralImageTaskEntry {...base} onOpenChange={onOpenChange} expressRequest={{ id: 1, goal: 'Add a shadow' }} />);
    const first = await screen.findByTestId('task-host');
    expect(first.dataset.express).toBe('true');
    expect(first.dataset.reviewBeforeSend).toBe('false');
    expect(first.dataset.revealAddress).toBe('false');
    expect(first.querySelector('textarea')!.value).toBe('Add a shadow');
    fireEvent.click(screen.getByRole('button', { name: 'close' }));
    await waitFor(() => expect(screen.queryByTestId('task-host')).toBeNull());
    // The same request is never replayed by a re-render; only a new id opens the panel again.
    view.rerender(<GeneralImageTaskEntry {...base} onOpenChange={onOpenChange} expressRequest={{ id: 1, goal: 'Add a shadow' }} />);
    expect(screen.queryByTestId('task-host')).toBeNull();
    view.rerender(<GeneralImageTaskEntry {...base} onOpenChange={onOpenChange} expressRequest={{ id: 2, goal: 'Recolor to navy' }} />);
    expect((await screen.findByTestId('task-host')).querySelector('textarea')!.value).toBe('Recolor to navy');
  });

  it.each(['offered', 'kept', 'none'] as const)('opens the ordinary panel with the carried words for each new open request (%s engine, ADR 0097)', async (engine) => {
    if (engine === 'offered') {
      window.history.replaceState(null, '', '/#engine=' + 'cd'.repeat(32));
      act(() => { generalImageSessionSetup.consumeOfferFromLocation(); });
    } else if (engine === 'kept') act(() => generalImageSessionSetup.set(setup));
    const onOpenChange = vi.fn();
    const view = render(<GeneralImageTaskEntry {...base} onOpenChange={onOpenChange} openRequest={{ id: 1, goal: 'Make the card navy' }} />);
    const first = await screen.findByTestId('task-host');
    // Not express: the panel prefills pairing from the kept setup or the offered link and waits for the person's Start.
    expect(first.dataset.express).toBe('false');
    // As the launch control: the address is revealed only when nothing is kept or offered.
    expect(first.dataset.revealAddress).toBe(String(engine === 'none'));
    // MAGIC1 E1: with an engine kept or offered the panel is the send card (or, with a kept choice, goes straight through);
    // with neither it is the form, so the card is never shown before an engine exists.
    expect(first.dataset.confirm).toBe(String(engine !== 'none'));
    expect(first.dataset.reviewBeforeSend).toBe(String(engine !== 'none'));
    expect(first.querySelector('textarea')!.value).toBe('Make the card navy');
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    fireEvent.click(screen.getByRole('button', { name: 'close' }));
    await waitFor(() => expect(screen.queryByTestId('task-host')).toBeNull());
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    // A re-render with the same id never reopens; a new id does, with its own words.
    view.rerender(<GeneralImageTaskEntry {...base} onOpenChange={onOpenChange} openRequest={{ id: 1, goal: 'Make the card navy' }} />);
    expect(screen.queryByTestId('task-host')).toBeNull();
    view.rerender(<GeneralImageTaskEntry {...base} onOpenChange={onOpenChange} openRequest={{ id: 2, goal: 'Warmer light' }} />);
    const second = await screen.findByTestId('task-host');
    expect(second.dataset.express).toBe('false');
    expect(second.querySelector('textarea')!.value).toBe('Warmer light');
    window.history.replaceState(null, '', '/');
  });
});


describe('returning to the Ask conversation', () => {
  it.each(['discard', 'keep'] as const)('closes after %s, focuses the composer and keeps only the completion line', async outcome => {
    act(() => useEditorStore.setState({ document: createBlankDocument(8, 8, 'Photo') }));
    render(<section data-creative-partner-host="true"><div data-ask-conversation-scroll="true" /><div data-ask-engine-receipt="true" /><textarea data-ask-composer="true" aria-label="Ask" /><GeneralImageTaskEntry {...base} /></section>);
    const layers = useEditorStore.getState().document!.layers.length;
    expect(screen.queryByText(RESULT_COPY.discarded)).toBeNull();
    expect(screen.queryByText(RESULT_COPY.kept)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: ENGINE_DOOR_COPY.entry }));
    await screen.findByTestId('task-host');
    fireEvent.click(screen.getByRole('button', { name: outcome }));
    await waitFor(() => expect(document.querySelector('[data-general-image-completion]')).not.toBeNull());
    if (outcome === 'discard') expect(screen.queryByTestId('task-host')).toBeNull();
    else expect(screen.getByTestId('task-host').closest('[hidden]')).not.toBeNull();
    expect(screen.getByLabelText('Ask')).toBe(document.activeElement);
    const notice = document.querySelector('[data-general-image-completion]')!;
    expect(notice.closest('[data-ask-engine-receipt]')).not.toBeNull();
    expect(notice.textContent).toContain(outcome === 'keep' ? RESULT_COPY.kept : RESULT_COPY.discarded);
    if (outcome === 'keep') {
      expect(useEditorStore.getState().document!.layers.length).toBe(layers + 1);
      fireEvent.click(screen.getByRole('button', { name: RESULT_COPY.undo }));
      expect(useEditorStore.getState().document!.layers.length).toBe(layers);
      expect(screen.queryByRole('button', { name: RESULT_COPY.undo })).toBeNull();
      expect(notice.textContent).toContain(COPY.keptUndone);
      expect(notice.textContent).not.toContain(RESULT_COPY.kept);
    } else {
      expect(useEditorStore.getState().document!.layers.length).toBe(layers);
      expect(screen.queryByRole('button', { name: RESULT_COPY.undo })).toBeNull();
    }
  });
});


it('does not contact or warm a remembered engine while Ask is open without an engine task', async () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  const capture = vi.fn();
  generalImageSessionSetup.set({ ...setup, pairingAddress: 'http://127.0.0.1:48732#' + 'a'.repeat(64) });
  useEditorStore.setState({ document: createBlankDocument(9, 5, 'Sample') });
  try {
    render(<GeneralImageTaskEntry {...base} actions={{ generalImage: { capture } } as unknown as CanvasActions} />);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });
    expect(fetcher).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
  } finally { vi.unstubAllGlobals(); }
});


describe('kept request continuation', () => {
  const goal = 'Make the logo smaller';
  it.each([true, false])('reuses the same Host once, with remembered setup: %s', async remembered => {
    act(() => { useEditorStore.setState({ document: createBlankDocument(8, 8, 'Photo') }); generalImageSessionSetup.set(setup); });
    const openRequest = { id: 1, goal: 'Replace the logo' };
    const onOpenChange = vi.fn();
    const props = { ...base, openRequest, onOpenChange };
    const { rerender } = render(<GeneralImageTaskEntry {...props} />);
    const host = await screen.findByTestId('task-host');
    fireEvent.click(screen.getByRole('button', { name: 'keep' }));
    if (!remembered) act(() => generalImageSessionSetup.clear());
    const continueRequest = { id: 1, goal };
    rerender(<GeneralImageTaskEntry {...props} continueRequest={continueRequest} />);
    expect(screen.getByTestId('task-host')).toBe(host);
    expect(host.closest('[hidden]')).toBeNull();
    expect(host.dataset.continueGoal).toBe(JSON.stringify({ id: 1, goal, send: remembered }));
    expect(host.querySelector('textarea')!.value).toBe(openRequest.goal);
    expect(hostMounts.count).toBe(1);
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    onOpenChange.mockClear();
    rerender(<GeneralImageTaskEntry {...props} continueRequest={{ ...continueRequest }} />);
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(hostMounts.count).toBe(1);
  });

  it.each(['unavailable', 'scope', 'upscale', 'localFrame'] as const)('opens a fresh request for %s', async variant => {
    act(() => { useEditorStore.setState({ document: createBlankDocument(8, 8, 'Photo') }); generalImageSessionSetup.set(setup); });
    const localFrameCapture = { binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: { id: 'source', name: 'Photo', role: 'source' as const, width: 1, height: 1, rgbaBase64: 'AAAAAA==' } };
    const openRequest = { id: 1, goal: 'Replace the logo', ...(variant === 'upscale' ? { localUpscale: true as const } : {}), ...(variant === 'localFrame' ? { localFrameCapture } : {}) };
    const props = { ...base, openRequest, projectId: 'alpha' };
    const { rerender } = render(<GeneralImageTaskEntry {...props} />);
    await screen.findByTestId('task-host');
    fireEvent.click(screen.getByRole('button', { name: 'keep' }));
    if (variant === 'unavailable') act(() => useEditorStore.getState().addLayer({ name: 'Manual' }));
    rerender(<GeneralImageTaskEntry {...props} projectId={variant === 'scope' ? 'beta' : 'alpha'} continueRequest={{ id: 1, goal }} />);
    await waitFor(() => expect(hostMounts.count).toBe(2));
    const host = screen.getByTestId('task-host');
    expect(host.dataset.continueGoal).toBe('');
    expect(host.querySelector('textarea')!.value).toBe(goal);
  });

  it('holds continuation behind reconnect', async () => {
    act(() => { useEditorStore.setState({ document: createBlankDocument(8, 8, 'Photo') }); generalImageSessionSetup.set(setup); });
    const props = { ...base, openRequest: { id: 1, goal: 'Replace the logo' } };
    const { rerender } = render(<GeneralImageTaskEntry {...props} />);
    const host = await screen.findByTestId('task-host');
    fireEvent.click(screen.getByRole('button', { name: 'keep' }));
    act(() => setConnection({ phase: 'interrupted', worker: null, needsReconnect: true }));
    rerender(<GeneralImageTaskEntry {...props} continueRequest={{ id: 1, goal }} />);
    expect(host.closest('[hidden]')).not.toBeNull();
    expect(host.dataset.continueGoal).toBe('');
    expect(screen.getByText(SETUP_COPY.requestQuote(goal))).toBeTruthy();
    expect(hostMounts.count).toBe(1);
  });

  it('replaces the visible Host when continuation is declined', async () => {
    act(() => { useEditorStore.setState({ document: createBlankDocument(8, 8, 'Photo') }); generalImageSessionSetup.set(setup); });
    const props = { ...base, openRequest: { id: 1, goal: 'Replace the logo' } };
    const { rerender } = render(<GeneralImageTaskEntry {...props} />);
    await screen.findByTestId('task-host');
    fireEvent.click(screen.getByRole('button', { name: 'keep' }));
    rerender(<GeneralImageTaskEntry {...props} continueRequest={{ id: 1, goal }} />);
    fireEvent.click(screen.getByRole('button', { name: 'decline-continue' }));
    await waitFor(() => expect(hostMounts.count).toBe(2));
    const host = screen.getByTestId('task-host');
    expect(host.dataset.continueGoal).toBe('');
    expect(host.querySelector('textarea')!.value).toBe('Declined goal');
  });

  it('forwards onOpenEngineDoor to the task host so failure cards can open the Engine Door', async () => {
    const onOpenEngineDoor = vi.fn();
    render(<GeneralImageTaskEntry {...base} openRequest={{ id: 1, goal: 'Fix glare' }} onOpenEngineDoor={onOpenEngineDoor} />);
    const host = await screen.findByTestId('task-host');
    expect(host.dataset.hasOpenEngineDoor).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'open-engine-door' }));
    expect(onOpenEngineDoor).toHaveBeenCalledTimes(1);
  });
});
