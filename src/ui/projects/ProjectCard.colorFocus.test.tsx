// @vitest-environment jsdom
/**
 * Recolouring a card that a colour filter then hides, and an ingest Stop that turns unavailable and
 * leaves: keyboard focus lands on a card that is still there, and the colour toast offers Undo.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ showToast: vi.fn(), listItems: vi.fn(async () => ({ items: [], corruptCount: 0 })) }));

vi.mock('@/ui/canvas/CanvasActionsContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/canvas/CanvasActionsContext')>()),
  useCanvasActions: () => ({ showToast: mocks.showToast }),
}));
vi.mock('@/lib/automation/project/jobs/database', () => ({
  automationJobsDatabase: { listItems: mocks.listItems },
}));
vi.mock('./SyncControls', () => ({ ProjectCardSyncBadge: () => null }));

import type { NotificationAction } from '@/lib/platform/notifications';
import type { LibraryProject, ProjectColorTag } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { ProjectCard, type CardIngestPhase } from './ProjectCard';
import { PROJECT_CARD_COPY } from './projectCardCopy';

const original = useLibraryStore.getState();
const project = (id: string, extra: Partial<LibraryProject> = {}): LibraryProject =>
  ({ id, name: `Project ${id}`, createdAt: 10, updatedAt: 10, documents: [], ...extra });

const color = vi.fn<(id: string, tag: ProjectColorTag | null) => Promise<void>>();

/** Recolours in the store the way the real action does. */
function colorInStore() {
  color.mockImplementation(async (id, tag) => {
    await Promise.resolve();
    useLibraryStore.setState((state) => ({
      projects: state.projects.map((candidate) => candidate.id === id ? { ...candidate, colorTag: tag ?? undefined } : candidate),
    }));
  });
}

function seed(projects: LibraryProject[]) {
  useLibraryStore.setState({ projects, hubProjectId: null, setProjectColor: color } as never);
}

/** The hub grid with its colour filter on: a card whose colour no longer matches leaves. */
function FilteredGrid({ filter }: { filter: ProjectColorTag | null }) {
  const projects = useLibraryStore((state) => state.projects).filter((candidate) => filter === null || candidate.colorTag === filter);
  return (
    <CanvasActionsProvider>
      <button data-project-create="true" type="button">New Project</button>
      <div data-project-grid="true">
        {projects.map((candidate) => <ProjectCard key={candidate.id} onDuplicate={() => false} onOpen={() => undefined} project={candidate} />)}
      </div>
    </CanvasActionsProvider>
  );
}

const opener = (id: string) => screen.getByRole('button', { name: `Project actions for Project ${id}` });
const focusedCard = () => (document.activeElement as HTMLElement | null)?.dataset.projectCard;

async function recolour(id: string, tag: ProjectColorTag) {
  const user = userEvent.setup();
  opener(id).focus();
  await user.keyboard('{Enter}');
  const sub = await screen.findByRole('menuitem', { name: PROJECT_CARD_COPY.colorLabel });
  sub.focus();
  await user.keyboard('{ArrowRight}');
  const item = await waitFor(() => {
    const found = document.querySelector<HTMLElement>(`[data-project-set-color="${id}:${tag}"]`);
    if (!found) throw new Error('colour item not open');
    return found;
  });
  item.focus();
  await user.keyboard('{Enter}');
}

beforeEach(() => {
  color.mockReset();
  mocks.showToast.mockReset();
  colorInStore();
});
afterEach(() => {
  cleanup();
  useLibraryStore.setState(original);
});

describe('recolouring a card under a colour filter', () => {
  it('moves focus to the neighbouring card when the recoloured card leaves', async () => {
    seed([project('a', { colorTag: 'red' }), project('b', { colorTag: 'red' })]);
    render(<FilteredGrid filter="red" />);
    await recolour('a', 'blue');

    expect(color).toHaveBeenCalledWith('a', 'blue');
    await waitFor(() => expect(document.querySelector('[data-project-card="a"]')).toBeNull());
    await waitFor(() => expect(focusedCard()).toBe('b'));
  });

  it('leaves focus alone when the recoloured card stays', async () => {
    seed([project('a', { colorTag: 'red' }), project('b', { colorTag: 'red' })]);
    render(<FilteredGrid filter={null} />);
    await recolour('a', 'blue');
    await waitFor(() => expect(mocks.showToast).toHaveBeenCalled());
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 40)); });
    expect(focusedCard()).not.toBe('b');
  });

  it('names the colour label in the toast and offers Undo that restores the previous colour', async () => {
    seed([project('a', { colorTag: 'red' }), project('b', { colorTag: 'red' })]);
    render(<FilteredGrid filter="red" />);
    await recolour('a', 'blue');

    await waitFor(() => expect(mocks.showToast).toHaveBeenCalledTimes(1));
    const [message, tone, action] = mocks.showToast.mock.calls[0] as [string, string, NotificationAction | undefined];
    expect(message).toBe(PROJECT_CARD_COPY.colorSet('Project a', 'blue'));
    expect(message).toBe('Color label for “Project a” set to Blue.');
    expect(tone).toBe('success');
    expect(action?.label).toBe(PROJECT_CARD_COPY.colorUndo);
    act(() => action?.run());
    expect(color).toHaveBeenLastCalledWith('a', 'red');
    await waitFor(() => expect(useLibraryStore.getState().projects.find((candidate) => candidate.id === 'a')?.colorTag).toBe('red'));
  });

  it('says the label was removed when the colour is cleared', () => {
    expect(PROJECT_CARD_COPY.colorSet('Trip', null)).toBe('Color label removed from “Trip”.');
  });
});

describe('the ingest Stop control', () => {
  function Card({ phase, onStop }: { phase: CardIngestPhase | null; onStop: () => void }) {
    return (
      <CanvasActionsProvider>
        <ProjectCard ingestPhase={phase} ingestProgress={phase ? { done: 2, total: 5 } : null} onDuplicate={() => false}
          onOpen={() => undefined} onStopIngest={onStop} project={project('a')} />
      </CanvasActionsProvider>
    );
  }

  it('keeps focus while stopping, ignores clicks, and hands focus to the card when the import ends', () => {
    seed([project('a')]);
    const onStop = vi.fn();
    const view = render(<Card onStop={onStop} phase="adding" />);
    const stop = document.querySelector<HTMLButtonElement>('[data-ingest-stop="true"]')!;
    stop.focus();
    expect(document.activeElement).toBe(stop);

    view.rerender(<Card onStop={onStop} phase="stopping" />);
    const stopping = document.querySelector<HTMLButtonElement>('[data-ingest-stop="true"]')!;
    expect(document.activeElement).toBe(stopping);
    expect(stopping.getAttribute('aria-disabled')).toBe('true');
    expect(stopping.hasAttribute('disabled')).toBe(false);
    fireEvent.click(stopping);
    expect(onStop).not.toHaveBeenCalled();

    view.rerender(<Card onStop={onStop} phase={null} />);
    expect(document.querySelector('[data-ingest-stop="true"]')).toBeNull();
    expect(focusedCard()).toBe('a');
  });

  it('leaves focus alone when the import ends and Stop did not hold it', () => {
    seed([project('a')]);
    const view = render(<><Card onStop={() => undefined} phase="adding" /><button type="button">Elsewhere</button></>);
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' });
    elsewhere.focus();
    view.rerender(<><Card onStop={() => undefined} phase={null} /><button type="button">Elsewhere</button></>);
    expect(document.activeElement).toBe(elsewhere);
  });
});
