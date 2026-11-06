// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { GeneralImageDeliveryGateStatusError } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_DELIVERY_GATE_STATUS_RETRY_COPY } from '@/lib/automation/generalImage/deliveryGateCopy';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { GeneralImageTaskPanel } from './GeneralImageTaskPanel';
import { GENERAL_IMAGE_SETUP_COPY } from './generalImageSetupCopy';
import { GENERAL_IMAGE_COPY } from './generalImageCopy';

afterEach(cleanup);
it('shows the identity-check retry reason and keeps Start disabled after an indeterminate probe', async () => {
  const pairWorker = vi.fn(async () => { throw new GeneralImageDeliveryGateStatusError('transport'); });
  render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Edit" initialPairingAddress="pair" onClose={vi.fn()} pairWorker={pairWorker} readAsset={vi.fn()} captureCurrentPhoto={vi.fn()} /></TooltipProvider>);
  fireEvent.click(screen.getByRole('button', { name: GENERAL_IMAGE_SETUP_COPY.checkWorker }));
  expect(await screen.findByText(GENERAL_IMAGE_DELIVERY_GATE_STATUS_RETRY_COPY)).toBeTruthy();
  expect(screen.getByRole('button', { name: GENERAL_IMAGE_COPY.start }).hasAttribute('disabled')).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: GENERAL_IMAGE_SETUP_COPY.checkWorker }));
  expect(pairWorker).toHaveBeenCalledTimes(2);
});
