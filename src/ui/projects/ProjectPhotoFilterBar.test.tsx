// @vitest-environment jsdom
import { createRef, useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { activeNonTitleFilterCount, ProjectPhotoFilterBar } from './ProjectPhotoFilterBar';
import { peelProjectDetailEscape } from './projectDetailEscape';
import { EMPTY_PROJECT_PHOTO_QUERY, projectPhotoQueryActive, type ProjectPhotoQuery } from './projectPhotoQueryModel';
import { PROJECT_PHOTO_QUERY_COPY as COPY, projectPhotoCullTooltip, projectPhotoFilterSummary, projectPhotoShownCount } from './projectPhotoQueryCopy';
import { projectSourceInventory } from './projectSourceDiscoveryModel';
import type { LibraryDocumentRef } from '@/lib/library/types';

afterEach(cleanup);

function Filters({ photosOnly = true, shown, docs = [], initialQuery, cameraOptions = [], onGoToPhotos }: {
  onGoToPhotos?: () => void;
  photosOnly?: boolean;
  shown?: number;
  docs?: readonly LibraryDocumentRef[];
  initialQuery?: Partial<ProjectPhotoQuery>;
  cameraOptions?: { value: string; label: string }[];
}) {
  const [query, setQuery] = useState<ProjectPhotoQuery>({ ...EMPTY_PROJECT_PHOTO_QUERY, ...initialQuery });
  const [expanded, setExpanded] = useState(false);
  const computedShown = shown ?? (query.size === 'under-1000' || query.lookState === 'needs-check' ? 1 : 2);
  return <ProjectPhotoFilterBar active={projectPhotoQueryActive(query)} cameraOptions={cameraOptions} dateError={null} expanded={expanded}
    onChange={patch => setQuery(current => ({ ...current, ...patch }))} onClear={() => setQuery({ ...EMPTY_PROJECT_PHOTO_QUERY })}
    onExpandedChange={setExpanded} onGoToPhotos={onGoToPhotos} photosOnly={photosOnly} query={query} resetVersion={0} shown={computedShown} sourceInventory={projectSourceInventory(docs)}
    titleInputRef={createRef<HTMLInputElement>()} total={2} />;
}

describe('compact photo filters', () => {
  it('says photos, not documents, in the help and date errors of a photos-only project', () => {
    for (const text of [COPY.dateHelp(true), COPY.metadataHelp(true), COPY.invalidDates(true)]) {
      expect(text).toContain('photo');
      expect(text).not.toContain('document');
    }
    for (const text of [COPY.dateHelp(false), COPY.metadataHelp(false), COPY.invalidDates(false)]) expect(text).toContain('document');
    expect(projectPhotoCullTooltip(true, 12, true)).toBe('Go through the 12 photos shown one by one: pick, reject or rate');
    expect(projectPhotoCullTooltip(true, 12)).toBe('Go through the 12 documents shown one by one: pick, reject or rate');
  });

  it('explains Remove All Rejected from Project in one sentence that names no other button', () => {
    expect(COPY.removeRejects).toBe('Remove All Rejected from Project');
    // Label in Name: the spoken name starts with the words on the button.
    expect(COPY.removeRejectsScope.toLowerCase().startsWith(COPY.removeRejects.toLowerCase())).toBe(true);
    expect(COPY.removeRejectsHelp).toBe('Removes everything flagged Reject from this project, including what the filters hide.');
  });

  it('names the project contents and shows a count only when results are missing', () => {
    const { container, rerender } = render(<Filters />);
    const search = screen.getByRole('textbox', { name: COPY.titleLabel });
    const count = container.querySelector('[data-project-photo-count]');
    expect(search.getAttribute('placeholder')).toBe(COPY.photoTitlePlaceholder);
    expect(count?.textContent).toBe('');

    fireEvent.change(search, { target: { value: 'photo' } });
    expect(screen.getByRole('button', { name: COPY.clear })).toBeTruthy();
    expect(count?.textContent).toBe('');

    rerender(<Filters shown={1} />);
    expect(count?.textContent).toBe(projectPhotoShownCount(1, 2));
    rerender(<Filters photosOnly={false} shown={0} />);
    expect(search.getAttribute('placeholder')).toBe(COPY.titlePlaceholder);
    expect(count?.textContent).toBe(projectPhotoShownCount(0, 2));
  });

  it('goes from the search field to the photos with Enter or Down, but not with nothing shown or while composing', () => {
    const onGoToPhotos = vi.fn();
    const { rerender } = render(<Filters onGoToPhotos={onGoToPhotos} />);
    const search = screen.getByRole('textbox', { name: COPY.titleLabel });
    fireEvent.keyDown(search, { key: 'Enter' });
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    expect(onGoToPhotos).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(search, { key: 'Enter', keyCode: 229 });
    fireEvent.keyDown(search, { key: 'ArrowDown', shiftKey: true });
    fireEvent.keyDown(search, { key: 'ArrowDown', metaKey: true });
    rerender(<Filters onGoToPhotos={onGoToPhotos} shown={0} />);
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(onGoToPhotos).toHaveBeenCalledTimes(2);
  });

  it('clears the search on the first Escape and leaves the field on the next, never the project', () => {
    const outside = vi.fn();
    window.addEventListener('keydown', outside);
    render(<Filters initialQuery={{ title: 'red' }} />);
    const search = screen.getByRole<HTMLInputElement>('textbox', { name: COPY.titleLabel });
    search.focus();
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(search.value).toBe('');
    expect(document.activeElement).toBe(search);
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(document.activeElement).not.toBe(search);
    window.removeEventListener('keydown', outside);
    expect(outside).not.toHaveBeenCalled();
  });

  it('keeps the quick chips inside Filters: collapsed shows only pressed chips, and none when none is pressed', () => {
    const first = render(<Filters />);
    expect(screen.getByRole('button', { name: COPY.filters }).getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: COPY.picks })).toBeNull();
    expect(screen.queryByRole('group', { name: COPY.quickFilters })).toBeNull();
    first.unmount();
    render(<Filters initialQuery={{ flag: 'pick' }} />);
    expect(screen.getByRole('button', { name: COPY.picks }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByRole('button', { name: COPY.rejects })).toBeNull();
  });

  it('draws the summary line or the pressed chips, never both: the line already names the chips', () => {
    const only = render(<Filters initialQuery={{ flag: 'pick' }} />);
    expect(only.container.querySelector('[data-project-photo-summary]')).toBeNull();
    expect(screen.getByRole('button', { name: COPY.picks })).toBeTruthy();
    only.unmount();
    const both = render(<Filters initialQuery={{ flag: 'pick', shape: 'square' }} />);
    expect(both.container.querySelector('[data-project-photo-summary]')?.textContent).toContain('Pick');
    expect(screen.queryByRole('button', { name: COPY.picks })).toBeNull();
    fireEvent.click(both.container.querySelector('[data-project-photo-disclosure]') as HTMLElement);
    expect(screen.getByRole('button', { name: COPY.picks }).getAttribute('aria-pressed')).toBe('true');
    expect(both.container.querySelector('[data-project-photo-summary]')).not.toBeNull();
  });

  it('calls the title field a name: the search label and the summary say name, never title', () => {
    expect(COPY.titleLabel).toBe('Find by name');
    expect(projectPhotoFilterSummary({ ...EMPTY_PROJECT_PHOTO_QUERY, title: 'shoe' })).toBe('Name contains “shoe”');
  });

  it('names the Look filter values as the tile does: Kept, Ready, Fixed; Held also finds what was set aside', () => {
    expect([COPY.anyLookState, COPY.keptLook, COPY.readyLook, COPY.heldLook, COPY.needsCheckLook, COPY.fixedLook, COPY.noLookYet])
      .toEqual(['Any', 'Kept', 'Ready', 'Held or set aside', 'Needs you', 'Fixed', 'No look yet']);
    const { container } = render(<Filters initialQuery={{ lookState: 'kept' }} />);
    expect(container.querySelector('[data-project-photo-summary]')?.textContent).toBe('Look: Kept');
  });

  it('puts the quick chips first in the open drawer and More Filters below the Size/Shape/Look row', () => {
    render(<Filters />);
    fireEvent.click(screen.getByRole('button', { name: COPY.filters }));
    const drawer = document.getElementById(screen.getByRole('button', { name: COPY.filters }).getAttribute('aria-controls')!)!;
    expect(drawer.firstElementChild?.getAttribute('aria-label')).toBe(COPY.quickFilters);
    const more = screen.getByRole('button', { name: COPY.moreFilters });
    const size = screen.getByRole('combobox', { name: COPY.size });
    expect(size.compareDocumentPosition(more) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(more.className).toContain('btn-ghost');
  });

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

  it('collapses Filters on Escape and returns focus to its disclosure', () => {
    const { unmount } = render(<Filters />);
    const filters = screen.getByRole('button', { name: COPY.filters });
    expect(peelProjectDetailEscape()).toBe(false);

    fireEvent.click(filters);
    screen.getByRole('button', { name: COPY.moreFilters }).focus();
    act(() => { expect(peelProjectDetailEscape()).toBe(true); });
    expect(filters.getAttribute('aria-expanded')).toBe('false');
    // The quick chips fold away with the drawer while none is pressed.
    expect(screen.queryByRole('group', { name: COPY.quickFilters })).toBeNull();
    expect(screen.queryByRole('group', { name: COPY.group })).toBeNull();
    expect(document.activeElement).toBe(filters);
    expect(peelProjectDetailEscape()).toBe(false);

    fireEvent.click(filters);
    unmount();
    expect(peelProjectDetailEscape()).toBe(false);
  });

  it('exposes size, shape and look filters, shows a count when narrowed, and clears in one click', () => {
    const { container } = render(<Filters />);
    fireEvent.click(screen.getByRole('button', { name: COPY.filters }));
    expect(screen.getByRole('combobox', { name: COPY.size })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: COPY.shape })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: COPY.lookState })).toBeTruthy();

    const smallChip = screen.getByRole('button', { name: COPY.under1000 });
    const needsCheckChip = screen.getByRole('button', { name: COPY.needsCheckLook });
    fireEvent.click(smallChip);
    fireEvent.click(needsCheckChip);
    expect(smallChip.getAttribute('aria-pressed')).toBe('true');
    expect(needsCheckChip.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('[data-project-photo-count]')?.textContent).toBe(projectPhotoShownCount(1, 2));
    // Quick chips already show their own pressed state, so they print no summary line.
    expect(container.querySelector('[data-project-photo-summary]')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: COPY.clear }));
    expect(smallChip.getAttribute('aria-pressed')).toBe('false');
    expect(needsCheckChip.getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByRole('button', { name: COPY.clear })).toBeNull();
  });

  it('hides Saved Sources jargon on ordinary on-device projects and shows it when linked files or placeholders exist', () => {
    const snapshotOnly: LibraryDocumentRef = {
      id: 'snap-1', title: 'locker-1', width: 1000, height: 1000, layerCount: 1, thumbnail: null, addedAt: 1,
      source: { kind: 'snapshot', tileDocumentId: 't-1', fidelity: 'editable' },
    };
    const { container, unmount } = render(<Filters docs={[snapshotOnly]} />);
    expect(screen.getByRole('textbox', { name: COPY.titleLabel }).className).toContain('bg-control-fill');
    expect(screen.getByRole('textbox', { name: COPY.titleLabel }).className).not.toContain('border-control');
    fireEvent.click(screen.getByRole('button', { name: COPY.filters }));
    fireEvent.click(screen.getByRole('button', { name: COPY.moreFilters }));
    expect(container.querySelector('[data-project-source-filters]')).toBeNull();
    unmount();

    const linkedFile: LibraryDocumentRef = {
      id: 'link-1', title: 'locker-2', width: 1000, height: 1000, layerCount: 1, thumbnail: null, addedAt: 2,
      source: { kind: 'handle', handle: { kind: 'file', name: 'locker-2.jpg' } as FileSystemFileHandle },
    };
    const linked = render(<Filters docs={[snapshotOnly, linkedFile]} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.filters }));
    fireEvent.click(screen.getByRole('button', { name: COPY.moreFilters }));
    expect(linked.container.querySelector('[data-project-source-filters]')).not.toBeNull();
  });

  it.each([
    ['left-alone', COPY.leftAloneLook],
    ['usual-choice', COPY.usualChoiceLook],
    ['changed-since-export', COPY.changedSinceExport],
  ] as const)('displays %s in the Look select trigger instead of blank when active', (lookState, label) => {
    render(<Filters initialQuery={{ lookState }} />);
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${COPY.filters}`, 'u') }));
    const lookTrigger = screen.getByRole('combobox', { name: COPY.lookState });
    expect(lookTrigger.textContent).toContain(label);
  });

  it('excludes always-visible quick chips from the Filters badge and auto-opens More Filters when a More Filters criterion is active', () => {
    expect(activeNonTitleFilterCount({
      ...EMPTY_PROJECT_PHOTO_QUERY,
      flag: 'pick',
      rating: 4,
      size: 'under-1000',
      lookState: 'needs-check',
    })).toBe(0);
    expect(activeNonTitleFilterCount({
      ...EMPTY_PROJECT_PHOTO_QUERY,
      flag: 'reject',
      rating: 'unrated',
    })).toBe(0);
    expect(activeNonTitleFilterCount({
      ...EMPTY_PROJECT_PHOTO_QUERY,
      shape: 'square',
      flag: 'unflagged',
      rating: 5,
      size: 'under-500',
      lookState: 'left-alone',
      camera: 'camera:Canon',
    })).toBe(6);

    const { container, unmount } = render(<Filters />);
    fireEvent.click(screen.getByRole('button', { name: COPY.filters }));
    fireEvent.click(screen.getByRole('button', { name: COPY.picks }));
    expect(container.querySelector('[data-project-photo-filter-count]')).toBeNull();
    unmount();

    const shapeOnly = render(<Filters initialQuery={{ shape: 'square' }} />);
    expect(shapeOnly.container.querySelector('[data-project-photo-filter-count]')?.textContent).toBe('1');
    fireEvent.click(shapeOnly.container.querySelector<HTMLButtonElement>('[data-project-photo-disclosure]')!);
    expect(screen.queryByRole('group', { name: COPY.group })).toBeNull();
    shapeOnly.unmount();

    const withCamera = render(
      <Filters
        cameraOptions={[{ value: 'camera:Canon', label: 'Canon' }]}
        initialQuery={{ camera: 'camera:Canon' }}
      />,
    );
    expect(withCamera.container.querySelector('[data-project-photo-filter-count]')?.textContent).toBe('1');
    fireEvent.click(withCamera.container.querySelector<HTMLButtonElement>('[data-project-photo-disclosure]')!);
    expect(screen.getByRole('group', { name: COPY.group })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: COPY.camera }).textContent).toContain('Canon');
    // The user can still manually collapse More Filters after auto-open.
    fireEvent.click(screen.getByRole('button', { name: COPY.moreFilters }));
    expect(screen.queryByRole('group', { name: COPY.group })).toBeNull();
    withCamera.unmount();

    // Programmatic expansion (e.g. waiting destination jumping to Flag: Unflagged) also auto-opens More Filters.
    const programmatic = render(
      <ProjectPhotoFilterBar
        active={false}
        cameraOptions={[]}
        dateError={null}
        expanded={false}
        onChange={() => undefined}
        onClear={() => undefined}
        onExpandedChange={() => undefined}
        photosOnly
        query={{ ...EMPTY_PROJECT_PHOTO_QUERY }}
        resetVersion={0}
        shown={2}
        sourceInventory={projectSourceInventory([])}
        titleInputRef={createRef<HTMLInputElement>()}
        total={2}
      />,
    );
    programmatic.rerender(
      <ProjectPhotoFilterBar
        active
        cameraOptions={[]}
        dateError={null}
        expanded
        onChange={() => undefined}
        onClear={() => undefined}
        onExpandedChange={() => undefined}
        photosOnly
        query={{ ...EMPTY_PROJECT_PHOTO_QUERY, flag: 'unflagged' }}
        resetVersion={0}
        shown={1}
        sourceInventory={projectSourceInventory([])}
        titleInputRef={createRef<HTMLInputElement>()}
        total={2}
      />,
    );
    expect(screen.getByRole('group', { name: COPY.group })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: COPY.flag }).textContent).toContain(COPY.unflagged);
    fireEvent.click(screen.getByRole('button', { name: COPY.moreFilters }));
    expect(screen.queryByRole('group', { name: COPY.group })).toBeNull();
  });
});

describe('the grid toolbar row', () => {
  const bar = (stack: boolean) => <ProjectPhotoFilterBar active={false} cameraOptions={[]} dateError={null} expanded={false} onChange={() => undefined}
    onClear={() => undefined} onExpandedChange={() => undefined} photosOnly query={{ ...EMPTY_PROJECT_PHOTO_QUERY }} resetVersion={0} shown={2}
    sourceInventory={projectSourceInventory([])} stackGridControls={stack} titleInputRef={createRef<HTMLInputElement>()} total={2}>
    <div data-right-group="true"><button type="button">Select Photos</button></div>
  </ProjectPhotoFilterBar>;

  it('lets its groups wrap in a narrow pane whatever the title row above decided, so no control runs off the edge', () => {
    const { container, rerender } = render(bar(false));
    const row = container.querySelector<HTMLElement>('[data-project-grid-toolbar]')!;
    expect(row.classList.contains('flex-wrap')).toBe(true);
    expect(row.classList.contains('flex-nowrap')).toBe(false);
    // Not stacked: the page's groups are the row's own items, so each can drop to the next line by itself.
    expect(container.querySelector('[data-right-group]')!.parentElement!.className).toBe('contents');
    rerender(bar(true));
    expect(row.classList.contains('flex-wrap')).toBe(true);
    expect(container.querySelector('[data-right-group]')!.parentElement!.classList.contains('basis-full')).toBe(true);
  });
});
