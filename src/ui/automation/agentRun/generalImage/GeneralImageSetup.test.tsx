// @vitest-environment jsdom
import { chooseSelectOption } from '@/ui/automation/agentRun/chooseSelectOption';
import { ENGINE_CONNECTION_COPY } from './generalImageConnectionCopy';
import { createRef } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeAll, afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { DesktopEngineSetup, DesktopEngineState } from '@/lib/platform/host/desktopBridgeContract';
import { installPlatformHost, webPlatformHost, type PlatformEngineSection } from '@/lib/platform/host/platformHost';
import type { SetupProps } from './generalImageWorkspaceTypes';
import { ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { GeneralImageSetup } from './GeneralImageSetup';
import { ENGINE_DOOR_COPY as DOOR_COPY } from './engineDoorCopy';
import { engineDoorDisplayedCommand } from './engineDoorView';
import { DESKTOP_ENGINE_COPY } from './desktopEngineStart';
import { GENERAL_IMAGE_PROGRESS_COPY as PROGRESS_COPY, GENERAL_IMAGE_SETUP_COPY as COPY, generalImageRoutingSummary, generalImageWorkerSummary } from './generalImageSetupCopy';
import { GENERAL_IMAGE_COPY as SHARED_COPY } from './generalImageCopy';
import { generalImageConnection, generalImageSessionAddress } from './generalImageConnection';
import { generalImageSessionSetup } from './generalImageSessionSetup';
import { preloadEngineDoorBody } from '@/ui/automation/agentRun/generalImage/engineDoorSeat';

// The surfaces these tests read load behind lazy seats; fetch them first so they draw at once, as after Ask paints.
beforeAll(() => Promise.all([preloadEngineDoorBody()]));

const props = (): SetupProps => ({ mode: 'edit', goal: 'Replace the old sign.', onGoalChange: vi.fn(), pairingAddress: '', onPairingAddressChange: vi.fn(), onPair: vi.fn(), pairing: false, worker: null, assets: [], onCapture: vi.fn(), selectionChoice: 'editable', onSelectionChoiceChange: vi.fn(), capturedSelection: null, onAddFile: vi.fn(), onRemoveAsset: vi.fn(), loadingAsset: false, sharePreviews: false, onSharePreviewsChange: vi.fn(), allowImageServices: false, onAllowImageServicesChange: vi.fn(), maxModelCostMicros: 5_000_000, onMaxModelCostMicrosChange: vi.fn(), maxCostMicros: 0, onMaxCostMicrosChange: vi.fn(), costDisclosure: '$0.00 total image-service allowance.', pace: 'until-accepted', onPaceChange: vi.fn(), locked: false, goalInputRef: { current: null } });
const worker: GeneralImageWorkerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'routine-model', providerReady: true, modelRouting: { policyId: 'a'.repeat(64), plannerProvider: 'openai' as const, plannerAdapterRevision: 'openai-responses-v1' as const, routine: { model: 'routine-model', maxCostMicrosPerCall: 21_000 }, repair: { model: 'repair-model', maxCostMicrosPerCall: 210_000 }, critic: { model: 'critic-model', maxCostMicrosPerCall: 21_000 }, 'expert-critic': { model: 'expert-model', maxCostMicrosPerCall: 210_000 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64_000, maxOutputTokens: 8_192 }, imageService: null };
const serviceWorker: GeneralImageWorkerStatus = { ...worker, imageService: { provider: 'gemini', model: 'image-model', maxCostMicrosPerCall: 250_000, executionRevision: 'gemini-image-v1' } };
const source: GeneralImageAsset = { id: 'source', name: 'Original photo', role: 'source', width: 1, height: 1, rgbaBase64: 'AAAA/w==' };

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  installPlatformHost(webPlatformHost);
  generalImageSessionSetup.clear();
  generalImageConnection.paired(worker);
});

describe('GeneralImageSetup', () => {
  it.each([false, true])('reconnects without capturing or granting sharing when the previous engine is still listed: %s', async listed => {
    generalImageConnection.paired(serviceWorker);
    generalImageConnection.transportFailed();
    const input = { ...props(), pairingAddress: 'expired-address', worker: listed ? serviceWorker : null, sharePreviews: true, allowImageServices: true };
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    const connect = vi.spyOn(generalImageConnection, 'reconnect').mockImplementation(async () => {
      await pending;
      generalImageSessionSetup.offer('b'.repeat(64));
      generalImageConnection.paired(serviceWorker);
    });
    const rendered = render(<GeneralImageSetup {...input} />);
    const button = screen.getByRole('button', { name: COPY.engineReconnect });
    // A lost pairing is one Reconnect: no Terminal command beside it.
    expect(document.querySelector('[data-engine-command]')).toBeNull();
    expect(connect).not.toHaveBeenCalled();
    expect(input.onPair).not.toHaveBeenCalled();
    button.focus();
    fireEvent.click(button);
    if (listed) {
      expect(input.onPairingAddressChange).toHaveBeenCalledWith('');
      rendered.rerender(<GeneralImageSetup {...input} pairingAddress="" worker={null} />);
    }
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(button);
    expect(screen.getByText(DOOR_COPY.sentence.reconnecting)).toBeTruthy();
    await act(async () => finish());
    const address = generalImageSessionAddress()!;
    expect(input.onPairingAddressChange).toHaveBeenCalledWith(address);
    expect(input.onPair).not.toHaveBeenCalled();
    rendered.rerender(<GeneralImageSetup {...input} pairingAddress={address} worker={null} sharePreviews={false} allowImageServices={false} />);
    expect(input.onPair).toHaveBeenCalledOnce();
    expect(input.onSharePreviewsChange).toHaveBeenCalledWith(false);
    expect(input.onAllowImageServicesChange).toHaveBeenCalledWith(false, 'reconnect');
    expect(input.onMaxCostMicrosChange).toHaveBeenCalledWith(0);
    expect(input.onCapture).not.toHaveBeenCalled();
    expect(input.onGoalChange).not.toHaveBeenCalled();
    rendered.rerender(<GeneralImageSetup {...input} pairingAddress={address} sharePreviews={false} allowImageServices={false} worker={serviceWorker} />);
    expect(screen.getByRole('status').textContent).toBe(COPY.workerReady);
    expect(document.activeElement).toBe(screen.getByRole('status'));
    // Good news the header dot already gives: a quiet line with no rule under it. Every other state keeps the rule.
    expect(COPY.workerReady).toBe('Engine on.');
    expect(screen.getByRole('status').className).toContain('text-[11px] leading-4 text-secondary');
    expect(rendered.container.querySelector('[data-general-image-step="connect"]')!.className).toBe('grid gap-1');
    rendered.rerender(<GeneralImageSetup {...input} pairingAddress={address} sharePreviews={false} allowImageServices={false} worker={null} pairing />);
    expect(rendered.container.querySelector('[data-general-image-step="connect"]')!.className).toBe('grid gap-1 border-b border-border pb-3');
  });

  it('shows one engine line, the request with its attach row, a closed Limits row and the sharing sentence, with no numbered steps', () => {
    vi.spyOn(generalImageConnection, 'get').mockReturnValue({ phase: 'absent', worker: null });
    const input = props(); const rendered = render(<GeneralImageSetup {...input} assets={[source]} />);
    const steps = [...rendered.container.querySelectorAll('[data-general-image-step]')].map(step => step.getAttribute('data-general-image-step'));
    expect(steps).toEqual(['connect', 'request', 'share']);
    const closed = (selector: string) => { const element = rendered.container.querySelector<HTMLDetailsElement>(selector)!; expect(element.open).toBe(false); return element; };
    // The engine door: one sentence and the start command with its folder elided; the address is one closed step away.
    const status = rendered.container.querySelector('[data-general-image-engine-status]')!;
    expect(status.getAttribute('data-general-image-engine-status')).toBe('not-running');
    expect(status.textContent).toContain(DOOR_COPY.sentence.offBrowser);
    expect(status.querySelector('[data-engine-command]')?.textContent).toBe(engineDoorDisplayedCommand(ENGINE_CONNECTION_COPY.command));
    const address = closed('details[data-general-image-address="true"]');
    expect(address.querySelector('summary')?.textContent).toBe(DOOR_COPY.address);
    expect(address.contains(screen.getByLabelText(COPY.pairingAddress))).toBe(true);
    expect(address.contains(screen.getByRole('button', { name: COPY.checkWorker }))).toBe(true);
    // Change 3: the attach row is in the open; the selection opens from its own row, the limits from one closed row.
    const attach = rendered.container.querySelector('[data-general-image-attach="true"]')!;
    for (const control of [screen.getByRole('button', { name: COPY.useCurrentPhoto }), screen.getByLabelText(COPY.addReference), screen.getByLabelText(COPY.addMask)]) expect(attach.contains(control)).toBe(true);
    const area = closed('details[data-general-image-edit-area="true"]');
    expect(area.querySelector('summary')?.textContent).toBe(COPY.editArea(COPY.selectionEditable));
    for (const control of [screen.getByRole('radio', { name: COPY.selectionProtected }), screen.getByText(COPY.maskMeaning)]) expect(area.contains(control)).toBe(true);
    const limits = closed('details[data-general-image-limits="true"]');
    expect(limits.querySelector('summary')?.textContent).toBe(`${COPY.limits}${COPY.limitsSummary('$5.00', SHARED_COPY.paceUntilAccepted)}`);
    for (const control of [screen.getByRole('spinbutton', { name: COPY.maximumModelCost }), screen.getByRole('combobox', { name: PROGRESS_COPY.pace })]) expect(limits.contains(control)).toBe(true);
    // The closed rows are one kind of thing and look it: a hairline above and quiet grey 12 px words.
    expect(limits.className).toBe('border-t border-border');
    expect(limits.querySelector('summary')!.className).toContain('inline-flex min-h-7 cursor-pointer items-center rounded px-2 text-[12px] text-secondary');
    // Change 4: one sentence and one toggle in the open, the full wording one step away.
    const share = rendered.container.querySelector<HTMLElement>('[data-general-image-step="share"]')!;
    expect(within(share).getByText(COPY.sharingSummary(null))).toBeTruthy();
    expect(screen.getByLabelText(COPY.previews).closest('details')).toBeNull();
    const shared = closed('details[data-general-image-shared="true"]');
    expect(shared.querySelector('summary')?.textContent).toBe(COPY.whatIsShared);
    for (const control of [screen.getByText(COPY.modelSharing), screen.getByText(COPY.previewsMeaning), screen.getByText(COPY.imageServicesMeaning)]) expect(shared.contains(control)).toBe(true);
    expect(rendered.container.querySelector('[data-general-image-more-setup]')).toBeNull();
    expect(screen.queryByText(COPY.noPhoto)).toBeNull();
    expect(screen.queryByText(/^Step \d/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.useCurrentPhoto })); expect(input.onCapture).toHaveBeenCalledTimes(1); fireEvent.click(screen.getByRole('button', { name: COPY.remove })); expect(input.onRemoveAsset).toHaveBeenCalledWith(source.id); });
  it('says nothing about a missing photo and keeps one capture control, which never starts anything', () => { const input = props(); render(<GeneralImageSetup {...input} />); expect(screen.queryByText(COPY.noPhoto)).toBeNull(); expect(screen.getAllByRole('button', { name: COPY.useCurrentPhoto })).toHaveLength(1); });
  it('states every sharing fact once, under What leaves this device, and names the recipient in the open sentence once connected', () => {
    const rendered = render(<GeneralImageSetup {...props()} worker={worker} />);
    const shared = rendered.container.querySelector<HTMLDetailsElement>('details[data-general-image-shared="true"]')!;
    for (const fact of [generalImageWorkerSummary(worker), COPY.noSharing, COPY.modelSharing, generalImageRoutingSummary(worker)!, COPY.previewsMeaning, COPY.imageServicesMeaning]) {
      const found = screen.getAllByText(fact);
      expect(found).toHaveLength(1);
      expect(shared.contains(found[0]!)).toBe(true);
    }
    expect(screen.getByText(COPY.sharingSummary('openai / routine-model'))).toBeTruthy();
    expect(rendered.container.querySelector('[data-general-image-engine-status]')?.getAttribute('data-general-image-engine-status')).toBe('connected');
    expect(screen.getByText(COPY.workerReady)).toBeTruthy();
  });
  it('says the engine is being connected while it is checked', () => { const rendered = render(<GeneralImageSetup {...props()} pairing />); expect(rendered.container.querySelector('[data-general-image-engine-status]')?.getAttribute('data-general-image-engine-status')).toBe('connecting'); expect(screen.getByText(COPY.engineConnecting)).toBeTruthy(); });
  it('opens the engine address when the panel asks for it', () => { const rendered = render(<GeneralImageSetup {...props()} addressOpen />); expect(rendered.container.querySelector<HTMLDetailsElement>('details[data-general-image-address="true"]')!.open).toBe(true); });
  it('shows a request from Ask as its words, with no second box until Change Request opens it', async () => {
    const goalInputRef = createRef<HTMLTextAreaElement>(); const input = { ...props(), goalInputRef }; const capability = { modelId: 'sam3.1-multiplex', checkpointSha256: 'a'.repeat(64), scoreModes: [{ promptKind: 'geometric' as const, scoreKind: 'predicted-iou' as const }] };
    const rendered = render(<GeneralImageSetup {...input} requestFromAsk regionCapabilities={[capability]} />);
    expect(screen.getByText(COPY.requestQuote(input.goal))).toBeTruthy();
    expect(screen.getByLabelText(COPY.goal).closest('[hidden]')).not.toBeNull();
    expect(screen.queryByRole('textbox', { name: COPY.goal })).toBeNull();
    // MAGIC1 E5: the `hidden` attribute alone loses to the `grid` utility in a real stylesheet, which showed Ask's
    // words twice; the hidden box carries the `hidden` utility and not `grid`, and gets `grid` back once opened.
    const box = screen.getByLabelText(COPY.goal).closest('label')!;
    expect(box.classList.contains('hidden')).toBe(true);
    expect(box.classList.contains('grid')).toBe(false);
    expect(screen.queryByRole('button', { name: COPY.selectiveLight })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.changeRequest }));
    expect(screen.getByRole('textbox', { name: COPY.goal })).toBeTruthy();
    expect(document.activeElement).toBe(goalInputRef.current);
    expect(screen.getByLabelText(COPY.goal).closest('label')!.classList.contains('grid')).toBe(true);
    expect(screen.getByLabelText(COPY.goal).closest('label')!.classList.contains('hidden')).toBe(false);
    expect(screen.queryByText(COPY.requestQuote(input.goal))).toBeNull();
    // UX10 B3: the box holds Ask's words, so the starters (which would replace them) stay hidden.
    expect(screen.queryByRole('button', { name: COPY.selectiveLight })).toBeNull();
    // An emptied request keeps its box: typing again never folds it back into words.
    rendered.rerender(<GeneralImageSetup {...input} goal="" requestFromAsk regionCapabilities={[capability]} />);
    expect(screen.getByRole('button', { name: COPY.selectiveLight })).toBeTruthy();
    rendered.rerender(<GeneralImageSetup {...input} goal="N" requestFromAsk />);
    expect(screen.getByRole('textbox', { name: COPY.goal })).toBeTruthy();
  });
  it('folds references, the mask and the edit area into one closed More options after the sharing choices once Ask\'s request and the photo are in', () => {
    const rendered = render(<GeneralImageSetup {...props()} requestFromAsk assets={[source]} worker={serviceWorker} />);
    const share = rendered.container.querySelector<HTMLElement>('[data-general-image-step="share"]')!;
    const more = [...share.querySelectorAll('details')].find(details => details.querySelector(':scope > summary')?.textContent === COPY.moreOptions)!;
    expect(more.open).toBe(false);
    for (const control of [screen.getByLabelText(COPY.addReference), screen.getByLabelText(COPY.addMask), rendered.container.querySelector('details[data-general-image-edit-area="true"]')!]) expect(more.contains(control)).toBe(true);
    expect(rendered.container.querySelector('[data-general-image-attach="true"]')!.contains(screen.getByRole('button', { name: COPY.useCurrentPhoto }))).toBe(true);
    // Order in the open: the quoted request, the sharing sentence, both choices, then More options, then What leaves this device.
    const order = [screen.getByText(COPY.requestQuote(props().goal)), screen.getByText(COPY.sharingSummary('openai / routine-model')), screen.getByLabelText(COPY.previews), screen.getByLabelText(COPY.imageServiceConsent), more, rendered.container.querySelector('details[data-general-image-shared="true"]')!];
    for (let index = 1; index < order.length; index += 1) expect(order[index - 1]!.compareDocumentPosition(order[index]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByLabelText(COPY.previews).closest('details')).toBeNull();
    expect(screen.getByLabelText(COPY.imageServiceConsent).closest('details')).toBeNull();
  });
  it('keeps the attach row and edit area in the open until both Ask\'s request and the photo are in', () => {
    render(<GeneralImageSetup {...props()} requestFromAsk />);
    expect(screen.queryByText(COPY.moreOptions)).toBeNull();
    expect(document.querySelector('[data-general-image-attach="true"]')!.contains(screen.getByLabelText(COPY.addReference))).toBe(true);
  });
  it('keeps the request box when the request did not come from Ask, or came empty', () => {
    const first = render(<GeneralImageSetup {...props()} />); expect(screen.getByRole('textbox', { name: COPY.goal })).toBeTruthy(); first.unmount();
    render(<GeneralImageSetup {...props()} goal="" requestFromAsk />); expect(screen.getByRole('textbox', { name: COPY.goal })).toBeTruthy(); expect(screen.queryByRole('button', { name: COPY.changeRequest })).toBeNull();
  });
  it('sums up a started request on one line, without the engine’s raw identifiers', () => {
    const { rerender } = render(<GeneralImageSetup {...props()} mode="summary" locked />);
    const summary = screen.getByRole('region', { name: COPY.summary });
    expect(within(summary).getByText(/^Spending limit: \$5\.00 · Previews off · Image service off$/)).toBeTruthy();
    rerender(<GeneralImageSetup {...props()} sharePreviews allowImageServices mode="summary" locked />);
    expect(within(summary).getByText(/^Spending limit: \$5\.00 · Previews shared · Image service on$/)).toBeTruthy();
    expect(summary.textContent).not.toContain('worker');
  });
  it('shows the captured source as the intake hero and keeps the expanded summary locked', () => { render(<GeneralImageSetup {...props()} assets={[source]} mode="summary" locked />); expect(screen.getByText(COPY.summary)).toBeTruthy(); expect(screen.queryByRole('region', { name: COPY.photoAndAssets })).toBeNull(); fireEvent.click(screen.getByRole('button', { name: COPY.showSetup })); expect(screen.getByText(/Original photo/)).toBeTruthy(); expect(screen.getByLabelText(COPY.goal).hasAttribute('disabled')).toBe(true); expect(screen.getByRole('combobox', { name: PROGRESS_COPY.pace }).getAttribute('aria-disabled')).toBe('true'); expect(screen.getByRole('button', { name: COPY.remove }).hasAttribute('disabled')).toBe(true); expect(screen.queryByRole('button', { name: COPY.useCurrentPhoto })).toBeNull(); });
  it('collapses automatically when an editable setup becomes a running summary', () => { const rendered = render(<GeneralImageSetup {...props()} />); expect(screen.getByRole('region', { name: COPY.photoAndAssets })).toBeTruthy(); rendered.rerender(<GeneralImageSetup {...props()} mode="summary" />); expect(screen.queryByRole('region', { name: COPY.photoAndAssets })).toBeNull(); });
  it('explains the protection mask with the edit area before capture and after a source is selected', () => {
    const rendered = render(<GeneralImageSetup {...props()} />);
    const area = () => rendered.container.querySelector('details[data-general-image-edit-area="true"]')!;
    expect(area().contains(screen.getByText(COPY.maskMeaning, { exact: false }))).toBe(true);
    rendered.rerender(<GeneralImageSetup {...props()} assets={[source]} />);
    expect(area().contains(screen.getByText(COPY.maskMeaning, { exact: false }))).toBe(true);
  });
  it('captures the configured selection boundary with the current photo', () => { const input = props(); render(<GeneralImageSetup {...input} selectionChoice="protected" />); expect(screen.getByRole('radio', { name: COPY.selectionProtected }).hasAttribute('checked')).toBe(true); fireEvent.click(screen.getByRole('button', { name: COPY.useCurrentPhoto })); expect(input.onCapture).toHaveBeenCalledWith('protected'); });
  it('offers practical region starters only when the paired worker reports region support', () => {
    const input = { ...props(), goal: '' }; const capability = { modelId: 'sam3.1-multiplex', checkpointSha256: 'a'.repeat(64), scoreModes: [{ promptKind: 'geometric' as const, scoreKind: 'predicted-iou' as const }, { promptKind: 'text' as const, scoreKind: 'detector-confidence' as const }] };
    const rendered = render(<GeneralImageSetup {...input} regionCapabilities={[capability]} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.selectiveLight }));
    expect(input.onGoalChange).toHaveBeenCalledWith(COPY.selectiveLight);
    expect(screen.getByRole('button', { name: COPY.allMatchingObjects })).toBeTruthy();
    rendered.rerender(<GeneralImageSetup {...input} />);
    expect(screen.queryByRole('region', { name: COPY.regionStarters })).toBeNull();
  });
  it('shows the region starters only while the request box is empty (UX10 B3)', () => {
    const capability = { modelId: 'sam3.1-multiplex', checkpointSha256: 'a'.repeat(64), scoreModes: [{ promptKind: 'geometric' as const, scoreKind: 'predicted-iou' as const }] };
    const rendered = render(<GeneralImageSetup {...props()} goal="" regionCapabilities={[capability]} />);
    expect(screen.getByRole('region', { name: COPY.regionStarters })).toBeTruthy();
    for (const goal of ['Brighten the sky', '  x  ']) {
      rendered.rerender(<GeneralImageSetup {...props()} goal={goal} regionCapabilities={[capability]} />);
      expect(screen.queryByRole('region', { name: COPY.regionStarters })).toBeNull();
      expect(screen.queryByRole('button', { name: COPY.selectiveLight })).toBeNull();
    }
    rendered.rerender(<GeneralImageSetup {...props()} goal="   " regionCapabilities={[capability]} />);
    expect(screen.getByRole('region', { name: COPY.regionStarters })).toBeTruthy();
  });
  it('forwards disclosure and cost changes through owned callbacks', () => { const input = props(); render(<GeneralImageSetup {...input} worker={serviceWorker} />); fireEvent.click(screen.getByLabelText(COPY.previews)); expect(input.onSharePreviewsChange).toHaveBeenCalledWith(true); fireEvent.click(screen.getByLabelText(COPY.imageServiceConsent)); expect(input.onAllowImageServicesChange).toHaveBeenCalledWith(true); });
  it('gives the image-service cost its exact label and visible description in editable setup', () => { const input = props(); render(<GeneralImageSetup {...input} worker={serviceWorker} allowImageServices />); const cost = screen.getByRole('spinbutton', { name: COPY.maximumCost }); const disclosureId = cost.getAttribute('aria-describedby'); expect(disclosureId).toBeTruthy(); expect(document.getElementById(disclosureId ?? '')?.textContent).toBe(input.costDisclosure); });
  it('retains the exact image-service cost label and description in expanded locked setup', () => { const input = props(); render(<GeneralImageSetup {...input} allowImageServices mode="summary" locked />); fireEvent.click(screen.getByRole('button', { name: COPY.showSetup })); const cost = screen.getByRole('spinbutton', { name: COPY.maximumCost }); const disclosureId = cost.getAttribute('aria-describedby'); expect(disclosureId).toBeTruthy(); expect(document.getElementById(disclosureId ?? '')?.textContent).toBe(input.costDisclosure); expect(cost.hasAttribute('disabled')).toBe(true); });
  it('discloses both routed models and edits a separate assignment model allowance before Start', () => {
    const input = props();
    render(<GeneralImageSetup {...input} worker={serviceWorker} allowImageServices />);
    expect(screen.getByText(generalImageRoutingSummary(worker)!)).toBeTruthy();
    const modelCost = screen.getByRole('spinbutton', { name: COPY.maximumModelCost }) as HTMLInputElement;
    expect(modelCost.value).toBe('5');
    expect(document.getElementById(modelCost.getAttribute('aria-describedby') ?? '')?.textContent).toBe(COPY.modelCostMeaning);
    fireEvent.change(modelCost, { target: { value: '3.25' } });
    expect(input.onMaxModelCostMicrosChange).toHaveBeenCalledWith(3_250_000);
    expect(input.onMaxCostMicrosChange).not.toHaveBeenCalled();
    expect(screen.getByRole('spinbutton', { name: COPY.maximumCost })).toBeTruthy();
  });
  it('retains the model allowance and routing in a locked task summary', () => {
    render(<GeneralImageSetup {...props()} worker={worker} mode="summary" locked />);
    expect(screen.getByText(text => text.startsWith(`${COPY.modelAllowance('$5.00')} · `))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.showSetup }));
    expect(screen.getByText(generalImageRoutingSummary(worker)!)).toBeTruthy();
    expect(screen.getByRole('spinbutton', { name: COPY.maximumModelCost }).hasAttribute('disabled')).toBe(true);
  });
  it('offers every bounded task pace before start and explains the selected choice', () => { const input = props(); render(<GeneralImageSetup {...input} />); const select = screen.getByRole('combobox', { name: PROGRESS_COPY.pace }); chooseSelectOption(select, SHARED_COPY.paceUntilComplete); expect(input.onPaceChange).toHaveBeenCalledWith('until-complete'); expect(screen.getByText(PROGRESS_COPY.paceUntilAcceptedMeaning)).toBeTruthy(); });
  describe('the image-service choice (GIA-ASK decision 1)', () => {
    it('offers no image-service choice when the worker offers no service', () => {
      const rendered = render(<GeneralImageSetup {...props()} worker={worker} />);
      const share = rendered.container.querySelector<HTMLElement>('[data-general-image-step="share"]')!;
      expect(share.querySelector('[data-general-image-image-service]')).toBeNull();
      expect(screen.queryByLabelText(COPY.imageServiceConsent)).toBeNull();
      const shared = rendered.container.querySelector<HTMLDetailsElement>('details[data-general-image-shared="true"]')!;
      expect(shared.open).toBe(false);
      expect(within(shared).queryByLabelText(COPY.imageServices)).toBeNull();
    });

    it('puts one plainly worded choice beside the previews choice, naming the service, with its full meaning under What leaves this device', () => {
      const input = props();
      const rendered = render(<GeneralImageSetup {...input} worker={serviceWorker} />);
      const share = rendered.container.querySelector<HTMLElement>('[data-general-image-step="share"]')!;
      const consent = screen.getByRole('checkbox', { name: COPY.imageServiceConsent }) as HTMLInputElement;
      expect(share.contains(consent)).toBe(true);
      expect(consent.checked).toBe(false);
      expect(within(share).queryByText(COPY.imageServiceConsentMeaning('gemini / image-model'))).toBeNull();
      // One control, one state: the older checkbox is gone, its long text is not.
      expect(screen.getAllByRole('checkbox').filter(box => box.getAttribute('aria-label') === COPY.imageServices)).toHaveLength(0);
      const shared = rendered.container.querySelector<HTMLDetailsElement>('details[data-general-image-shared="true"]')!;
      expect(shared.contains(screen.getByText(COPY.imageServicesMeaning))).toBe(true);
      expect(shared.contains(consent)).toBe(false);
      // The limit appears beside the choice only once it is ticked.
      expect(screen.queryByRole('spinbutton', { name: COPY.maximumCost })).toBeNull();
      fireEvent.click(consent);
      expect(input.onAllowImageServicesChange).toHaveBeenCalledWith(true);
    });

    it('shows the limit with the existing allowance disclosure in What leaves this device once allowed', () => {
      const input = props();
      const rendered = render(<GeneralImageSetup {...input} worker={serviceWorker} allowImageServices maxCostMicros={1_000_000} />);
      const share = rendered.container.querySelector<HTMLElement>('[data-general-image-step="share"]')!;
      const cost = screen.getByRole('spinbutton', { name: COPY.maximumCost }) as HTMLInputElement;
      expect(share.contains(cost)).toBe(true);
      expect(within(share).getByText(COPY.imageServiceConsentMeaning('gemini / image-model'))).toBeTruthy();
      expect(cost.value).toBe('1');
      expect(cost.min).toBe('0.25');
      expect(document.getElementById(cost.getAttribute('aria-describedby') ?? '')?.textContent).toBe(input.costDisclosure);
      fireEvent.change(cost, { target: { value: '2.5' } });
      expect(input.onMaxCostMicrosChange).toHaveBeenCalledWith(2_500_000);
      fireEvent.change(cost, { target: { value: '-3' } });
      expect(input.onMaxCostMicrosChange).toHaveBeenLastCalledWith(0);
    });

    it('sets the allowance control minimum to the service hold and offers a raise fix when below hold', () => {
      const input = props();
      const highHoldWorker: GeneralImageWorkerStatus = {
        ...worker,
        imageService: { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 1_500_000, executionRevision: 'rev-1' },
      };
      render(<GeneralImageSetup {...input} worker={highHoldWorker} allowImageServices maxCostMicros={1_000_000} />);
      const cost = screen.getByRole('spinbutton', { name: COPY.maximumCost }) as HTMLInputElement;
      expect(cost.min).toBe('1.5');
      expect(cost.getAttribute('aria-invalid')).toBe('true');
      fireEvent.click(screen.getByRole('button', { name: COPY.raiseLimitTo('$1.50') }));
      expect(input.onMaxCostMicrosChange).toHaveBeenCalledWith(1_500_000);
    });

    it('keeps the same label in the locked task record', () => {
      render(<GeneralImageSetup {...props()} worker={serviceWorker} allowImageServices mode="summary" locked />);
      fireEvent.click(screen.getByRole('button', { name: COPY.showSetup }));
      expect((screen.getByRole('checkbox', { name: COPY.imageServiceConsent }) as HTMLInputElement).disabled).toBe(true);
    });
  });
});

it('names missing model setup independently of engine reachability', () => {
  const rendered = render(<GeneralImageSetup {...props()} worker={{ ...worker, providerReady: false }} />);
  expect(rendered.container.querySelector('[data-general-image-engine-status]')?.getAttribute('data-general-image-engine-status')).toBe('model-missing');
  expect(rendered.container.querySelector('[data-general-image-engine-status]')?.textContent).toContain(ENGINE_CONNECTION_COPY.modelMissing);
  expect(screen.queryByText(COPY.workerUnavailable)).toBeNull();
});
it('labels the replay engine explicitly in setup, even without a configured model', () => {
  render(<GeneralImageSetup {...props()} worker={{ ...worker, workerId: 'replay-engine', providerReady: false }} />);
  expect(screen.getAllByText(ENGINE_CONNECTION_COPY.replay).length).toBeGreaterThan(0);
  expect(screen.queryByText(ENGINE_CONNECTION_COPY.modelMissing, { exact: false })).toBeNull();
});

it.each(['edit', 'summary'] as const)('keeps the request accessible name independent of its content (%s)', mode => {
  render(<GeneralImageSetup {...props()} mode={mode} />);
  if (mode === 'summary') fireEvent.click(screen.getByRole('button', { name: COPY.showSetup }));
  const box = screen.getByRole('textbox', { name: COPY.goal });
  expect(box.getAttribute('aria-label')).toBe(COPY.goal);
});

const DESKTOP_SETUP: DesktopEngineSetup = {
  runtime: 'bundled', sandbox: 'ready', nativeModels: 'not-configured',
  planner: { chosen: 'claude-cli', choices: ['claude-cli'] }, keyUse: { openai: false, gemini: false },
};

function fakeDesktopEngine(status: DesktopEngineState, start: DesktopEngineState = 'starting', setup: DesktopEngineSetup = DESKTOP_SETUP) {
  let emit = null as ((value: { state: DesktopEngineState }) => void) | null;
  const token = 'c'.repeat(64);
  const engine = {
    status: vi.fn(async () => ({ ok: true as const, value: { state: status } })),
    start: vi.fn(async () => ({ ok: true as const, value: { state: start } })),
    stop: vi.fn(async () => ({ ok: true as const, value: { state: 'stopped' as const } })),
    pairing: vi.fn(async () => ({ ok: true as const, value: { token } })),
    onChanged: vi.fn((listener: (value: { state: DesktopEngineState }) => void) => { emit = listener; return () => { emit = null; }; }),
    setup: vi.fn(async () => ({ ok: true as const, value: setup })),
    configure: vi.fn(async () => ({ ok: true as const, value: setup })),
    startSandbox: vi.fn(async () => ({ ok: true as const, value: setup })),
  } satisfies PlatformEngineSection;
  return {
    token,
    engine,
    emit: (state: DesktopEngineState) => act(async () => { emit?.({ state }); await new Promise(resolve => setTimeout(resolve, 0)); }),
  };
}

describe('GeneralImageSetup on desktop', () => {
  it('hides npm/Terminal text, shows Turn On Image Engine, and tucks Image Engine address behind a closed Advanced disclosure even when addressOpen is requested', async () => {
    const fake = fakeDesktopEngine('stopped');
    installPlatformHost({ ...webPlatformHost, engine: fake.engine });
    const discover = vi.spyOn(generalImageConnection, 'discover').mockResolvedValue();
    vi.spyOn(generalImageConnection, 'get').mockReturnValue({ phase: 'absent', worker: null });
    const input = props();
    const rendered = render(<GeneralImageSetup {...input} addressOpen />);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });

    const connect = rendered.container.querySelector<HTMLElement>('[data-general-image-step="connect"]')!;
    expect(connect.textContent).toContain(DOOR_COPY.about);
    expect(connect.textContent).not.toMatch(/\bnpm\b|Terminal/i);
    expect(fake.engine.start).not.toHaveBeenCalled();
    expect(fake.engine.stop).not.toHaveBeenCalled();

    const address = connect.querySelector<HTMLDetailsElement>('details[data-general-image-address="true"]')!;
    expect(address.open).toBe(false);
    expect(address.querySelector('summary')?.textContent).toBe('Advanced');
    expect(address.contains(screen.getByLabelText(COPY.pairingAddress))).toBe(true);

    const startButton = screen.getByRole('button', { name: DESKTOP_ENGINE_COPY.start });
    await act(async () => { fireEvent.click(startButton); });
    expect(fake.engine.start).toHaveBeenCalledTimes(1);
    expect(screen.getByText(DESKTOP_ENGINE_COPY.starting)).toBeTruthy();
    expect(rendered.container.querySelector('[data-general-image-reconnect]')).toBeNull();

    await fake.emit('running');
    expect(fake.engine.pairing).toHaveBeenCalledTimes(1);
    expect(discover).toHaveBeenCalled();
    const expectedAddress = generalImageSessionAddress()!;
    expect(expectedAddress).toContain(fake.token);
    expect(input.onPairingAddressChange).toHaveBeenCalledWith(expectedAddress);
    expect(input.onPair).not.toHaveBeenCalled();

    rendered.rerender(<GeneralImageSetup {...input} addressOpen pairingAddress={expectedAddress} />);
    expect(input.onPair).toHaveBeenCalledTimes(1);
    expect(rendered.container.querySelector('[data-general-image-reconnect]')).toBeNull();
  });

  it('shows the desktop missing-engine message and Turn On Image Engine without npm when engine is not-configured', async () => {
    const fake = fakeDesktopEngine('not-configured');
    installPlatformHost({ ...webPlatformHost, engine: fake.engine });
    vi.spyOn(generalImageConnection, 'get').mockReturnValue({ phase: 'absent', worker: null });
    const rendered = render(<GeneralImageSetup {...props()} />);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });

    const connect = rendered.container.querySelector<HTMLElement>('[data-general-image-step="connect"]')!;
    expect(connect.textContent).toContain(DESKTOP_ENGINE_COPY['not-configured']);
    expect(screen.getByRole('button', { name: DESKTOP_ENGINE_COPY.start })).toBeTruthy();
    expect(connect.textContent).not.toMatch(/\bnpm\b|Terminal/i);
  });

  it('falls back to Restart GIMPshop to start it on a desktop host without an engine supervisor', () => {
    installPlatformHost({ ...webPlatformHost, files: { dragOut: vi.fn(), takeOpened: vi.fn(), reveal: vi.fn(), onOpened: vi.fn(() => () => undefined) } });
    vi.spyOn(generalImageConnection, 'get').mockReturnValue({ phase: 'absent', worker: null });
    const rendered = render(<GeneralImageSetup {...props()} addressOpen />);
    const connect = rendered.container.querySelector<HTMLElement>('[data-general-image-step="connect"]')!;
    expect(connect.textContent).toContain('The image engine isn’t running.');
    expect(connect.textContent).toContain('Restart GIMPshop to start it.');
    expect(connect.textContent).not.toMatch(/\bnpm\b|Terminal/i);
    expect(screen.queryByRole('button', { name: DESKTOP_ENGINE_COPY.start })).toBeNull();
    const address = connect.querySelector<HTMLDetailsElement>('details[data-general-image-address="true"]')!;
    expect(address.open).toBe(false);
    expect(address.querySelector('summary')?.textContent).toBe('Advanced');
  });

  it('fills only Reconnect while the connection is lost, and Use Current Photo once it is back', () => {
    generalImageConnection.paired(serviceWorker);
    generalImageConnection.transportFailed();
    const lost = render(<GeneralImageSetup {...props()} />);
    const filled = () => [...lost.container.querySelectorAll('button')].filter(button => button.classList.contains(ASK_PRIMARY_CLASS.split(' ').find(token => token.startsWith('bg-'))!)).map(button => button.textContent);
    expect(filled()).toEqual([COPY.engineReconnect]);
    act(() => generalImageConnection.paired(serviceWorker));
    lost.rerender(<GeneralImageSetup {...props()} worker={serviceWorker} />);
    expect(filled()).toEqual([COPY.useCurrentPhoto]);
  });

  it('hides npm and Terminal in the reconnect state on desktop', () => {
    const fake = fakeDesktopEngine('stopped');
    installPlatformHost({ ...webPlatformHost, engine: fake.engine });
    generalImageConnection.paired(serviceWorker);
    generalImageConnection.transportFailed();
    const rendered = render(<GeneralImageSetup {...props()} />);
    const reconnect = rendered.container.querySelector<HTMLElement>('[data-general-image-reconnect]')!;
    expect(reconnect.textContent).not.toMatch(/\bnpm\b|Terminal/i);
    expect(screen.getByRole('button', { name: COPY.engineReconnect })).toBeTruthy();
  });

  it('tucks Image Engine address behind a closed Advanced disclosure in expanded summary mode on desktop', () => {
    const fake = fakeDesktopEngine('stopped');
    installPlatformHost({ ...webPlatformHost, engine: fake.engine });
    const rendered = render(<GeneralImageSetup {...props()} worker={worker} mode="summary" locked />);
    fireEvent.click(screen.getByRole('button', { name: COPY.showSetup }));
    const address = rendered.container.querySelector<HTMLDetailsElement>('details[data-general-image-address="true"]')!;
    expect(address.open).toBe(false);
    expect(address.querySelector('summary')?.textContent).toBe('Advanced');
    expect(address.contains(screen.getByLabelText(COPY.pairingAddress))).toBe(true);
  });

  it('says the engine is running and offers Connect (not not-running) when the desktop engine is already running unpaired', async () => {
    const fake = fakeDesktopEngine('running');
    installPlatformHost({ ...webPlatformHost, engine: fake.engine });
    vi.spyOn(generalImageConnection, 'get').mockReturnValue({ phase: 'absent', worker: null });
    const rendered = render(<GeneralImageSetup {...props()} />);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    const connect = rendered.container.querySelector<HTMLElement>('[data-general-image-step="connect"]')!;
    expect(connect.textContent).toContain(DESKTOP_ENGINE_COPY.running);
    expect(connect.textContent).not.toContain('The image engine isn’t running.');
    expect(connect.textContent).not.toMatch(/\bnpm\b|Terminal/i);
    expect(connect.querySelector('[data-engine-door-action="start-engine"]')?.textContent).toBe(DESKTOP_ENGINE_COPY.connect);
  });

  it('uses desktop 28 px height rhythm on buttons and disclosures instead of bare min-h-11', () => {
    vi.spyOn(generalImageConnection, 'get').mockReturnValue({ phase: 'absent', worker: null });
    const rendered = render(<GeneralImageSetup {...props()} assets={[source]} />);
    const controls = [...rendered.container.querySelectorAll<HTMLElement>('button, summary')];
    expect(controls.length).toBeGreaterThan(0);
    for (const control of controls) {
      const tokens = control.className.split(/\s+/);
      expect(tokens).not.toContain('min-h-11');
      expect(tokens).not.toContain('h-11');
      if (!control.closest('[data-engine-door]')) {
        expect(tokens.some(token => token === 'min-h-7' || token === 'min-h-8')).toBe(true);
      }
    }
  });
});
