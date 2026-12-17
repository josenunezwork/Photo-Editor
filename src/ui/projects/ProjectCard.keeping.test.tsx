// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { LibraryProject } from '@/lib/library/types';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { beginCatalogueKeepAll, endCatalogueKeepAll, reportCatalogueKeepAll, stopCatalogueKeepAll } from './catalogue-flow/catalogueKeepAllState';
import { ProjectCard } from './ProjectCard';

afterEach(() => { cleanup(); endCatalogueKeepAll('p1'); endCatalogueKeepAll('p2'); });

const make = (id: string): LibraryProject => ({ id, name: `Project ${id}`, createdAt: 1, updatedAt: 1, documents: [] });

function renderCards() {
  return render(<CanvasActionsProvider><HostedAccessGate>
    {['p1', 'p2'].map(id => <ProjectCard key={id} onDuplicate={() => false} onOpen={() => undefined} project={make(id)} />)}
  </HostedAccessGate></CanvasActionsProvider>);
}
const keeping = (id: string) => document.querySelector(`[data-project-card-keeping="${id}"]`);

describe('ProjectCard while a Keep All Ready runs', () => {
  it('shows Keeping N of M during a run and drops it when the run ends', () => {
    renderCards();
    expect(keeping('p1')).toBeNull();
    act(() => { beginCatalogueKeepAll('p1', 300); reportCatalogueKeepAll('p1', 37, 300); });
    expect(keeping('p1')?.textContent).toBe('Keeping 37 of 300…');
    act(() => reportCatalogueKeepAll('p1', 38, 300));
    expect(keeping('p1')?.textContent).toBe('Keeping 38 of 300…');
    act(() => stopCatalogueKeepAll('p1'));
    expect(keeping('p1')?.textContent).toBe('Stopping after this photo…');
    act(() => endCatalogueKeepAll('p1'));
    expect(keeping('p1')).toBeNull();
  });

  it('only the card of the running project changes', () => {
    renderCards();
    act(() => { beginCatalogueKeepAll('p2', 5); reportCatalogueKeepAll('p2', 2, 5); });
    expect(keeping('p1')).toBeNull();
    expect(keeping('p2')?.textContent).toBe('Keeping 2 of 5…');
    expect(screen.queryByText('Keeping 2 of 5…')).not.toBeNull();
  });
});
