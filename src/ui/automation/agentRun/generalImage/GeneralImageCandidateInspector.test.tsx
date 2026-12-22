// @vitest-environment jsdom
import { rememberGeneralImageInspectionCapture } from '@/lib/automation/generalImage/nativeInspection';
import type { GeneralImageCapture } from '@/lib/automation/generalImage/types';
import { renderGeneralImageInspectionPair } from '@/ui/canvas/agent/generalImage/generalImageCanvasHost';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GeneralImageCandidateInspector, type GeneralImageCandidateInspectorProps } from './GeneralImageCandidateInspector';
import { GENERAL_IMAGE_INSPECTOR_COPY as COPY } from './generalImageInspectorCopy';
import { GENERAL_IMAGE_COMPARE_COPY as COMPARE } from './generalImageCompareCopy';
import { GENERAL_IMAGE_COPY } from './generalImageCopy';
import { TooltipProvider } from '@/ui/primitives/Tooltip';

vi.mock('@/ui/canvas/agent/generalImage/generalImageCanvasHost', () => ({ renderGeneralImageInspectionPair: vi.fn(async () => ({ before: new Uint8Array([1]), after: new Uint8Array([2]) })) }));

const source = encodeGeneralImagePixels(2, 1, Uint8Array.from([1, 2, 3, 1, 4, 5, 6, 255]))!;
const candidate = encodeGeneralImagePixels(2, 1, Uint8Array.from([9, 2, 3, 1, 4, 5, 6, 255]))!;
const props: GeneralImageCandidateInspectorProps = { taskId: 'task-a', intentRevision: 1, source, candidate, candidateId: 'candidate-a', candidateLabel: 'A' };

function urls() {
  let sequence = 0;
  const createObjectURL = vi.fn(() => `blob:inspector-${String(++sequence)}`);
  const revokeObjectURL = vi.fn();
  vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
  return { createObjectURL, revokeObjectURL };
}
async function open() {
  const button = screen.getByRole('button', { name: COPY.open });
  button.focus();
  fireEvent.click(button);
  await screen.findByRole('dialog', { name: COPY.title });
  return button;
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('GeneralImageCandidateInspector', () => {
  it('opens only on request, focuses its first control, supports comparison controls and restores focus on Escape', async () => {
    const owned = urls();
    render(<GeneralImageCandidateInspector {...props} />, { wrapper: TooltipProvider });
    expect(owned.createObjectURL).not.toHaveBeenCalled();
    const trigger = await open();
    const fit = screen.getByRole('checkbox', { name: COPY.fit });
    await waitFor(() => expect(document.activeElement).toBe(fit));
    expect(screen.getByText(COPY.sourceDimensions(2, 1))).toBeTruthy();
    expect(screen.getByText(COPY.candidateDimensions(2, 1))).toBeTruthy();
    const slider = screen.getByRole('slider', { name: COMPARE.swipe });
    for (let step = 0; step < 25; step += 1) fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(slider.getAttribute('aria-valuetext')).toContain('75%');
    fireEvent.click(screen.getByRole('combobox', { name: COMPARE.mode }));
    fireEvent.click(screen.getByRole('option', { name: GENERAL_IMAGE_COPY.compareToggle }));
    fireEvent.click(screen.getByRole('button', { name: COMPARE.source }));
    expect(screen.getByRole('button', { name: COMPARE.source }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.keyDown(document.activeElement ?? fit, { key: 'Escape', code: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(owned.revokeObjectURL.mock.calls.length).toBe(owned.createObjectURL.mock.calls.length);
  });

  it.each(['task', 'intent', 'selection', 'source', 'candidate'] as const)('closes and releases previous pixels when %s changes, without reopening on return', async change => {
    const owned = urls();
    const view = render(<GeneralImageCandidateInspector {...props} />, { wrapper: TooltipProvider });
    await open();
    await waitFor(() => expect(owned.createObjectURL).toHaveBeenCalled());
    const next = { ...props, ...(change === 'task' ? { taskId: 'task-b' } : change === 'intent' ? { intentRevision: 2 } : change === 'selection' ? { candidateId: 'candidate-b' } : change === 'source' ? { source: { ...source } } : { candidate: { ...candidate } }) };
    view.rerender(<GeneralImageCandidateInspector {...next} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.querySelector('img')).toBeNull();
    expect(owned.revokeObjectURL.mock.calls.length).toBe(owned.createObjectURL.mock.calls.length);
    view.rerender(<GeneralImageCandidateInspector {...props} />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});


it('opens a synchronized native pair from the retained capture, releases URLs, and retires detail on close', async () => {
  const owned = urls();
  const nativeSource = { ...source };
  const capture: GeneralImageCapture = { asset: { ...nativeSource, id: 'source', role: 'source', name: 'Photo' }, sourceKey: 'photo', binding: { documentId: 'doc', revision: 1, generation: 1 }, scaledPhoto: { documentWidth: 4000, documentHeight: 2000, requestWidth: 2, requestHeight: 1, scaleX: 2000, scaleY: 2000, linearScale: 0.0005, pixelRetention: 0.00000025, downscaled: true } };
  rememberGeneralImageInspectionCapture(capture);
  const view = render(<GeneralImageCandidateInspector {...props} source={capture.asset} />, { wrapper: TooltipProvider });
  await open();
  expect(screen.getByText(COPY.nativeDimensions(4000, 2000))).toBeTruthy();
  fireEvent.click(screen.getByRole('checkbox', { name: COPY.fit }));
  const before = await screen.findByRole('region', { name: COPY.before });
  const after = screen.getByRole('region', { name: COPY.after });
  await screen.findByRole('img', { name: COPY.before });
  expect((before.firstElementChild as HTMLElement).style.width).toBe('4000px');
  before.scrollLeft = 600; before.scrollTop = 400;
  fireEvent.scroll(before);
  expect(after.scrollLeft).toBe(600); expect(after.scrollTop).toBe(400);
  await waitFor(() => expect(vi.mocked(renderGeneralImageInspectionPair)).toHaveBeenLastCalledWith(capture, candidate, { x: 600, y: 400, width: 480, height: 300 }));
  await screen.findByRole('img', { name: COPY.after });
  after.scrollLeft = 700; fireEvent.scroll(after);
  expect(before.scrollLeft).toBe(700);
  view.unmount();
  expect(owned.revokeObjectURL.mock.calls.length).toBe(owned.createObjectURL.mock.calls.length);
});
