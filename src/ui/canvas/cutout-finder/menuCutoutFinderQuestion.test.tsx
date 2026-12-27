// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { objectModelAllowed } from '@/lib/segmentation/objectModelChoice';
import { reportObjectModelDownload } from '@/lib/segmentation/objectModelDownload';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import { LOCAL_MODEL_CACHE } from '@/ui/canvas/segmentation-lazy/objectSegmentationRuntime';
import { withdrawObjectModelDownload } from '@/ui/projects/away/objectModelAsk';
import { ModelQuestionCard } from '@/ui/ModelQuestionCard';
import { useModelQuestion } from '@/lib/shell/modelQuestion';
import {
  dismissMenuCutoutFinderQuestionOnPhotoChange,
  dismissUnansweredMenuCutoutFinderQuestion,
  offerMenuCutoutFinderQuestion,
  resetMenuCutoutFinderQuestionForTests,
} from './menuCutoutFinderQuestion';
import {
  declineAskCutoutFinderThisVisit,
  offerAskCutoutFinder,
  readAskCutoutFinderPrompt,
  resetAskCutoutFinderStateForTests,
} from '@/ui/automation/agentRun/creative/partner/askCutoutFinderQuestion';
import { OBJECT_MODEL_CANCEL_SETTLE_MS } from '@/ui/projects/away/objectModelAsk';

const client = vi.hoisted(() => ({ stop: vi.fn(), fetchEarly: vi.fn() }));
vi.mock('@/ui/canvas/segmentation-lazy/objectSegmentationClient', () => ({
  fetchPageObjectModelEarly: () => { client.fetchEarly(); return client.stop; },
  warmPageObjectSegmentation: vi.fn(),
  pageObjectSegmentation: vi.fn(),
}));

let modelCached = false;

function QuestionHost() {
  const question = useModelQuestion();
  const seat = document.getElementById('test-seat');
  return question && seat ? <ModelQuestionCard {...question} over={seat} /> : null;
}

beforeEach(() => {
  modelCached = false;
  localStorage.clear();
  withdrawObjectModelDownload();
  resetAskCutoutFinderStateForTests();
  resetMenuCutoutFinderQuestionForTests();
  vi.clearAllMocks();
  const seat = document.createElement('div');
  seat.id = 'test-seat';
  document.body.appendChild(seat);
  vi.stubGlobal('caches', {
    match: vi.fn(async (url: string, opts?: { cacheName?: string }) =>
      modelCached && url === SALIENT_OBJECT_MODEL.url && opts?.cacheName === LOCAL_MODEL_CACHE ? new Response('ok') : undefined),
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  reportObjectModelDownload(null);
  withdrawObjectModelDownload();
  resetAskCutoutFinderStateForTests();
  resetMenuCutoutFinderQuestionForTests();
  document.getElementById('test-seat')?.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('menu cutout finder question (ADR 0319)', () => {
  it('asks at most once per visit, requests nothing before Download, and suppresses after Not Now', async () => {
    const doc1 = createBlankDocument(120, 90);
    const doc2 = createBlankDocument(120, 90);
    const rerun1 = vi.fn();
    const rerun2 = vi.fn();

    render(<QuestionHost />);
    act(() => { expect(offerMenuCutoutFinderQuestion(doc1, rerun1)).toBe(true); });

    const notNow = await screen.findByRole('button', { name: 'Not Now' });
    expect(client.fetchEarly).not.toHaveBeenCalled();
    expect(objectModelAllowed()).toBe(false);

    fireEvent.click(notNow);
    expect(screen.queryByRole('button', { name: 'Download' })).toBeNull();
    expect(rerun1).not.toHaveBeenCalled();
    expect(client.fetchEarly).not.toHaveBeenCalled();

    // A second photo in the same visit must never prompt again.
    act(() => { expect(offerMenuCutoutFinderQuestion(doc2, rerun2)).toBe(false); });
    expect(screen.queryByRole('button', { name: 'Download' })).toBeNull();
  });

  it('starts the download only on Download press and calls rerun once when the download finishes', async () => {
    const doc = createBlankDocument(120, 90);
    const rerun = vi.fn();

    render(<QuestionHost />);
    act(() => { expect(offerMenuCutoutFinderQuestion(doc, rerun)).toBe(true); });

    const download = await screen.findByRole('button', { name: 'Download' });
    expect(client.fetchEarly).not.toHaveBeenCalled();

    fireEvent.click(download);
    await vi.waitFor(() => expect(client.fetchEarly).toHaveBeenCalledTimes(1));
    expect(objectModelAllowed()).toBe(true);
    expect(rerun).not.toHaveBeenCalled();

    act(() => reportObjectModelDownload({ loaded: 88_000_000, total: 176_223_448 }));
    expect(screen.getByRole('status').textContent).toContain('49%');

    modelCached = true;
    act(() => reportObjectModelDownload(null, 'ready'));
    await vi.waitFor(() => expect(rerun).toHaveBeenCalledTimes(1));
  });

  it('dismisses an unanswered prompt on photo switch and still suppresses a second prompt this visit', async () => {
    const doc1 = createBlankDocument(120, 90);
    const doc2 = createBlankDocument(120, 90);

    render(<QuestionHost />);
    act(() => { expect(offerMenuCutoutFinderQuestion(doc1, vi.fn())).toBe(true); });
    await screen.findByRole('button', { name: 'Download' });

    act(() => dismissMenuCutoutFinderQuestionOnPhotoChange(doc2));
    expect(screen.queryByRole('button', { name: 'Download' })).toBeNull();

    act(() => { expect(offerMenuCutoutFinderQuestion(doc2, vi.fn())).toBe(false); });
  });

  it('shares at-most-once suppression and active-card exclusivity between Ask and editor menus', async () => {
    const doc = createBlankDocument(120, 90);
    render(<QuestionHost />);

    // While menu prompt is showing, Ask cannot show a second prompt simultaneously.
    act(() => { expect(offerMenuCutoutFinderQuestion(doc, vi.fn())).toBe(true); });
    await screen.findByRole('button', { name: 'Download' });
    act(() => offerAskCutoutFinder(doc.id, doc.revision, 'remove the background', '1'));
    expect(readAskCutoutFinderPrompt()).toBeNull();

    // Pressing Not Now in Ask suppresses menu prompts for the rest of the visit too.
    resetAskCutoutFinderStateForTests();
    resetMenuCutoutFinderQuestionForTests();
    act(() => offerAskCutoutFinder(doc.id, doc.revision, 'remove the background', '2'));
    expect(readAskCutoutFinderPrompt()).not.toBeNull();
    act(() => { expect(offerMenuCutoutFinderQuestion(doc, vi.fn())).toBe(false); });
    act(() => declineAskCutoutFinderThisVisit());
    act(() => { expect(offerMenuCutoutFinderQuestion(doc, vi.fn())).toBe(false); });
  });

  it('dismisses a failed download card on photo switch while keeping an active download visible', async () => {
    const doc1 = createBlankDocument(120, 90);
    const doc2 = createBlankDocument(120, 90);
    render(<QuestionHost />);

    act(() => { expect(offerMenuCutoutFinderQuestion(doc1, vi.fn())).toBe(true); });
    fireEvent.click(await screen.findByRole('button', { name: 'Download' }));
    await vi.waitFor(() => expect(client.fetchEarly).toHaveBeenCalledTimes(1));

    // Active download stays visible on photo switch and on review cancel.
    act(() => reportObjectModelDownload({ loaded: 50_000_000, total: 176_223_448 }));
    act(() => dismissUnansweredMenuCutoutFinderQuestion());
    act(() => dismissMenuCutoutFinderQuestionOnPhotoChange(doc2));
    expect(screen.getByRole('status').textContent).toContain('28%');

    // Failed download keeps objectModelAllowed() true, so switching photos must still clear the failed card.
    act(() => reportObjectModelDownload(null, 'failed'));
    await screen.findByRole('button', { name: 'Try Again' });
    expect(objectModelAllowed()).toBe(true);

    act(() => dismissMenuCutoutFinderQuestionOnPhotoChange(doc2));
    expect(screen.queryByRole('button', { name: 'Try Again' })).toBeNull();
  });

  it('keeps the card mounted on Cancel during an active download so goesOn can display, and never reruns', async () => {
    vi.useFakeTimers();
    const doc = createBlankDocument(120, 90);
    const rerun = vi.fn();
    render(<QuestionHost />);

    act(() => { expect(offerMenuCutoutFinderQuestion(doc, rerun)).toBe(true); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    act(() => reportObjectModelDownload({ loaded: 20_000_000, total: 176_223_448 }));

    // Cancel while another job holds the download alive: card stays visible and shows goesOn after settle delay.
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('status')).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(OBJECT_MODEL_CANCEL_SETTLE_MS); });
    expect(screen.getByRole('status').textContent).toMatch(/continues/i);

    // Once the other job finishes the download, card closes without firing the cancelled rerun.
    modelCached = true;
    act(() => reportObjectModelDownload(null, 'ready'));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.queryByRole('status')).toBeNull();
    expect(rerun).not.toHaveBeenCalled();
  });
});
