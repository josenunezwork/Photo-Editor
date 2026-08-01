// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createAspectFitPreprocess,
  createLocalSegmentationCandidate,
  type LocalSegmentationSourceBinding,
} from '@/lib/automation/spatial/localSegmentation';

import { LocalSegmentationMaskPanel } from './LocalSegmentationMaskPanel';

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function binding(revision = 1): LocalSegmentationSourceBinding {
  return {
    source: {}, document: {}, documentId: 'document-1', revision, generation: 1,
    sourceDigest: 'a'.repeat(64), width: 4, height: 1,
  };
}

async function candidateFor(input: { binding: LocalSegmentationSourceBinding; kind: 'subject' | 'background' | 'skin' | 'sky-estimate'; threshold?: number }) {
  const logits = new Float32Array(256 * 256 * 6);
  logits.fill(-5);
  for (let x = 0; x < 64; x += 1) for (let y = 0; y < 256; y += 1) logits[(y * 256 + x) * 6 + 1] = 5;
  return createLocalSegmentationCandidate({
    binding: input.binding, kind: input.kind, threshold: 0.95,
    backend: 'wasm', preprocess: createAspectFitPreprocess(4, 1), logits,
    rgba: new Uint8Array([1, 2, 3, 255, 1, 2, 3, 255, 1, 2, 3, 255, 1, 2, 3, 255]),
  });
}

function props(overrides: Partial<ComponentProps<typeof LocalSegmentationMaskPanel>> = {}) {
  const sourceBinding = binding();
  return {
    binding: sourceBinding,
    source: new Blob(['local'], { type: 'image/png' }),
    rgba: new Uint8Array([1, 2, 3, 255, 1, 2, 3, 255, 1, 2, 3, 255, 1, 2, 3, 255]),
    treatment: 'regional-gaussian-blur' as const,
    onAccepted: vi.fn(),
    createRuntime: () => ({ segment: (input: { binding: LocalSegmentationSourceBinding; kind: 'subject' | 'background' | 'skin' | 'sky-estimate'; threshold?: number }) => candidateFor(input) }),
    ...overrides,
  };
}

describe('LocalSegmentationMaskPanel', () => {
  it('shows neutral instructions on its initial binding rather than a false stale-source warning', () => {
    render(<LocalSegmentationMaskPanel {...props()} />);
    expect(screen.queryByText('The Source changed. Generate a fresh local candidate before using a mask.')).toBeNull();
    expect(screen.getByText(/Runs on this device with the bundled same-origin model/)).toBeTruthy();
  });

  it('requires an explicit human Use This Mask click before passing an in-memory accepted mask onward', async () => {
    const user = userEvent.setup();
    const viewProps = props();
    render(<LocalSegmentationMaskPanel {...viewProps} />);

    await user.click(screen.getByRole('button', { name: 'Generate Candidate' }));
    await screen.findByRole('button', { name: 'Use This Mask' });
    expect(screen.getByRole('img', { name: 'Local Source with segmentation mask overlay' }).getAttribute('aria-describedby')).toBe('local-segmentation-preview-description');
    const overlay = screen.getByRole('img', { name: 'Local Source with segmentation mask overlay' }) as HTMLCanvasElement;
    expect(overlay.width).toBe(256); expect(overlay.height).toBe(64);
    expect(screen.getByText(/shown over this exact local Source/)).toBeTruthy();
    expect(viewProps.onAccepted).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Use This Mask' }));

    await waitFor(() => expect(viewProps.onAccepted).toHaveBeenCalledTimes(1));
    expect(viewProps.onAccepted).toHaveBeenCalledWith(expect.not.objectContaining({ alpha8: expect.any(Uint8Array) }));
  });

  it('invalidates a candidate when its exact source binding changes', async () => {
    const user = userEvent.setup();
    const viewProps = props();
    const view = render(<LocalSegmentationMaskPanel {...viewProps} />);
    await user.click(screen.getByRole('button', { name: 'Generate Candidate' }));
    await screen.findByRole('button', { name: 'Use This Mask' });

    view.rerender(<LocalSegmentationMaskPanel {...viewProps} binding={binding(2)} />);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Use This Mask' })).toBeNull());
    expect(screen.getByText('The Source changed. Generate a fresh local candidate before using a mask.')).toBeTruthy();
  });

  it('retires stale ready status when settings change and exposes polite busy state while generating', async () => {
    const user = userEvent.setup();
    let resolveRun: ((value: Awaited<ReturnType<typeof candidateFor>>) => void) | null = null;
    const sourceBinding = binding();
    const viewProps = props({ binding: sourceBinding, createRuntime: () => ({ segment: () => new Promise((resolve) => { resolveRun = resolve; }) }) });
    const view = render(<LocalSegmentationMaskPanel {...viewProps} />);
    await user.click(screen.getByRole('button', { name: 'Generate Candidate' }));
    expect(view.container.querySelector('section')?.getAttribute('aria-busy')).toBe('true');
    expect(screen.getByRole('status').textContent).toContain('Generating local candidate…');
    resolveRun!(await candidateFor({ binding: sourceBinding, kind: 'subject' }));
    await screen.findByRole('button', { name: 'Use This Mask' });
    fireEvent.change(screen.getByLabelText('Segmentation threshold'), { target: { value: '0.6' } });
    expect(screen.queryByRole('button', { name: 'Use This Mask' })).toBeNull();
    expect(screen.getByRole('status').textContent).toContain('Candidate settings changed. Generate a fresh local candidate.');
  });

  it('rejects Background inversion for content-aware fill and leaves manual treatment authority untouched', async () => {
    const user = userEvent.setup();
    const viewProps = props({ treatment: 'content-aware-fill' });
    render(<LocalSegmentationMaskPanel {...viewProps} />);
    await user.selectOptions(screen.getByLabelText('Local segmentation candidate'), 'background');
    await user.click(screen.getByRole('button', { name: 'Generate Candidate' }));
    await screen.findByRole('button', { name: 'Use This Mask' });
    await user.click(screen.getByRole('button', { name: 'Use This Mask' }));

    expect(viewProps.onAccepted).not.toHaveBeenCalled();
    expect(screen.getByText('Background inversion is available only for reviewed Regional Blur. Choose Regional Blur or use manual regions.')).toBeTruthy();
  });

  it('clears the busy state immediately when cancellation races a hanging runtime', async () => {
    const user = userEvent.setup();
    const run = { reject: null as ((error: Error) => void) | null };
    const viewProps = props({ createRuntime: () => ({ segment: () => new Promise((_, reject) => { run.reject = reject; }) }) });
    render(<LocalSegmentationMaskPanel {...viewProps} />);
    await user.click(screen.getByRole('button', { name: 'Generate Candidate' }));
    await screen.findByRole('button', { name: 'Cancel Local Generation' });
    await user.click(screen.getByRole('button', { name: 'Cancel Local Generation' }));
    expect((screen.getByRole('button', { name: 'Generate Candidate' }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByRole('button', { name: 'Cancel Local Generation' })).toBeNull();
    if (run.reject) run.reject(new Error('late cancellation'));
  });

  it('does not let a late cancelled run overwrite a newer generation', async () => {
    const user = userEvent.setup();
    const pending: Array<{ resolve: (value: Awaited<ReturnType<typeof candidateFor>>) => void; reject: (error: Error) => void }> = [];
    const sourceBinding = binding();
    const viewProps = props({ binding: sourceBinding, createRuntime: () => ({ segment: () => new Promise((resolve, reject) => pending.push({ resolve, reject })) }) });
    render(<LocalSegmentationMaskPanel {...viewProps} />);
    await user.click(screen.getByRole('button', { name: 'Generate Candidate' }));
    await screen.findByRole('button', { name: 'Cancel Local Generation' });
    await user.click(screen.getByRole('button', { name: 'Cancel Local Generation' }));
    await user.click(screen.getByRole('button', { name: 'Generate Candidate' }));
    expect(pending).toHaveLength(2);
    pending[0]!.reject(new Error('late A'));
    await Promise.resolve();
    expect(screen.getByRole('button', { name: 'Cancel Local Generation' })).toBeTruthy();
    pending[1]!.resolve(await candidateFor({ binding: sourceBinding, kind: 'subject' }));
    await screen.findByRole('button', { name: 'Use This Mask' });
  });
});
