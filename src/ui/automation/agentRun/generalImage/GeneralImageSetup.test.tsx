// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageAsset } from '@/lib/automation/generalImage/types';
import type { SetupProps } from './generalImageWorkspaceTypes';
import { GeneralImageSetup } from './GeneralImageSetup';
import { GENERAL_IMAGE_PROGRESS_COPY as PROGRESS_COPY, GENERAL_IMAGE_SETUP_COPY as COPY } from './generalImageSetupCopy';

const props = (): SetupProps => ({ mode: 'edit', goal: 'Replace the old sign.', onGoalChange: vi.fn(), pairingAddress: '', onPairingAddressChange: vi.fn(), onPair: vi.fn(), pairing: false, worker: null, assets: [], onCapture: vi.fn(), selectionChoice: 'editable', onSelectionChoiceChange: vi.fn(), capturedSelection: null, onAddFile: vi.fn(), onRemoveAsset: vi.fn(), loadingAsset: false, sharePreviews: false, onSharePreviewsChange: vi.fn(), allowImageServices: false, onAllowImageServicesChange: vi.fn(), maxCostMicros: 0, onMaxCostMicrosChange: vi.fn(), costDisclosure: '$0.00 total image-service allowance.', pace: 'until-accepted', onPaceChange: vi.fn(), locked: false, goalInputRef: { current: null } });
const source: GeneralImageAsset = { id: 'source', name: 'Original photo', role: 'source', width: 1, height: 1, rgbaBase64: 'AAAA/w==' };

afterEach(cleanup);

describe('GeneralImageSetup', () => {
  it('leads with explicit source capture and keeps pairing beside readable consent without numbered steps', () => { const input = props(); const rendered = render(<GeneralImageSetup {...input} assets={[source]} />); expect(screen.getByRole('region', { name: COPY.photoAndAssets })).toBeTruthy(); expect(rendered.container.querySelector('[style*="aspect-ratio"]')).toBeTruthy(); fireEvent.click(screen.getByRole('button', { name: COPY.useCurrentPhoto })); expect(input.onCapture).toHaveBeenCalledTimes(1); fireEvent.click(screen.getByRole('button', { name: COPY.remove })); expect(input.onRemoveAsset).toHaveBeenCalledWith(source.id); expect(screen.getByLabelText(COPY.pairingAddress)).toBeTruthy(); expect(screen.getByText(COPY.modelSharing)).toBeTruthy(); expect(screen.queryByText(/^Step \d/)).toBeNull(); });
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
    const input = props(); const capability = { modelId: 'sam2.1-hiera-small', checkpointSha256: 'a'.repeat(64), scoreModes: [{ promptKind: 'geometric' as const, scoreKind: 'predicted-iou' as const }, { promptKind: 'text' as const, scoreKind: 'detector-confidence' as const }] };
    render(<GeneralImageSetup {...input} regionCapabilities={[capability]} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.selectiveLight }));
    expect(input.onGoalChange).toHaveBeenCalledWith(COPY.selectiveLight);
    expect(screen.getByRole('button', { name: COPY.allMatchingObjects })).toBeTruthy();
  });
  it('forwards disclosure and cost changes through owned callbacks', () => { const input = props(); render(<GeneralImageSetup {...input} />); fireEvent.click(screen.getByLabelText(COPY.previews)); expect(input.onSharePreviewsChange).toHaveBeenCalledWith(true); fireEvent.click(screen.getByLabelText(COPY.imageServices)); expect(input.onAllowImageServicesChange).toHaveBeenCalledWith(true); });
  it('gives the image-service cost its exact label and visible description in editable setup', () => { const input = props(); render(<GeneralImageSetup {...input} allowImageServices />); const cost = screen.getByRole('spinbutton', { name: COPY.maximumCost }); const disclosureId = cost.getAttribute('aria-describedby'); expect(disclosureId).toBeTruthy(); expect(document.getElementById(disclosureId ?? '')?.textContent).toBe(input.costDisclosure); });
  it('retains the exact image-service cost label and description in expanded locked setup', () => { const input = props(); render(<GeneralImageSetup {...input} allowImageServices mode="summary" locked />); fireEvent.click(screen.getByRole('button', { name: COPY.showSetup })); const cost = screen.getByRole('spinbutton', { name: COPY.maximumCost }); const disclosureId = cost.getAttribute('aria-describedby'); expect(disclosureId).toBeTruthy(); expect(document.getElementById(disclosureId ?? '')?.textContent).toBe(input.costDisclosure); expect(cost.hasAttribute('disabled')).toBe(true); });
  it('offers every bounded task pace before start and explains the selected choice', () => { const input = props(); render(<GeneralImageSetup {...input} />); const select = screen.getByRole('combobox', { name: PROGRESS_COPY.pace }); expect(select.querySelectorAll('option')).toHaveLength(3); fireEvent.change(select, { target: { value: 'until-complete' } }); expect(input.onPaceChange).toHaveBeenCalledWith('until-complete'); expect(screen.getByText(PROGRESS_COPY.paceUntilAcceptedMeaning)).toBeTruthy(); });
});
