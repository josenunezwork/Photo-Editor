// @vitest-environment jsdom
import { useEffect, useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OpenCollectionIndividualSourceResult } from '@/lib/automation/generalImage/collection/collectionIndividualEditTypes';
import type { OpenCollectionLearningSourceResult } from '@/lib/automation/generalImage/collection/collectionLearningTypes';
import type { GeneralImageTaskPanelProps } from './GeneralImageTaskPanel';
import { GeneralImageTaskHost } from './GeneralImageTaskHost';
import { GENERAL_IMAGE_COLLECTION_LEARNING_COPY as COPY, collectionLearningRequestGoal } from './generalImageCollectionLearningCopy';

const mocks = vi.hoisted(() => ({ panel: null as GeneralImageTaskPanelProps | null, mounted: vi.fn(), released: vi.fn(), admitted: vi.fn(), individual: null as ((seed: Extract<OpenCollectionIndividualSourceResult, { status: 'ready' }>, address: string) => void) | null, handoff: null as ((seed: Extract<OpenCollectionLearningSourceResult, { status: 'ready' }>, address: string) => void) | null }));
vi.mock('./GeneralImageTaskPanel', () => ({ GeneralImageTaskPanel: (props: GeneralImageTaskPanelProps) => { mocks.panel = props; return <section data-testid="ordinary"><button onClick={() => props.onEditCollection?.('pair', 'project', props.initialGoal)}>collection</button>{props.onBackToCollection ? <button onClick={props.onBackToCollection}>{COPY.back}</button> : null}</section>; } }));
vi.mock('./collection/CollectionTask', () => ({ CollectionTask: (props: { inactive?: boolean; methodLibraryRefreshToken?: number; collectionHistoryRefreshToken?: number; onEditIndividually?: typeof mocks.individual; onDevelopMethod?: typeof mocks.handoff }) => {
  const [draft, setDraft] = useState('original draft');
  useEffect(() => { mocks.mounted(); return () => { mocks.released(); }; }, []);
  mocks.handoff = props.onDevelopMethod ?? null; mocks.individual = props.onEditIndividually ?? null;
  return <section data-testid="collection" data-refresh={props.methodLibraryRefreshToken} data-history-refresh={props.collectionHistoryRefreshToken} data-inactive={String(props.inactive)}><input aria-label="draft" value={draft} onChange={event => setDraft(event.target.value)} /><button onClick={() => { if (!props.inactive) mocks.admitted(); }}>admit</button></section>;
} }));
const seed = { status: 'ready', owner: {}, capture: { asset: { role: 'source' } }, context: { projectId: 'project', goal: 'Make the truck blue', visualRequirements: [{ id: 'keep', text: 'Keep the lettering' }] }, isCurrent: () => true, validateCurrent: async () => true } as unknown as Extract<OpenCollectionLearningSourceResult, { status: 'ready' }>;
afterEach(() => { cleanup(); vi.clearAllMocks(); mocks.panel = null; mocks.handoff = null; mocks.individual = null; });

describe('parked collection learning host', () => {
  it('retains the same inactive draft while learning and refreshes methods only on explicit return', async () => {
    const view = render(<GeneralImageTaskHost initialGoal="Collection goal" projectId="project" projects={[]} actions={null} onClose={vi.fn()} />);
    fireEvent.click(screen.getByText('collection'));
    const collection = await screen.findByTestId('collection');
    fireEvent.change(screen.getByLabelText('draft'), { target: { value: 'retained files and settings' } });
    const handoff = mocks.handoff!;
    act(() => handoff(seed, 'learning-pair'));
    expect(mocks.mounted).toHaveBeenCalledTimes(1);
    expect(mocks.released).not.toHaveBeenCalled();
    expect(collection.parentElement?.hidden).toBe(true);
    expect(collection.parentElement?.hasAttribute('inert')).toBe(true);
    expect(collection.getAttribute('data-inactive')).toBe('true');
    expect(mocks.panel?.collectionHandoff).toEqual({ kind: 'develop-method', source: seed });
    expect(mocks.panel?.initialGoal).toBe(collectionLearningRequestGoal(seed.context.goal, seed.context.visualRequirements));
    expect(mocks.panel?.onEditCollection).toBeUndefined();
    fireEvent.click(screen.getByText('admit'));
    expect(mocks.admitted).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText(COPY.back));
    await waitFor(() => expect(collection.parentElement?.hidden).toBe(false));
    expect((screen.getByLabelText('draft') as HTMLInputElement).value).toBe('retained files and settings');
    expect(collection.getAttribute('data-refresh')).toBe('1');
    expect(mocks.mounted).toHaveBeenCalledTimes(1);
    expect(mocks.released).not.toHaveBeenCalled();
    expect(mocks.admitted).not.toHaveBeenCalled();
    view.unmount();
    expect(mocks.released).toHaveBeenCalledTimes(1);
  });
  it('returns from an individual edit without refreshing learned methods or replacing the retained collection', async () => {
    render(<GeneralImageTaskHost initialGoal="Collection goal" projectId="project" projects={[]} actions={null} onClose={vi.fn()} />);
    fireEvent.click(screen.getByText('collection'));
    const collection = await screen.findByTestId('collection');
    const individual = { ...seed, context: { ...seed.context, collectionId: 'collection', memberId: 'member', recordedFailure: { kind: 'recorded-collection-outcome', outcome: 'needs-repair' } } } as Extract<OpenCollectionIndividualSourceResult, { status: 'ready' }>;
    act(() => mocks.individual!(individual, 'individual-pair'));
    expect(mocks.panel?.initialGoal).toBe(individual.context.goal);
    expect(mocks.panel?.collectionHandoff).toEqual({ kind: 'edit-individually', source: individual });
    expect(collection.parentElement?.hidden).toBe(true);
    expect(mocks.released).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText(COPY.back));
    await waitFor(() => expect(collection.parentElement?.hidden).toBe(false));
    expect(collection.getAttribute('data-history-refresh')).toBe('1');
    expect(collection.getAttribute('data-refresh')).toBe('0');
    expect(mocks.mounted).toHaveBeenCalledTimes(1);
    expect(mocks.admitted).not.toHaveBeenCalled();
  });
  it('does not open an already stale learning seed', async () => {
    render(<GeneralImageTaskHost initialGoal="Collection goal" projectId="project" projects={[]} actions={null} onClose={vi.fn()} />);
    fireEvent.click(screen.getByText('collection'));
    await screen.findByTestId('collection');
    const stale = { ...seed, isCurrent: () => false };
    act(() => mocks.handoff!(stale, 'pair'));
    expect(screen.queryByTestId('ordinary')).toBeNull();
    expect(screen.getByTestId('collection').getAttribute('data-inactive')).toBe('false');
  });
});

it.each([true, false])('forwards starter review to the task panel (%s)', reviewBeforeSend => {
  render(<GeneralImageTaskHost initialGoal="Recolor the product" confirmFromAsk reviewBeforeSend={reviewBeforeSend}
    projectId={null} projects={[]} actions={null} onClose={vi.fn()} />);
  expect(mocks.panel?.reviewBeforeSend).toBe(reviewBeforeSend);
});
