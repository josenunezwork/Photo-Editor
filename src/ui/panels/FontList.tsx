import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { clsx } from 'clsx';
import { Check, HardDrive, Star, TriangleAlert } from 'lucide-react';

import { primaryFontFamily, type FontCatalogEntry } from '@/lib/shell/fontCatalog';
import {
  buildFontCatalog,
  discoverLocalFonts,
  filterFontCatalog,
  fontBrowserListKeyboardAction,
  groupFontCatalog,
  nearestFont,
  shelvedFonts,
} from '@/lib/shell/fontCatalogList';
import { getFontShelf, rememberFont, subscribeFontShelf, toggleFavoriteFont } from '@/lib/shell/fontShelf';
import {
  canLoadSessionLocalFonts,
  getLocalFontSessionSnapshot,
  loadSessionLocalFonts,
  subscribeLocalFontSession,
} from '@/lib/shell/localFontSession';
import { countNoun } from '@/lib/shell/copyFormat';
import { missingFontSubstitute } from '@/lib/text/fontPresence';
import type { TextFormatRange } from '@/lib/text/textRunFormatting';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { SearchInput, Tooltip } from '@/ui/primitives';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { DialogEmptyState, DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { SkeletonSheen } from '@/ui/primitives/SkeletonSheen';
import { useBrandKitFonts } from '@/ui/primitives/useBrandKitColors';

import { textFontPreviewFrame } from './adjust/textPreviewFrame';
import { useStylePresetPreview } from './adjust/useStylePresetPreview';

const GENERIC_FALLBACK_NAMES: Readonly<Record<string, string>> = {
  'sans-serif': 'the default sans serif font',
  serif: 'the default serif font',
  monospace: 'the default monospace font',
  cursive: 'the default handwriting font',
  fantasy: 'the default display font',
  'system-ui': 'the system font',
  '-apple-system': 'the system font',
  'ui-sans-serif': 'the default sans serif font',
  'ui-serif': 'the default serif font',
  'ui-monospace': 'the default monospace font',
  'ui-rounded': 'the system font',
};
const BRAND_FONT_USE = { heading: 'Heading', body: 'Body' } as const;
const COPY = {
  addFavorite: (font: string) => 'Add ' + font + ' to favorites',
  missing: 'Not on this device',
  missingNotice: (font: string, drawn: string) => font + ' is not on this device. The text is drawn in ' + drawn + '.',
  removeFavorite: (font: string) => 'Remove ' + font + ' from favorites',
  choose: (font: string) => 'Use ' + font,
} as const;

function drawnInstead(substitute: string): string {
  return substitute ? GENERIC_FALLBACK_NAMES[substitute.toLowerCase()] ?? primaryFontFamily(substitute) : "the browser's default font";
}

/** Only a font asked for by name can be missing: a ready-made choice is a list, and an installed one is there. */
const substituteFor = (entry: FontCatalogEntry) => (entry.availableLocally || entry.source === 'fallback' ? null : missingFontSubstitute(entry.value));

/** Every font to choose from, each name in its own font: favorites and recent ones first, then by kind. */
export function FontList({ mixed, onPick, previewOnText, value }: {
  mixed: boolean;
  onPick: (fontFamily: string) => void;
  previewOnText?: { readonly range: TextFormatRange | null };
  value: string;
}) {
  const groupIdPrefix = useId();
  const listRef = useRef<HTMLDivElement | null>(null);
  // The list opens with the font in use centered: without this a font below the fold looks as if nothing were selected.
  const bindList = useCallback((list: HTMLDivElement | null) => {
    listRef.current = list;
    const option = list?.querySelector('[aria-selected="true"]');
    if (!list || !option) return;
    const listBox = list.getBoundingClientRect();
    const optionBox = option.getBoundingClientRect();
    list.scrollTop += optionBox.top - listBox.top - (listBox.height - optionBox.height) / 2;
  }, []);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const loadButtonRef = useRef<HTMLButtonElement>(null);
  const initiatedLoadRef = useRef(false);
  const [query, setQuery] = useState('');
  const discovery = useSyncExternalStore(subscribeLocalFontSession, getLocalFontSessionSnapshot, getLocalFontSessionSnapshot);
  const previousStatusRef = useRef(discovery.status);
  const [activeOptionId, setActiveOptionId] = useState<string | null>(null);
  const { favorites } = useSyncExternalStore(subscribeFontShelf, getFontShelf, getFontShelf);
  // A star pressed now moves its font up the next time the list opens, not from under the pointer.
  const [shelf] = useState(getFontShelf);
  const brandFonts = useBrandKitFonts();
  const catalog = useMemo(
    () => buildFontCatalog(discovery.faces, value, brandFonts.map(font => ({ value: font.value, note: font.kit + ' · ' + BRAND_FONT_USE[font.use] }))),
    [brandFonts, discovery.faces, value],
  );
  const filteredCatalog = useMemo(() => filterFontCatalog(catalog, query), [catalog, query]);
  const searching = query.trim() !== '';
  const groups = useMemo(() => groupFontCatalog(searching ? filteredCatalog
    : [...shelvedFonts('favorite', shelf.favorites, catalog), ...shelvedFonts('recent', shelf.recent.filter((font) => !shelf.favorites.includes(font)), catalog), ...filteredCatalog]),
  [catalog, filteredCatalog, searching, shelf]);
  const optionIds = useMemo(() => groups.flatMap((group) => group.entries.map((entry) => entry.id)), [groups]);
  // Roving tabindex: exactly one option is a tab stop. Prefer the last focused
  // option, then the selected family, then the first row — but always fall back
  // to a live option so filtering can never leave the list with no tab stop.
  const selectedOptionId = mixed ? null : groups.flatMap((group) => group.entries).find((entry) => entry.value === value)?.id ?? null;
  const rovingOptionId =
    (activeOptionId !== null && optionIds.includes(activeOptionId) ? activeOptionId : null)
    ?? selectedOptionId
    ?? optionIds[0]
    ?? null;
  const canRequestLocalFonts = canLoadSessionLocalFonts(discovery.status);
  const localFamilyCount = useMemo(() => new Set(discovery.faces.map((face) => face.family.toLocaleLowerCase('en-US'))).size, [discovery.faces]);
  const missing = useMemo(() => {
    const entry = mixed ? undefined : catalog.find((candidate) => candidate.value === value);
    const substitute = entry ? substituteFor(entry) : null;
    if (!entry || substitute === null) return null;
    return { drawn: drawnInstead(substitute), font: entry.label, nearest: nearestFont(value, catalog, (candidate) => missingFontSubstitute(candidate.value) === null) };
  }, [catalog, mixed, value]);

  const actions = useOptionalCanvasActions();
  const preview = useStylePresetPreview<FontCatalogEntry>(
    (entry) => (previewOnText ? textFontPreviewFrame(entry.value, previewOnText.range) : null),
    previewOnText ? (entry) => actions?.previewInlineTextStyle?.(entry && { fontFamily: entry.value }) : undefined,
  );
  const pick = (entry: FontCatalogEntry) => {
    preview.stop();
    rememberFont(entry.value);
    onPick(entry.value);
  };

  // The list's code can arrive after the popover has opened and looked for something to focus.
  useEffect(() => { searchInputRef.current?.focus({ preventScroll: true }); }, []);

  // Restore focus after a local-font request started in this popover settles,
  // only when focus would otherwise be lost (on body, or on the load button).
  useLayoutEffect(() => {
    const previousStatus = previousStatusRef.current;
    previousStatusRef.current = discovery.status;
    if (previousStatus !== 'loading' || discovery.status === 'loading' || !initiatedLoadRef.current) return;
    initiatedLoadRef.current = false;
    const activeElement = globalThis.document.activeElement;
    if (activeElement !== null && activeElement !== globalThis.document.body && activeElement !== loadButtonRef.current) return;
    const target = discovery.status === 'denied' || discovery.status === 'error' ? 'retry' : 'search';
    (target === 'retry' ? loadButtonRef.current : searchInputRef.current)?.focus();
  }, [discovery.status]);

  const loadLocalFonts = () => {
    if (!canRequestLocalFonts) return;
    initiatedLoadRef.current = true;
    void loadSessionLocalFonts(discoverLocalFonts);
  };

  const focusOption = (optionId: string) => {
    Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>('[data-font-option-id]') ?? [])
      .find((option) => option.dataset.fontOptionId === optionId)
      ?.focus();
  };

  const handleListKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const action = fontBrowserListKeyboardAction(event.key, rovingOptionId, optionIds);
    if (!action) return;
    event.preventDefault();
    setActiveOptionId(action.optionId);
    focusOption(action.optionId);
  };

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (
      event.target !== searchInputRef.current
      || event.nativeEvent.isComposing
      || event.keyCode === 229
      || event.altKey
      || event.ctrlKey
      || event.metaKey
      || event.shiftKey
    ) return;

    if (event.key === 'Enter') {
      // Enter picks the first visible match, the row ArrowDown would focus.
      // stopPropagation keeps the key from the text-format form around us.
      const firstEntry = groups[0]?.entries[0];
      if (!searching || !firstEntry) return;
      event.preventDefault();
      event.stopPropagation();
      pick(firstEntry);
      return;
    }

    const optionId = event.key === 'ArrowDown' ? optionIds[0] : event.key === 'ArrowUp' ? optionIds[optionIds.length - 1] : null;
    if (!optionId) return;
    event.preventDefault();
    setActiveOptionId(optionId);
    focusOption(optionId);
  };

  const row = (entry: FontCatalogEntry) => {
    const selected = !mixed && entry.value === value;
    const favorite = favorites.includes(entry.value);
    const absent = substituteFor(entry) !== null;
    const detail = absent ? COPY.missing : entry.note;
    const pictures = entry.group === 'symbols';
    const starName = favorite ? COPY.removeFavorite(entry.label) : COPY.addFavorite(entry.label);
    return (
      // Rows out of sight are not laid out, so their fonts are not read until they are scrolled to.
      <div className="group/font relative h-8 [contain-intrinsic-size:auto_32px] [content-visibility:auto]" key={entry.id} role="presentation">
        <button
          aria-label={COPY.choose(entry.label) + (detail ? '. ' + detail : '')}
          aria-selected={selected}
          className={clsx('focus-ring flex h-8 w-full items-center gap-2 rounded pl-2 pr-9 text-left transition-colors duration-150 ease-pro',
            selected ? 'bg-accent-surface text-primary' : 'text-primary hover:bg-hover')}
          data-font-option-id={entry.id}
          onClick={() => pick(entry)}
          role="option"
          tabIndex={entry.id === rovingOptionId ? 0 : -1}
          type="button"
          {...(previewOnText ? preview.tileProps(entry) : {})}
          onFocus={(event) => { setActiveOptionId(entry.id); if (previewOnText) preview.tileProps(entry).onFocus(event); }}
        >
          <span className={clsx('min-w-0 truncate leading-7', pictures ? 'text-[12px]' : 'text-[15px]')} style={pictures ? undefined : { fontFamily: entry.value }}>{entry.label}</span>
          {pictures ? <span aria-hidden="true" className="shrink-0 text-[15px] text-secondary" style={{ fontFamily: entry.value }}>abc</span> : null}
          {absent ? <TriangleAlert aria-hidden="true" className="ml-auto h-3.5 w-3.5 shrink-0 text-warn" />
            : detail ? <span className="ml-auto min-w-0 truncate text-[11px] text-muted">{detail}</span> : null}
          {selected ? <Check aria-hidden="true" className={clsx('h-3.5 w-3.5 shrink-0 text-accent-hover', !detail && 'ml-auto')} /> : null}
        </button>
        <Tooltip content={starName} side="right">
          <button
            aria-label={starName}
            aria-pressed={favorite}
            className={clsx('focus-ring absolute right-1 top-1 grid h-6 w-6 place-items-center rounded-inner transition-[color,opacity] duration-150 ease-pro hover:text-primary focus-visible:opacity-100 group-hover/font:opacity-100 [@media(pointer:coarse)]:opacity-100',
              favorite ? 'text-primary' : 'text-muted opacity-0')}
            onClick={() => toggleFavoriteFont(entry.value)}
            tabIndex={entry.id === rovingOptionId ? 0 : -1}
            type="button"
          >
            <Star aria-hidden="true" className={clsx('h-3.5 w-3.5', favorite && 'fill-current')} />
          </button>
        </Tooltip>
      </div>
    );
  };

  const nearest = missing?.nearest;
  return <>
    <div className="shrink-0" onKeyDown={handleSearchKeyDown}>
      <SearchInput
        className="h-8"
        clearLabel="Clear font search"
        countLabel={filteredCatalog.length.toString() + '/' + catalog.length.toString()}
        countTooltip={filteredCatalog.length.toString() + ' of ' + countNoun(catalog.length, 'font family', 'font families') + ' visible'}
        inputRef={searchInputRef}
        label="Search font families"
        onChange={setQuery}
        onClear={() => setQuery('')}
        placeholder="Search fonts, styles, or groups…"
        value={query}
      />
    </div>

    {missing ? (
      <div className="mt-2 grid shrink-0 gap-2 rounded-floating bg-control-fill px-2.5 py-2">
        <p className="flex gap-2 text-[11px] leading-4 text-secondary">
          <TriangleAlert aria-hidden="true" className="mt-px h-3.5 w-3.5 shrink-0 text-warn" />
          <span className="min-w-0">{COPY.missingNotice(missing.font, missing.drawn)}</span>
        </p>
        {nearest ? <button
          className="btn btn-quiet focus-ring mo-press ml-[22px] inline-flex h-7 max-w-[calc(100%-22px)] items-center justify-self-start rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
          onClick={() => pick(nearest)}
          type="button"
        ><span className="truncate">{COPY.choose(nearest.label)}</span></button> : null}
      </div>
    ) : null}

    {/* Once fonts are in the list there is nothing left to do or read here; the result is still announced. */}
    <div className={discovery.status === 'loaded' && localFamilyCount > 0 ? 'sr-only' : 'mt-2 flex min-h-9 shrink-0 items-center gap-2 rounded-floating bg-control-fill px-2.5 py-2'}>
      {discovery.status === 'loading' ? (
        <span aria-hidden="true" className="inline-flex shrink-0" data-font-discovery-mark="true"><BusyMark size={14} /></span>
      ) : (
        <HardDrive aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
      )}
      <p aria-live="polite" className="min-w-0 flex-1 text-[11px] leading-4 text-muted">
        {discovery.status === 'loaded'
          ? localFamilyCount > 0
            ? countNoun(localFamilyCount, 'installed font family', 'installed font families') + ' ready'
            : 'No installed fonts were shared. Built-in fonts are still available.'
          : discovery.message}
      </p>
      {canRequestLocalFonts || discovery.status === 'loading' ? (
        // Stays mounted while loading so the pressed button keeps focus.
        <button
          aria-disabled={discovery.status === 'loading' ? true : undefined}
          className="btn btn-quiet focus-ring mo-press inline-flex h-7 shrink-0 items-center justify-center rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
          onClick={loadLocalFonts}
          ref={loadButtonRef}
          type="button"
        >
          {discovery.status === 'loading'
            ? 'Loading installed fonts…'
            : discovery.status === 'idle' ? 'Load Installed Fonts' : 'Try Again'}
        </button>
      ) : null}
    </div>

    {/*
      `scroll-pt-7` (28px) clears the sticky group header below: without it every ArrowDown that crosses into a new
      group scrolls the focused option under the header it just passed (WCAG 2.2 SC 2.4.11).
    */}
    <div
      aria-label="Font families"
      className="mt-2 min-h-0 flex-1 max-h-[380px] scroll-pt-7 overflow-y-auto overscroll-contain pb-1 pr-1"
      onKeyDown={handleListKeyDown}
      ref={bindList}
      role="listbox"
    >
      {groups.length === 0 ? (
        <DialogEmptyState
          action={(
            <button
              className="btn btn-quiet focus-ring mo-press h-7 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
              onClick={() => {
                // This button unmounts once the list refills; keep focus in the popover.
                searchInputRef.current?.focus({ preventScroll: true });
                setQuery('');
              }}
              type="button"
            >
              Clear Search
            </button>
          )}
          spot="searchMiss"
          spotSize={72}
          message="No matching fonts. Try a family, style, or group such as serif or installed."
        />
      ) : null}

      {discovery.status === 'loading' ? (
        <div aria-hidden="true" className="space-y-0.5 pt-1" data-font-list-skeleton="true">
          {[0, 1, 2].map((index) => (
            <div className="relative h-8 overflow-hidden rounded bg-control-fill" data-font-skeleton-row={index} key={index}>
              <SkeletonSheen index={index} />
            </div>
          ))}
        </div>
      ) : null}

      {groups.map((group) => {
        const headingId = groupIdPrefix + '-' + group.id;
        return (
          <div aria-labelledby={headingId} className="mb-2 last:mb-0" key={group.id} role="group">
            <div className="sticky top-0 z-10 flex items-center justify-between bg-elevated px-1 py-1" id={headingId}>
              <span className={DIALOG_SECTION_LABEL_CLASS}>{group.label}</span>
              <span className="numeric text-[11px] text-muted">{group.entries.length}</span>
            </div>
            {group.entries.map(row)}
          </div>
        );
      })}
    </div>
  </>;
}
