// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { SetupProps } from './generalImageWorkspaceTypes';
import { GeneralImageSetup } from './GeneralImageSetup';
import { GENERAL_IMAGE_PROGRESS_COPY as PROGRESS_COPY, GENERAL_IMAGE_SETUP_COPY as COPY, generalImageRoutingSummary } from './generalImageSetupCopy';

const props = (): SetupProps => ({ mode: 'edit', goal: 'Replace the old sign.', onGoalChange: vi.fn(), pairingAddress: '', onPairingAddressChange: vi.fn(), onPair: vi.fn(), pairing: false, worker: null, assets: [], onCapture: vi.fn(), selectionChoice: 'editable', onSelectionChoiceChange: vi.fn(), capturedSelection: null, onAddFile: vi.fn(), onRemoveAsset: vi.fn(), loadingAsset: false, sharePreviews: false, onSharePreviewsChange: vi.fn(), allowImageServices: false, onAllowImageServicesChange: vi.fn(), maxModelCostMicros: 5_000_000, onMaxModelCostMicrosChange: vi.fn(), maxCostMicros: 0, onMaxCostMicrosChange: vi.fn(), costDisclosure: '$0.00 total image-service allowance.', pace: 'until-accepted', onPaceChange: vi.fn(), locked: false, goalInputRef: { current: null } });
const worker: GeneralImageWorkerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'routine-model', providerReady: true, modelRouting: { policyId: 'a'.repeat(64), plannerProvider: 'openai' as const, plannerAdapterRevision: 'openai-responses-v1' as const, routine: { model: 'routine-model', maxCostMicrosPerCall: 21_000 }, repair: { model: 'repair-model', maxCostMicrosPerCall: 210_000 }, critic: { model: 'critic-model', maxCostMicrosPerCall: 21_000 }, 'expert-critic': { model: 'expert-model', maxCostMicrosPerCall: 210_000 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64_000, maxOutputTokens: 8_192 }, imageService: null };
const serviceWorker: GeneralImageWorkerStatus = { ...worker, imageService: { provider: 'gemini', model: 'image-model', maxCostMicrosPerCall: 250_000, executionRevision: 'gemini-image-v1' } };
const source: GeneralImageAsset = { id: 'source', name: 'Original photo', role: 'source', width: 1, height: 1, rgbaBase64: 'AAAA/w==' };

afterEach(cleanup);

describe('GeneralImageSetup', () => {
  it('orders the editable form as connect, request, what is shared, with the rest in one closed disclosure and no numbered steps', () => { const input = props(); const rendered = render(<GeneralImageSetup {...input} assets={[source]} />);
    const steps = [...rendered.container.querySelectorAll('[data-general-image-step]')].map(step => step.getAttribute('data-general-image-step'));
    expect(steps).toEqual(['connect', 'request', 'share']);
    const more = rendered.container.querySelector<HTMLDetailsElement>('details[data-general-image-more-setup="true"]')!;
    expect(more.open).toBe(false);
    // Connecting, the request, the photo, the sharing choice and the spending limit are in the open.
    for (const control of [screen.getByLabelText(COPY.pairingAddress), screen.getByLabelText(COPY.goal), screen.getByRole('button', { name: COPY.useCurrentPhoto }), screen.getByLabelText(COPY.previews), screen.getByLabelText(COPY.maximumModelCost)]) expect(more.contains(control)).toBe(false);
    expect(screen.getByText(COPY.sharingShort)).toBeTruthy();
    // The full disclosure and the less common choices are one step away, not gone.
    for (const control of [screen.getByText(COPY.modelSharing), screen.getByLabelText(COPY.imageServices), screen.getByRole('radio', { name: COPY.selectionProtected }), screen.getByText(COPY.addMask)]) expect(more.contains(control)).toBe(true);
    expect(screen.getByRole('region', { name: COPY.photoAndAssets })).toBeTruthy(); fireEvent.click(screen.getByRole('button', { name: COPY.useCurrentPhoto })); expect(input.onCapture).toHaveBeenCalledTimes(1); fireEvent.click(screen.getByRole('button', { name: COPY.remove })); expect(input.onRemoveAsset).toHaveBeenCalledWith(source.id); expect(screen.getByLabelText(COPY.pairingAddress)).toBeTruthy(); expect(screen.getByText(COPY.modelSharing)).toBeTruthy(); expect(screen.queryByText(/^Step \d/)).toBeNull(); });
  it('shows the captured source as the intake hero and keeps the expanded summary locked', () => { render(<GeneralImageSetup {...props()} assets={[source]} mode="summary" locked />); expect(screen.getByText(COPY.summary)).toBeTruthy(); expect(screen.queryByRole('region', { name: COPY.photoAndAssets })).toBeNull(); fireEvent.click(screen.getByRole('button', { name: COPY.showSetup })); expect(screen.getByText(/Original photo/)).toBeTruthy(); expect(screen.getByLabelText(COPY.goal).hasAttribute('disabled')).toBe(true); expect(screen.getByRole('combobox', { name: PROGRESS_COPY.pace }).hasAttribute('disabled')).toBe(true); expect(screen.getByRole('button', { name: COPY.remove }).hasAttribute('disabled')).toBe(true); expect(screen.queryByRole('button', { name: COPY.useCurrentPhoto })).toBeNull(); });
  it('collapses automatically when an editable setup becomes a running summary', () => { const rendered = render(<GeneralImageSetup {...props()} />); expect(screen.getByRole('region', { name: COPY.photoAndAssets })).toBeTruthy(); rendered.rerender(<GeneralImageSetup {...props()} mode="summary" />); expect(screen.queryByRole('region', { name: COPY.photoAndAssets })).toBeNull(); });
  it('explains the protection mask before capture and after a source is selected', () => {
    const rendered = render(<GeneralImageSetup {...props()} />);
    expect(screen.getByText(COPY.maskMeaning, { exact: false })).toBeTruthy();
    rendered.rerender(<GeneralImageSetup {...props()} assets={[source]} />);
    expect(screen.getByText(COPY.maskMeaning, { exact: false })).toBeTruthy();
  });
  it('captures the configured selection boundary with the current photo', () => { const input = props(); render(<GeneralImageSetup {...input} selectionChoice="protected" />); expect(screen.getByRole('radio', { name: COPY.selectionProtected }).hasAttribute('checked')).toBe(true); fireEvent.click(screen.getByRole('button', { name: COPY.useCurrentPhoto })); expect(input.onCapture).toHaveBeenCalledWith('protected'); });
  it('offers practical region starters only when the paired worker reports region support', () => {
    const input = props(); const capability = { modelId: 'sam3.1-multiplex', checkpointSha256: 'a'.repeat(64), scoreModes: [{ promptKind: 'geometric' as const, scoreKind: 'predicted-iou' as const }, { promptKind: 'text' as const, scoreKind: 'detector-confidence' as const }] };
    render(<GeneralImageSetup {...input} regionCapabilities={[capability]} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.selectiveLight }));
    expect(input.onGoalChange).toHaveBeenCalledWith(COPY.selectiveLight);
    expect(screen.getByRole('button', { name: COPY.allMatchingObjects })).toBeTruthy();
  });
  it('forwards disclosure and cost changes through owned callbacks', () => { const input = props(); render(<GeneralImageSetup {...input} />); fireEvent.click(screen.getByLabelText(COPY.previews)); expect(input.onSharePreviewsChange).toHaveBeenCalledWith(true); fireEvent.click(screen.getByLabelText(COPY.imageServices)); expect(input.onAllowImageServicesChange).toHaveBeenCalledWith(true); });
  it('gives the image-service cost its exact label and visible description in editable setup', () => { const input = props(); render(<GeneralImageSetup {...input} allowImageServices />); const cost = screen.getByRole('spinbutton', { name: COPY.maximumCost }); const disclosureId = cost.getAttribute('aria-describedby'); expect(disclosureId).toBeTruthy(); expect(document.getElementById(disclosureId ?? '')?.textContent).toBe(input.costDisclosure); });
  it('retains the exact image-service cost label and description in expanded locked setup', () => { const input = props(); render(<GeneralImageSetup {...input} allowImageServices mode="summary" locked />); fireEvent.click(screen.getByRole('button', { name: COPY.showSetup })); const cost = screen.getByRole('spinbutton', { name: COPY.maximumCost }); const disclosureId = cost.getAttribute('aria-describedby'); expect(disclosureId).toBeTruthy(); expect(document.getElementById(disclosureId ?? '')?.textContent).toBe(input.costDisclosure); expect(cost.hasAttribute('disabled')).toBe(true); });
  it('discloses both routed models and edits a separate assignment model allowance before Start', () => {
    const input = props();
    render(<GeneralImageSetup {...input} worker={worker} allowImageServices />);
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
    expect(screen.getByText(COPY.modelAllowance('$5.00'))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.showSetup }));
    expect(screen.getByText(generalImageRoutingSummary(worker)!)).toBeTruthy();
    expect(screen.getByRole('spinbutton', { name: COPY.maximumModelCost }).hasAttribute('disabled')).toBe(true);
  });
  it('offers every bounded task pace before start and explains the selected choice', () => { const input = props(); render(<GeneralImageSetup {...input} />); const select = screen.getByRole('combobox', { name: PROGRESS_COPY.pace }); expect(select.querySelectorAll('option')).toHaveLength(3); fireEvent.change(select, { target: { value: 'until-complete' } }); expect(input.onPaceChange).toHaveBeenCalledWith('until-complete'); expect(screen.getByText(PROGRESS_COPY.paceUntilAcceptedMeaning)).toBeTruthy(); });
  describe('the image-service choice (GIA-ASK decision 1)', () => {
    it('adds nothing to What Is Shared when the engine offers no image service, and keeps the old choice under More Options', () => {
      const rendered = render(<GeneralImageSetup {...props()} worker={worker} />);
      const share = rendered.container.querySelector<HTMLElement>('[data-general-image-step="share"]')!;
      expect(share.querySelector('[data-general-image-image-service]')).toBeNull();
      expect(screen.queryByLabelText(COPY.imageServiceConsent)).toBeNull();
      const more = rendered.container.querySelector<HTMLDetailsElement>('details[data-general-image-more-setup="true"]')!;
      expect(more.contains(screen.getByLabelText(COPY.imageServices))).toBe(true);
    });

    it('puts one plainly worded choice beside visual evidence, naming the service, with its full meaning left under More Options', () => {
      const input = props();
      const rendered = render(<GeneralImageSetup {...input} worker={serviceWorker} />);
      const share = rendered.container.querySelector<HTMLElement>('[data-general-image-step="share"]')!;
      const consent = screen.getByRole('checkbox', { name: COPY.imageServiceConsent }) as HTMLInputElement;
      expect(share.contains(consent)).toBe(true);
      expect(consent.checked).toBe(false);
      expect(within(share).getByText(COPY.imageServiceConsentMeaning('gemini / image-model'))).toBeTruthy();
      expect(COPY.imageServiceConsentMeaning('gemini / image-model')).toBe('The photo itself is sent to the image service gemini / image-model, and image charges apply up to the limit below.');
      // One control, one state: the More Options checkbox is gone, its long text is not.
      expect(screen.getAllByRole('checkbox').filter(box => box.getAttribute('aria-label') === COPY.imageServices)).toHaveLength(0);
      const more = rendered.container.querySelector<HTMLDetailsElement>('details[data-general-image-more-setup="true"]')!;
      expect(more.contains(screen.getByText(COPY.imageServicesMeaning))).toBe(true);
      // The limit appears beside the choice only once it is ticked.
      expect(screen.queryByRole('spinbutton', { name: COPY.maximumCost })).toBeNull();
      fireEvent.click(consent);
      expect(input.onAllowImageServicesChange).toHaveBeenCalledWith(true);
    });

    it('shows the limit with the existing allowance disclosure in What Is Shared once allowed', () => {
      const input = props();
      const rendered = render(<GeneralImageSetup {...input} worker={serviceWorker} allowImageServices maxCostMicros={1_000_000} />);
      const share = rendered.container.querySelector<HTMLElement>('[data-general-image-step="share"]')!;
      const cost = screen.getByRole('spinbutton', { name: COPY.maximumCost }) as HTMLInputElement;
      expect(share.contains(cost)).toBe(true);
      expect(cost.value).toBe('1');
      expect(document.getElementById(cost.getAttribute('aria-describedby') ?? '')?.textContent).toBe(input.costDisclosure);
      fireEvent.change(cost, { target: { value: '2.5' } });
      expect(input.onMaxCostMicrosChange).toHaveBeenCalledWith(2_500_000);
      fireEvent.change(cost, { target: { value: '-3' } });
      expect(input.onMaxCostMicrosChange).toHaveBeenLastCalledWith(0);
    });

    it('keeps the same label in the locked task record', () => {
      render(<GeneralImageSetup {...props()} worker={serviceWorker} allowImageServices mode="summary" locked />);
      fireEvent.click(screen.getByRole('button', { name: COPY.showSetup }));
      expect((screen.getByRole('checkbox', { name: COPY.imageServiceConsent }) as HTMLInputElement).disabled).toBe(true);
    });
  });
});
