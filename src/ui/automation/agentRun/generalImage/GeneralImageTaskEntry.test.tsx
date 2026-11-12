// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GeneralImageTaskEntry } from './GeneralImageTaskEntry';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { generalImageSessionSetup } from './generalImageSessionSetup';

vi.mock('./GeneralImageTaskHost', () => ({
  GeneralImageTaskHost: ({ initialGoal, express, onClose }: { initialGoal: string; express?: boolean; onClose: () => void }) =>
    <div data-testid="task-host" data-express={String(!!express)}><textarea defaultValue={initialGoal} /><button type="button" onClick={onClose}>close</button></div>,
}));

const setup = { pairingAddress: 'pair', sharePreviews: true, maxModelCostMicros: 900_000, pace: 'until-accepted' as const };
const base = { initialGoal: 'Draft words', actions: null, projectId: null, projects: [] };

afterEach(() => { cleanup(); generalImageSessionSetup.clear(); });

describe('GeneralImageTaskEntry (ASK2)', () => {
  it('says whether the engine is connected and lets the person disconnect', () => {
    render(<GeneralImageTaskEntry {...base} />);
    expect(screen.getByText(COPY.launchMeaning)).toBeTruthy();
    expect(screen.getByRole('button', { name: COPY.launch })).toBeTruthy();
    expect(screen.queryByRole('button', { name: COPY.engineDisconnect })).toBeNull();
    act(() => generalImageSessionSetup.set(setup));
    expect(screen.getByText(COPY.engineReady)).toBeTruthy();
    // How long and how much, from the limits chosen at setup, before anything is sent.
    expect(screen.getByText(COPY.engineBounds(20, '$0.90'))).toBeTruthy();
    expect(screen.getByRole('button', { name: COPY.engineOptions })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.engineDisconnect }));
    expect(generalImageSessionSetup.get()).toBeNull();
    expect(screen.getByRole('button', { name: COPY.launch })).toBeTruthy();
  });

  it('opens the ordinary panel from its button and an express one for each new request from Ask', async () => {
    const onOpenChange = vi.fn();
    const view = render(<GeneralImageTaskEntry {...base} onOpenChange={onOpenChange} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.launch }));
    const manual = await screen.findByTestId('task-host');
    expect(manual.dataset.express).toBe('false');
    expect(manual.querySelector('textarea')!.value).toBe('Draft words');
    fireEvent.click(screen.getByRole('button', { name: 'close' }));
    await waitFor(() => expect(screen.queryByTestId('task-host')).toBeNull());

    view.rerender(<GeneralImageTaskEntry {...base} onOpenChange={onOpenChange} expressRequest={{ id: 1, goal: 'Add a shadow' }} />);
    const first = await screen.findByTestId('task-host');
    expect(first.dataset.express).toBe('true');
    expect(first.querySelector('textarea')!.value).toBe('Add a shadow');
    fireEvent.click(screen.getByRole('button', { name: 'close' }));
    await waitFor(() => expect(screen.queryByTestId('task-host')).toBeNull());
    // The same request is never replayed by a re-render; only a new id opens the panel again.
    view.rerender(<GeneralImageTaskEntry {...base} onOpenChange={onOpenChange} expressRequest={{ id: 1, goal: 'Add a shadow' }} />);
    expect(screen.queryByTestId('task-host')).toBeNull();
    view.rerender(<GeneralImageTaskEntry {...base} onOpenChange={onOpenChange} expressRequest={{ id: 2, goal: 'Recolor to navy' }} />);
    expect((await screen.findByTestId('task-host')).querySelector('textarea')!.value).toBe('Recolor to navy');
  });
});
