// @vitest-environment jsdom
import { createRef, useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectPhotoFilterBar } from './ProjectPhotoFilterBar';
import { EMPTY_PROJECT_PHOTO_QUERY } from './projectPhotoQueryModel';
import { PROJECT_PHOTO_QUERY_COPY as COPY } from './projectPhotoQueryCopy';
import { projectSourceInventory } from './projectSourceDiscoveryModel';

afterEach(cleanup);

function Filters() {
  const [query, setQuery] = useState({ ...EMPTY_PROJECT_PHOTO_QUERY });
  const [expanded, setExpanded] = useState(false);
  return <ProjectPhotoFilterBar active={false} cameraOptions={[]} dateError={null} expanded={expanded}
    onChange={patch => setQuery(current => ({ ...current, ...patch }))} onClear={vi.fn()}
    onExpandedChange={setExpanded} query={query} resetVersion={0} shown={2} sourceInventory={projectSourceInventory([])}
    titleInputRef={createRef<HTMLInputElement>()} total={2} />;
}

describe('compact photo filters', () => {
  it('opens common chips while keeping the full form hidden until requested', () => {
    render(<Filters />);
    fireEvent.click(screen.getByRole('button', { name: COPY.filters }));
    expect(screen.getByRole('group', { name: COPY.quickFilters })).toBeTruthy();
    expect(screen.queryByRole('combobox', { name: COPY.camera })).toBeNull();
    expect(screen.queryByRole('group', { name: COPY.group })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.moreFilters }));
    expect(screen.getByRole('combobox', { name: COPY.camera })).toBeTruthy();
    expect(screen.getByRole('group', { name: COPY.group })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.moreFilters }));
    expect(screen.queryByRole('combobox', { name: COPY.camera })).toBeNull();
  });

  it('combines and toggles flag and rating chips without opening the form', () => {
    render(<Filters />);
    fireEvent.click(screen.getByRole('button', { name: COPY.filters }));
    const picks = screen.getByRole('button', { name: COPY.picks });
    const stars = screen.getByRole('button', { name: COPY.fourStars });
    fireEvent.click(picks);
    fireEvent.click(stars);
    expect(picks.getAttribute('aria-pressed')).toBe('true');
    expect(stars.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: COPY.rejects }));
    expect(picks.getAttribute('aria-pressed')).toBe('false');
    expect(stars.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(stars);
    expect(stars.getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByRole('group', { name: COPY.group })).toBeNull();
  });
});
