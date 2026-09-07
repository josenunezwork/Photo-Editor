// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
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

/**
 * The same port with a store that really changes and notifies, because a transition
 * cannot be observed from a fixed view. Every end of a protection — the explicit
 * Release Protection and the host's own `dropProtection()` after native Undo or a
 * changed source — reaches this block as exactly this: one notification whose view
 * holds nothing.
 */
function liveControls(initial: Partial<CreativePartnerProtectionViewV1> = {}) {
  let view: CreativePartnerProtectionViewV1 = { held: null, pending: null, canProtect: false, canUpdate: false,
    unavailable: null, failure: null, working: false, ...initial };
  const listeners = new Set<() => void>();
  const port: CreativePartnerProtectionControlsV1 = {
    getView: () => view,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    protect: vi.fn(async () => true), proposeUpdate: vi.fn(async () => true), acceptUpdate: vi.fn(async () => true),
    cancelUpdate: vi.fn(), release: vi.fn(() => true),
  };
  render(<ProtectedAreaControls controls={port} />);
  return { port,
    publish(next: Partial<CreativePartnerProtectionViewV1>) {
      act(() => { view = { ...view, ...next }; for (const listener of [...listeners]) listener(); });
    } };
}

const announcement = () => document.querySelector('[data-ask-protection-announcement="true"]');
const NEWER = { ...APPEARANCE, branchId: 'newer-branch', graphDigest: 'c'.repeat(64),
  thumbnailUrl: 'data:image/png;base64,newer' };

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

/**
 * R96 and ledger decision 4 of 2026-09-07: a protection that ends must say so. The
 * block reads the transition off the views the canvas host publishes, so the explicit
 * release and the implicit one are the same assertion — which is the point, because
 * the silent one was the implicit one.
 */
describe('ProtectedAreaControls announcements', () => {
  it('says nothing until something has actually changed', () => {
    liveControls({ held: APPEARANCE });
    expect(announcement()!.textContent).toBe('');
    expect(screen.queryByText(COPY.released)).toBeNull();
    expect(screen.queryByText(COPY.updated)).toBeNull();
  });

  it('announces the release after Release Protection, in the block\'s own status region', () => {
    const live = liveControls({ held: APPEARANCE });
    fireEvent.click(screen.getByRole('button', { name: COPY.chipRemove }));
    expect(live.port.release).toHaveBeenCalledTimes(1);
    // The host's store is what ends it; this is the view that arrives afterwards.
    live.publish({ held: null, canProtect: true });
    expect(announcement()!.getAttribute('role')).toBe('status');
    expect(announcement()!.textContent).toBe(COPY.released);
    expect(screen.getByRole('button', { name: COPY.protect })).toBeTruthy();
  });

  it('announces the implicit release without moving focus away from the person\'s own control', () => {
    const outside = document.createElement('button');
    document.body.append(outside);
    const live = liveControls({ held: APPEARANCE });
    outside.focus();
    // Native Undo removed the appearance the protection named: the host drops the
    // protection and reports a changed source. Nothing here was clicked.
    live.publish({ held: null, unavailable: 'source-changed' });
    expect(announcement()!.textContent).toBe(COPY.released);
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });

  it('still announces a release that took the reviewed area with it', () => {
    const live = liveControls({ held: APPEARANCE });
    live.publish({ held: null, unavailable: 'no-area' });
    expect(screen.getByText(COPY.released)).toBeTruthy();
  });

  it('announces the adopted appearance only once the reference has really advanced', () => {
    const live = liveControls({ held: APPEARANCE, canUpdate: true, pending: NEWER });
    fireEvent.click(screen.getByRole('button', { name: COPY.updateAccept }));
    expect(live.port.acceptUpdate).toHaveBeenCalledTimes(1);
    // Accepting frees the old reference before freezing the new one. That working
    // state holds nothing and is not the end of the protection.
    live.publish({ held: null, pending: null, working: true });
    expect(announcement()!.textContent).toBe('');
    live.publish({ held: NEWER, working: false });
    expect(announcement()!.textContent).toBe(COPY.updated);
    expect(screen.queryByText(COPY.released)).toBeNull();
  });

  it('clears the release once a new protection is held, and never calls a refused freeze a release', () => {
    const live = liveControls({ held: APPEARANCE });
    live.publish({ held: null, canProtect: true });
    expect(announcement()!.textContent).toBe(COPY.released);
    live.publish({ held: NEWER, canProtect: false });
    expect(announcement()!.textContent).toBe('');
    // A refused freeze restores the reference it had; the block reports the refusal.
    live.publish({ held: null, working: true });
    live.publish({ held: NEWER, working: false, failure: 'capacity' });
    expect(announcement()!.textContent).toBe('');
    expect(screen.getByText(COPY.reasonCapacity)).toBeTruthy();
  });

  it('leaves a redrawn view alone: only a changed reference is a transition', () => {
    const live = liveControls({ held: APPEARANCE });
    live.publish({ canUpdate: true });
    live.publish({ working: true });
    live.publish({ working: false });
    expect(announcement()!.textContent).toBe('');
  });
});
