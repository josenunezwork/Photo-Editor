// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CreativePartnerProtectionControlsV1, CreativePartnerProtectionViewV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { ProtectedAreaControls } from './ProtectedAreaControls';
import { PROTECTED_AREA_COPY as COPY } from './protectionCopy';

afterEach(cleanup);

const APPEARANCE = { regionId: 'face-region', branchId: 'kept-branch', graphDigest: 'b'.repeat(64),
  referenceFrameId: 'anchor-frame', thumbnailUrl: 'data:image/png;base64,kept', thumbnailWidth: 64, thumbnailHeight: 48 };

function controls(overrides: Partial<CreativePartnerProtectionViewV1> = {}) {
  const view: CreativePartnerProtectionViewV1 = { held: null, pending: null, canProtect: false, canUpdate: false,
    unavailable: null, failure: null, working: false, ...overrides };
  const port: CreativePartnerProtectionControlsV1 = { getView: () => view, subscribe: () => () => undefined,
    protect: vi.fn(async () => true), proposeUpdate: vi.fn(async () => true), acceptUpdate: vi.fn(async () => true),
    cancelUpdate: vi.fn(), release: vi.fn(() => true) };
  render(<ProtectedAreaControls controls={port} />);
  return port;
}

describe('ProtectedAreaControls', () => {
  it('stays silent until an area has been reviewed', () => {
    controls({ unavailable: 'no-area' });
    expect(screen.queryByRole('button', { name: COPY.protect })).toBeNull();
    expect(document.querySelector('[data-ask-protected-area="true"]')).toBeNull();
  });

  it('offers Protect This Area once an area exists and a kept appearance is available', () => {
    const port = controls({ canProtect: true });
    const button = screen.getByRole('button', { name: COPY.protect }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    expect(port.protect).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(COPY.unavailableTitle)).toBeNull();
  });

  it('states the honest reason and the options, and deletes nothing, when it cannot protect', () => {
    controls({ unavailable: 'not-admitted' });
    expect(screen.getByText(COPY.unavailableTitle)).toBeTruthy();
    expect(screen.getByText(COPY.reasonNotAdmitted)).toBeTruthy();
    expect(screen.getByText(COPY.nothingDeleted)).toBeTruthy();
    for (const option of [COPY.optionRevise, COPY.optionRemove, COPY.optionFinish]) expect(screen.getByText(option)).toBeTruthy();
    const button = screen.getByRole('button', { name: COPY.protect }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('aria-describedby')).toBeTruthy();
  });

  it('reports a refused freeze with the capacity reason and the same options', () => {
    controls({ failure: 'capacity', canProtect: true });
    expect(screen.getByText(COPY.reasonCapacity)).toBeTruthy();
    expect(screen.getByText(COPY.nothingDeleted)).toBeTruthy();
    expect(screen.getByText(COPY.optionFinish)).toBeTruthy();
  });

  it('names the reference it preserves and offers an explicit release', () => {
    const port = controls({ held: APPEARANCE });
    expect(screen.getByText(COPY.caption)).toBeTruthy();
    const reference = screen.getByAltText(COPY.referenceAlt);
    expect(reference.getAttribute('src')).toBe(APPEARANCE.thumbnailUrl);
    expect(screen.queryByRole('button', { name: COPY.update })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.chipRemove }));
    expect(port.release).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: COPY.protect })).toBeNull();
  });

  it('requires an explicit visual decision before a newer appearance replaces the reference', () => {
    const port = controls({ held: APPEARANCE, canUpdate: true });
    fireEvent.click(screen.getByRole('button', { name: COPY.update }));
    expect(port.proposeUpdate).toHaveBeenCalledTimes(1);
    expect(port.acceptUpdate).not.toHaveBeenCalled();
    cleanup();
    const offered = controls({ held: APPEARANCE, canUpdate: true,
      pending: { ...APPEARANCE, branchId: 'newer-branch', referenceFrameId: null, thumbnailUrl: 'data:image/png;base64,newer' } });
    expect(screen.getByText(COPY.updatePrompt)).toBeTruthy();
    expect(screen.getByAltText(COPY.updateAlt).getAttribute('src')).toBe('data:image/png;base64,newer');
    // The current reference is still displayed beside the proposal, unchanged.
    expect(screen.getByAltText(COPY.referenceAlt).getAttribute('src')).toBe(APPEARANCE.thumbnailUrl);
    fireEvent.click(screen.getByRole('button', { name: COPY.updateCancel }));
    expect(offered.cancelUpdate).toHaveBeenCalledTimes(1);
    expect(offered.acceptUpdate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: COPY.updateAccept }));
    expect(offered.acceptUpdate).toHaveBeenCalledTimes(1);
  });
});
