// @vitest-environment jsdom
import { useRef, useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { peelProjectDetailEscape } from './projectDetailEscape';
import { ProjectPhotoFilterBar } from './ProjectPhotoFilterBar';
import { ProjectPhotoFilterEmpty } from './ProjectPhotoFilterEmpty';
import { EMPTY_PROJECT_PHOTO_QUERY, projectPhotoQueryActive, type ProjectPhotoLookStateFilter } from './projectPhotoQueryModel';
import { projectSourceInventory } from './projectSourceDiscoveryModel';

afterEach(cleanup);

function FilterHarness({ initialShown = 11, initialExpanded = true }: { readonly initialShown?: number; readonly initialExpanded?: boolean }) {
  const [query, setQuery] = useState(() => ({ ...EMPTY_PROJECT_PHOTO_QUERY, lookState: 'stage-edited' as ProjectPhotoLookStateFilter }));
  const [expanded, setExpanded] = useState(initialExpanded);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const active = projectPhotoQueryActive(query);
  const shown = active ? initialShown : 30;
  return <>
    <ProjectPhotoFilterBar
      query={query} active={active} expanded={expanded} dateError={null} resetVersion={0}
      cameraOptions={[]} sourceInventory={projectSourceInventory([])}
      shown={shown} total={30} photosOnly countPhotos={() => shown} titleInputRef={titleInputRef}
      onChange={patch => setQuery(current => ({ ...current, ...patch }))}
      onClear={() => setQuery({ ...EMPTY_PROJECT_PHOTO_QUERY })}
      onExpandedChange={setExpanded} />
    {active && shown === 0 ? <ProjectPhotoFilterEmpty query={query} photosOnly count={() => 0}
      onChange={patch => setQuery(current => ({ ...current, ...patch }))}
      onShowHidden={() => setQuery({ ...EMPTY_PROJECT_PHOTO_QUERY })}
      onClear={() => setQuery({ ...EMPTY_PROJECT_PHOTO_QUERY })} /> : null}
  </>;
}

it('clears an active grid filter on Escape after the Filters drawer, restores focus from empty results, then yields to the Hub', () => {
  const view = render(<FilterHarness />);
  // Order 2: close the open Filters drawer first.
  act(() => { expect(peelProjectDetailEscape()).toBe(true); });
  expect(screen.getByRole('button', { name: 'Filters' }).getAttribute('aria-expanded')).toBe('false');
  expect(screen.getByRole('button', { name: 'Clear Filters' })).toBeTruthy();

  // Order 3: clear the active filter next.
  act(() => { expect(peelProjectDetailEscape()).toBe(true); });
  expect(screen.queryByRole('button', { name: 'Clear Filters' })).toBeNull();
  expect(peelProjectDetailEscape()).toBe(false);

  // Typing in the search field keeps its own Escape (clears text, then blurs without peeling).
  const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Find by name' });
  input.focus();
  fireEvent.change(input, { target: { value: 'candle' } });
  expect(input.value).toBe('candle');
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(input.value).toBe('');
  expect(document.activeElement).toBe(input);
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(document.activeElement).not.toBe(input);
  view.unmount();

  // Pressing Escape while focused on Clear Filters in an empty filtered grid moves focus back to Filters.
  render(<FilterHarness initialShown={0} initialExpanded={false} />);
  const emptyClear = screen.getByRole('button', { name: 'Clear Filters' });
  emptyClear.focus();
  expect(document.activeElement).toBe(emptyClear);
  act(() => { expect(peelProjectDetailEscape()).toBe(true); });
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Filters' }));
});
