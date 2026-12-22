// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { SAMPLE_PRODUCT_FOLDER_NAME, SAMPLE_PRODUCT_SPECS } from '@/ui/hub/hubSampleProductSpecs';
import { SAMPLE_TOUR_COPY, SampleTourHint } from './SampleTourHint';
import { finishSampleTourStep, sampleTourHint, useSampleTourHint } from './sampleTourSteps';

const sample = { id: 'sample', name: SAMPLE_PRODUCT_FOLDER_NAME, createdAt: 1, updatedAt: 1,
  documents: SAMPLE_PRODUCT_SPECS.map((spec, index) => ({ id: String(index), title: spec.file })) } as unknown as LibraryProject;

beforeEach(() => { localStorage.clear(); useLibraryStore.setState({ projects: [sample] }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const at = (change: Partial<Parameters<typeof sampleTourHint>[0]>) =>
  sampleTourHint({ sample: true, onlyProject: true, stage: 'ready', lookRunning: false, done: '', ...change });

it('has one line for a running look, one for its drafts and one after the export, and none anywhere else', () => {
  expect(at({ stage: 'running', lookRunning: true })).toEqual({ step: 'review', making: true });
  expect(at({ stage: 'running' })).toBeNull();
  expect(at({})).toEqual({ step: 'review', making: false });
  expect(at({ stage: 'delivered' })).toEqual({ step: 'own-photos', making: false });
  for (const stage of ['settled', 'checking', 'no-look', 'export-problem', null] as const) expect(at({ stage })).toBeNull();
  expect(at({ sample: false })).toBeNull();
  // Someone with a project of their own already knows the way to one.
  expect(at({ stage: 'delivered', onlyProject: false })).toBeNull();
});

it('never shows a line again once it was used or dismissed, on this device', () => {
  const { result, rerender } = renderHook(({ stage }: { stage: 'ready' | 'delivered' }) => useSampleTourHint(sample, stage, false), { initialProps: { stage: 'ready' } });
  expect(result.current?.step).toBe('review');
  act(() => finishSampleTourStep('review'));
  expect(result.current).toBeNull();
  rerender({ stage: 'delivered' });
  expect(result.current?.step).toBe('own-photos');
  act(() => finishSampleTourStep('own-photos'));
  expect(result.current).toBeNull();
  expect(renderHook(() => useSampleTourHint(sample, 'ready', false)).result.current).toBeNull();
});

it('says nothing on a project of the person’s own, or where storage cannot remember a dismissal', () => {
  expect(renderHook(() => useSampleTourHint({ ...sample, name: 'Mine' }, 'ready', false)).result.current).toBeNull();
  vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked'); } });
  expect(renderHook(() => useSampleTourHint(sample, 'ready', false)).result.current).toBeNull();
});

it('offers one action per line, a way to dismiss it, and no action while drafts are being made', () => {
  const onReview = vi.fn(), onStart = vi.fn(), onDismiss = vi.fn();
  const draw = (hint: Parameters<typeof SampleTourHint>[0]['hint']) => <TooltipProvider><SampleTourHint hint={hint} onDismiss={onDismiss} onReview={onReview} onStart={onStart} /></TooltipProvider>;
  const { rerender } = render(draw({ step: 'review', making: true }));
  expect(screen.getAllByRole('button')).toHaveLength(1);
  rerender(draw({ step: 'review', making: false }));
  fireEvent.click(screen.getByRole('button', { name: SAMPLE_TOUR_COPY.reviewAction }));
  expect(onReview).toHaveBeenCalledTimes(1);
  rerender(draw({ step: 'own-photos', making: false }));
  fireEvent.click(screen.getByRole('button', { name: SAMPLE_TOUR_COPY.ownAction }));
  expect(onStart).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: SAMPLE_TOUR_COPY.dismiss }));
  expect(onDismiss).toHaveBeenCalledTimes(1);
});
