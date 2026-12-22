// @vitest-environment jsdom
import { createRef, useState, type RefObject } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectPhotoFilterBar } from './ProjectPhotoFilterBar';
import { peelProjectDetailEscape } from './projectDetailEscape';
import { projectPhotoActiveFilters, projectPhotoHidingFilter } from './projectPhotoActiveFilters';
import { EMPTY_PROJECT_PHOTO_QUERY, filterProjectPhotos, projectPhotoQueryActive, type ProjectPhotoQuery } from './projectPhotoQueryModel';
import { PROJECT_PHOTO_QUERY_COPY as COPY, projectPhotoCullTooltip, projectPhotoShownCount } from './projectPhotoQueryCopy';
import { projectSourceInventory } from './projectSourceDiscoveryModel';
import type { LibraryDocumentRef } from '@/lib/library/types';

afterEach(cleanup);

/** A quick chip by its label; its number follows the name. */
const chip = (label: string) => screen.getByRole('button', { name: new RegExp(`^${label.replace(/[&★]/gu, '.')} \\d+$`, 'u') });
const activeChips = (container: HTMLElement) => [...container.querySelectorAll<HTMLButtonElement>('[data-project-photo-active-filters] button')];

function Filters({ photosOnly = true, shown, docs = [], initialQuery, cameraOptions = [], onGoToPhotos, titleInput = createRef<HTMLInputElement>() }: {
  onGoToPhotos?: () => void;
  titleInput?: RefObject<HTMLInputElement>;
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
    countPhotos={other => filterProjectPhotos(docs, other).length} onExpandedChange={setExpanded} onGoToPhotos={onGoToPhotos} photosOnly={photosOnly} query={query} resetVersion={0} shown={computedShown} sourceInventory={projectSourceInventory(docs)}
    titleInputRef={titleInput} total={2} />;
}

describe('compact photo filters', () => {
  it('adds no chip row for an overview stage, which shows its own pressed state, but names photos on another device', () => {
    const { container, unmount } = render(<Filters initialQuery={{ lookState: 'stage-edited' }} shown={1} />);
    expect(activeChips(container)).toHaveLength(0);
    unmount();
    const blocked = render(<Filters initialQuery={{ lookState: 'stage-blocked' }} shown={1} />);
    expect(activeChips(blocked.container).map(button => button.textContent)).toEqual([COPY.stageBlocked]);
  });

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

  it('keeps the quick chips inside Filters; collapsed, the filters that are on stay named', () => {
    const first = render(<Filters />);
    expect(screen.getByRole('button', { name: COPY.filters }).getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('group', { name: COPY.quickFilters })).toBeNull();
    expect(screen.queryByRole('group', { name: COPY.activeFilters })).toBeNull();
    first.unmount();
    const { container } = render(<Filters initialQuery={{ flag: 'pick', shape: 'square' }} />);
    expect(activeChips(container).map(item => item.textContent)).toEqual(['Picks', 'Square']);
    fireEvent.click(screen.getByRole('button', { name: COPY.filters }));
    // The drawer shows Picks pressed, so only Square is still named below it.
    expect(chip(COPY.picks).getAttribute('aria-pressed')).toBe('true');
    expect(activeChips(container).map(item => item.textContent)).toEqual(['Square']);
  });

  it('ends one filter per chip and hands focus on: to the next chip, then to the search', () => {
    const titleInput = createRef<HTMLInputElement>();
    const { container } = render(<Filters initialQuery={{ flag: 'pick', shape: 'square' }} titleInput={titleInput} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.clearOne('Picks') }));
    expect(activeChips(container).map(item => item.textContent)).toEqual(['Square']);
    expect(document.activeElement).toBe(activeChips(container)[0]);
    fireEvent.click(activeChips(container)[0]!);
    expect(activeChips(container)).toEqual([]);
    expect(document.activeElement).toBe(titleInput.current);
  });

  it('numbers each quick chip with what the grid would show with it on, and follows the photos and the other filters', () => {
    const photo = (id: string, extra: Partial<LibraryDocumentRef>): LibraryDocumentRef => ({
      id, title: id, width: 2000, height: 2000, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: id }, ...extra });
    const docs = [photo('a', { flag: 'pick', rating: 5 }), photo('b', { flag: 'pick' }), photo('c', { flag: 'reject', rating: 4 })];
    const { rerender } = render(<Filters docs={docs} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.filters }));
    const number = (label: string) => chip(label).querySelector('[data-project-photo-chip-count]')?.textContent;
    expect([number(COPY.picks), number(COPY.rejects), number(COPY.fourStars), number(COPY.unrated)]).toEqual(['2', '1', '2', '1']);
    fireEvent.click(chip(COPY.fourStars));
    expect([number(COPY.picks), number(COPY.rejects), number(COPY.fourStars)]).toEqual(['1', '1', '2']);
    rerender(<Filters docs={[...docs, photo('d', { flag: 'pick', rating: 4 })]} />);
    expect([number(COPY.picks), number(COPY.fourStars)]).toEqual(['2', '3']);
  });

  it('names a half-typed date and blames the filter whose removal brings back the most photos', () => {
    const halfTyped = { ...EMPTY_PROJECT_PHOTO_QUERY, fromInvalid: true };
    expect(projectPhotoActiveFilters(halfTyped).map(item => item.label)).toEqual([COPY.dates]);
    const both = { ...EMPTY_PROJECT_PHOTO_QUERY, title: 'x', flag: 'pick' as const };
    expect(projectPhotoHidingFilter(both, other => other.flag === 'any' ? 4 : 1)).toMatchObject({ filter: { key: 'flag' }, photos: 4 });
    expect(projectPhotoHidingFilter(both, () => 0)).toBeNull();
    expect(projectPhotoHidingFilter({ ...both, title: '' }, () => 9)).toBeNull();
  });

  it('calls the title field a name: the search label says name, never title', () => {
    expect(COPY.titleLabel).toBe('Find by name');
  });

  it('names the Look filter values as the tile does: Kept, Ready, Fixed; Held also finds what was set aside', () => {
    expect([COPY.anyLookState, COPY.keptLook, COPY.readyLook, COPY.heldLook, COPY.needsCheckLook, COPY.fixedLook, COPY.noLookYet])
      .toEqual(['Any', 'Kept', 'Ready', 'Held or set aside', 'Needs you', 'Fixed', 'No look yet']);
    const { container } = render(<Filters initialQuery={{ lookState: 'kept' }} />);
    expect(activeChips(container).map(item => item.textContent)).toEqual(['Kept']);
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
    const picks = chip(COPY.picks);
    const stars = chip(COPY.fourStars);
    fireEvent.click(picks);
    fireEvent.click(stars);
    expect(picks.getAttribute('aria-pressed')).toBe('true');
    expect(stars.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(chip(COPY.rejects));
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

    const smallChip = chip(COPY.under1000);
    const needsCheckChip = chip(COPY.needsCheckLook);
    fireEvent.click(smallChip);
    fireEvent.click(needsCheckChip);
    expect(smallChip.getAttribute('aria-pressed')).toBe('true');
    expect(needsCheckChip.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('[data-project-photo-count]')?.textContent).toBe(projectPhotoShownCount(1, 2));
    // The open drawer's pressed chips are not named a second time.
    expect(activeChips(container)).toEqual([]);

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

  it('auto-opens More Filters when a More Filters criterion is active', () => {
    const withCamera = render(
      <Filters
        cameraOptions={[{ value: 'camera:Canon', label: 'Canon' }]}
        initialQuery={{ camera: 'camera:Canon' }}
      />,
    );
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
        countPhotos={() => 0}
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
        countPhotos={() => 0}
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
  const bar = (tools: 'compact' | 'stacked') => <ProjectPhotoFilterBar active={false} cameraOptions={[]} countPhotos={() => 0} dateError={null} expanded={false} onChange={() => undefined}
    onClear={() => undefined} onExpandedChange={() => undefined} photosOnly query={{ ...EMPTY_PROJECT_PHOTO_QUERY }} resetVersion={0} shown={2}
    sourceInventory={projectSourceInventory([])} gridControls={tools} titleInputRef={createRef<HTMLInputElement>()} total={2}>
    <div data-right-group="true"><button type="button">Select Photos</button></div>
  </ProjectPhotoFilterBar>;

  it('lets its groups wrap in a narrow pane whatever the title row above decided, so no control runs off the edge', () => {
    const { container, rerender } = render(bar('compact'));
    const row = container.querySelector<HTMLElement>('[data-project-grid-toolbar]')!;
    expect(row.classList.contains('flex-wrap')).toBe(true);
    expect(row.classList.contains('flex-nowrap')).toBe(false);
    expect(container.querySelector('[data-project-photo-title]')!.parentElement!.className).toContain('min-w-[112px]');
    // Not stacked: the page's groups are the row's own items, so each can drop to the next line by itself.
    expect(container.querySelector('[data-right-group]')!.parentElement!.className).toBe('contents');
    rerender(bar('stacked'));
    expect(row.classList.contains('flex-wrap')).toBe(true);
    expect(container.querySelector('[data-right-group]')!.parentElement!.classList.contains('basis-full')).toBe(true);
  });
});
