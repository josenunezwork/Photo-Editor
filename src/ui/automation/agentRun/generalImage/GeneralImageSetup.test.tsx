// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SetupProps } from './generalImageWorkspaceTypes';
import { GeneralImageSetup } from './GeneralImageSetup';
import { GENERAL_IMAGE_PROGRESS_COPY as PROGRESS_COPY, GENERAL_IMAGE_SETUP_COPY as COPY } from './generalImageSetupCopy';

const props = (): SetupProps => ({ mode: 'edit', goal: 'Replace the old sign.', onGoalChange: vi.fn(), pairingAddress: '', onPairingAddressChange: vi.fn(), onPair: vi.fn(), pairing: false, worker: null, assets: [], onCapture: vi.fn(), onAddFile: vi.fn(), onRemoveAsset: vi.fn(), loadingAsset: false, sharePreviews: false, onSharePreviewsChange: vi.fn(), allowImageServices: false, onAllowImageServicesChange: vi.fn(), maxCostMicros: 0, onMaxCostMicrosChange: vi.fn(), costDisclosure: '$0.00 total image-service allowance.', pace: 'until-accepted', onPaceChange: vi.fn(), locked: false, goalInputRef: { current: null } });

afterEach(cleanup);

describe('GeneralImageSetup', () => {
  it('renders the image task path before worker setup without a worker call', () => { render(<GeneralImageSetup {...props()} />); expect(screen.getByText(COPY.step(1, COPY.photoAndAssets))).toBeTruthy(); expect(screen.getByText(COPY.step(2, COPY.pairing))).toBeTruthy(); expect(screen.getByText(COPY.step(3, COPY.sharing))).toBeTruthy(); expect(screen.getByLabelText(COPY.pairingAddress)).toBeTruthy(); });
  it('collapses a summary setup and expands only when requested', () => { render(<GeneralImageSetup {...props()} mode="summary" />); expect(screen.getByText(COPY.summary)).toBeTruthy(); expect(screen.queryByText(COPY.step(1, COPY.photoAndAssets))).toBeNull(); fireEvent.click(screen.getByRole('button', { name: COPY.showSetup })); expect(screen.getByText(COPY.step(1, COPY.photoAndAssets))).toBeTruthy(); fireEvent.click(screen.getByRole('button', { name: COPY.hideSetup })); expect(screen.queryByText(COPY.step(1, COPY.photoAndAssets))).toBeNull(); });
  it('collapses automatically when an editable setup becomes a running summary', () => { const rendered = render(<GeneralImageSetup {...props()} />); expect(screen.getByText(COPY.step(1, COPY.photoAndAssets))).toBeTruthy(); rendered.rerender(<GeneralImageSetup {...props()} mode="summary" />); expect(screen.queryByText(COPY.step(1, COPY.photoAndAssets))).toBeNull(); });
  it('forwards disclosure and cost changes through owned callbacks', () => { const input = props(); render(<GeneralImageSetup {...input} />); fireEvent.click(screen.getByLabelText(COPY.previews)); expect(input.onSharePreviewsChange).toHaveBeenCalledWith(true); fireEvent.click(screen.getByLabelText(COPY.imageServices)); expect(input.onAllowImageServicesChange).toHaveBeenCalledWith(true); });
  it('offers every bounded task pace before start and explains the selected choice', () => { const input = props(); render(<GeneralImageSetup {...input} />); const select = screen.getByRole('combobox', { name: PROGRESS_COPY.pace }); expect(select.querySelectorAll('option')).toHaveLength(3); fireEvent.change(select, { target: { value: 'until-complete' } }); expect(input.onPaceChange).toHaveBeenCalledWith('until-complete'); expect(screen.getByText(PROGRESS_COPY.paceUntilAcceptedMeaning)).toBeTruthy(); });
});
