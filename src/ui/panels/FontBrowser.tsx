import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import * as Popover from '@radix-ui/react-popover';
import { clsx } from 'clsx';
import { Check, ChevronDown, HardDrive, TriangleAlert } from 'lucide-react';

import {
  buildFontCatalog,
  filterFontCatalog,
  fontBrowserListKeyboardAction,
  groupFontCatalog,
  primaryFontFamily,
  type FontCatalogSource,
} from '@/lib/shell/fontCatalog';
import {
  canLoadSessionLocalFonts,
  getLocalFontSessionSnapshot,
  loadSessionLocalFonts,
  subscribeLocalFontSession,
} from '@/lib/shell/localFontSession';
import { DialogEmptyState, DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { SearchInput } from '@/ui/primitives';
import { SkeletonSheen } from '@/ui/primitives/SkeletonSheen';
import { countNoun } from '@/lib/shell/copyFormat';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { useBrandKitFonts } from '@/ui/primitives/useBrandKitColors';

interface FontBrowserProps {
  align?: 'start' | 'end';
  disabled?: boolean;
  /** What this font is for, when a surface has more than one. */
  label?: string;
  /** The letters this sets use different fonts: the trigger shows "—" and no font is marked as chosen. */
  mixed?: boolean;
  onChange: (fontFamily: string) => void;
  /** Shown while `value` is empty. */
  placeholder?: string;
  triggerClassName?: string;
  value: string;
}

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

/** Splits a CSS font-family stack on the commas that sit outside quotes. */
function fontStackFamilies(value: string): string[] {
  const families: string[] = [];
  let quote = '';
  let start = 0;

  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];

    if (character === '\\') {
      index += 1;
    } else if (quote) {
      if (character === quote) quote = '';
    } else if (character === '"' || character === "'") {
      quote = character;
    } else if (character === ',') {
      families.push(primaryFontFamily(value.slice(start, index)));
      start = index + 1;
    }
  }

  families.push(primaryFontFamily(value.slice(start)));
  return families;
}

/**
 * The family the browser actually draws a missing font with: the first later
 * entry in the stack that is installed or generic. Only meaningful once the
 * browser has shared its installed families; before that nothing is known.
 */
function fallbackInUse(value: string, installedFamilies: ReadonlySet<string>): string {
  for (const family of fontStackFamilies(value).slice(1)) {
    const generic = GENERIC_FALLBACK_NAMES[family.toLocaleLowerCase('en-US')];
    if (generic) return generic;
    if (installedFamilies.has(family.toLocaleLowerCase('en-US'))) return family;
  }

  return "the browser's default font";
}

function fontRowDetail(
  availableLocally: boolean,
  faceCount: number,
  source: FontCatalogSource,
  note: string | undefined,
  styles: readonly string[],
  missingFallback: string | null,
): string {
  if (note && !missingFallback) {
    return note;
  }

  if (availableLocally) {
    const faces = faceCount === 1 ? '1 face' : faceCount.toString() + ' faces';
    const styleSummary = styles.slice(0, 2).join(', ');
    return styleSummary ? faces + ' · ' + styleSummary : faces + ' · Installed';
  }

  if (source === 'current' || source === 'brand') {
    return missingFallback ? 'Not installed · using ' + missingFallback : 'Stored with this document';
  }

  return 'Built in';
}

const BRAND_FONT_USE = { heading: 'Heading', body: 'Body' } as const;

export function FontBrowser({ align = 'end', disabled = false, label = 'Font', mixed = false, onChange, placeholder, triggerClassName, value }: FontBrowserProps) {
  const groupIdPrefix = useId();
  const listRef = useRef<HTMLDivElement | null>(null);
  // The popover mounts its content after `open` commits, so the list itself says when it is there. It opens with the
  // font in use centred: without this a font below the fold looks as if nothing were selected.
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
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const session = useSyncExternalStore(
    subscribeLocalFontSession,
    getLocalFontSessionSnapshot,
    getLocalFontSessionSnapshot,
  );
  const localFaces = session.faces;
  const discovery = session;
  const previousStatusRef = useRef(discovery.status);
  const [activeOptionId, setActiveOptionId] = useState<string | null>(null);
  const brandFonts = useBrandKitFonts();
  const catalog = useMemo(
    () => buildFontCatalog(localFaces, value, brandFonts.map(font => ({ value: font.value, note: font.kit + ' · ' + BRAND_FONT_USE[font.use] }))),
    [brandFonts, localFaces, value],
  );
  const filteredCatalog = useMemo(() => filterFontCatalog(catalog, query), [catalog, query]);
  const groups = useMemo(() => groupFontCatalog(filteredCatalog), [filteredCatalog]);
  const optionIds = useMemo(() => groups.flatMap((group) => group.entries.map((entry) => entry.id)), [groups]);
  // Roving tabindex: exactly one option is a tab stop. Prefer the last focused
  // option, then the selected family, then the first row — but always fall back
  // to a live option so filtering can never leave the list with no tab stop.
  const selectedOptionId = mixed ? null : filteredCatalog.find((entry) => entry.value === value)?.id ?? null;
  const rovingOptionId =
    (activeOptionId !== null && optionIds.includes(activeOptionId) ? activeOptionId : null)
    ?? selectedOptionId
    ?? optionIds[0]
    ?? null;
  const selectedEntry = catalog.find((entry) => entry.value === value);
  const selectedLabel = mixed ? '—' : selectedEntry?.label ?? (value === '' && placeholder ? placeholder : primaryFontFamily(value));
  const canRequestLocalFonts = canLoadSessionLocalFonts(discovery.status);
  const installedFamilies = useMemo(
    () => new Set(localFaces.map((face) => face.family.toLocaleLowerCase('en-US'))),
    [localFaces],
  );
  const localFamilyCount = installedFamilies.size;
  // A document font is only called missing once the browser has shared a real
  // installed list; idle, denied or an empty share would make it a false alarm.
  const missingFallback = !mixed && discovery.status === 'loaded' && localFamilyCount > 0 && (selectedEntry?.source === 'current' || selectedEntry?.source === 'brand') && !selectedEntry.availableLocally
    ? fallbackInUse(value, installedFamilies)
    : null;

  // Restore focus after a local-font request started in this popover settles,
  // only when focus would otherwise be lost (on body, or on the load button).
  useLayoutEffect(() => {
    const previousStatus = previousStatusRef.current;
    previousStatusRef.current = discovery.status;

    if (previousStatus !== 'loading' || discovery.status === 'loading' || !initiatedLoadRef.current) {
      return;
    }

    initiatedLoadRef.current = false;

    if (!open) {
      return;
    }

    const activeElement = globalThis.document.activeElement;
    const focusWouldBeLost = activeElement === null
      || activeElement === globalThis.document.body
      || activeElement === loadButtonRef.current;

    if (!focusWouldBeLost) {
      return;
    }

    const target = discovery.status === 'denied' || discovery.status === 'error' ? 'retry' : 'search';
    (target === 'retry' ? loadButtonRef.current : searchInputRef.current)?.focus();
  }, [discovery.status, open]);

  const loadLocalFonts = () => {
    if (!canRequestLocalFonts) {
      return;
    }

    initiatedLoadRef.current = true;
    void loadSessionLocalFonts();
  };

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);

    if (!nextOpen) {
      initiatedLoadRef.current = false;
      setQuery('');
      setActiveOptionId(null);
    }
  };

  const focusOption = (optionId: string) => {
    Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>('[data-font-option-id]') ?? [])
      .find((option) => option.dataset.fontOptionId === optionId)
      ?.focus();
  };

  const handleListKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const action = fontBrowserListKeyboardAction(event.key, rovingOptionId, optionIds);

    if (!action) {
      return;
    }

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
    ) {
      return;
    }

    if (event.key === 'Enter') {
      // Enter picks the first visible match, the row ArrowDown would focus.
      // stopPropagation keeps the key from the text-format form around us.
      const firstEntry = groups[0]?.entries[0];

      if (query.trim() === '' || !firstEntry) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      onChange(firstEntry.value);
      handleOpenChange(false);
      return;
    }

    const optionId = event.key === 'ArrowDown'
      ? optionIds[0]
      : event.key === 'ArrowUp'
        ? optionIds[optionIds.length - 1]
        : null;

    if (!optionId) {
      return;
    }

    event.preventDefault();
    setActiveOptionId(optionId);
    focusOption(optionId);
  };

  return (
    <Popover.Root onOpenChange={handleOpenChange} open={open}>
      <Popover.Trigger asChild>
        <button
          aria-label={label + ': ' + (mixed ? 'Mixed' : selectedLabel)}
          className={clsx(
            'btn btn-quiet focus-ring mo-press flex h-7 min-w-0 items-center justify-between gap-2 rounded border border-transparent bg-button-fill px-2 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover',
            triggerClassName,
          )}
          data-font-browser-trigger="true"
          disabled={disabled}
          title={missingFallback ? selectedLabel + ' is not installed on this device. The text is using ' + missingFallback + ' instead.' : undefined}
          type="button"
        >
          {missingFallback ? (
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="min-w-0 truncate" style={{ fontFamily: value }}>{selectedLabel}</span>
              <TriangleAlert aria-hidden="true" className="h-3 w-3 shrink-0 text-warn" data-font-missing="true" />
            </span>
          ) : (
            <span className="min-w-0 truncate" style={{ fontFamily: value }}>{selectedLabel}</span>
          )}
          <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align={align}
          aria-label="Font browser"
          collisionPadding={8}
          className="z-dialog w-[320px] max-w-[calc(100vw-16px)] rounded-dialog bg-elevated p-2.5 text-[12px] text-primary [box-shadow:var(--shadow-dialog)]"
          data-gimpshop-focus-layer="true"
          sideOffset={6}
        >
          <div onKeyDown={handleSearchKeyDown}>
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

          {/* Once fonts are in the list there is nothing left to do or read here; the result is still announced. */}
          <div className={discovery.status === 'loaded' && localFamilyCount > 0 ? 'sr-only' : 'mt-2 flex min-h-9 items-center gap-2 rounded-floating bg-control-fill px-2.5 py-2'}>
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
                onClick={() => void loadLocalFonts()}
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
            `scroll-pt-7` (28px) clears the sticky group header below, which is
            `py-1` (8px) around an 11px line box at the inherited 1.5 line-height
            — 24.5px, with the remainder as daylight so a rounded line box cannot
            re-occlude. This bites harder here than in the dock: the headers are
            sticky over a ROVING listbox, so without it every ArrowDown that
            crosses into a new group scrolls the focused option under the header
            it just passed (WCAG 2.2 SC 2.4.11).
          */}
          <div
            aria-label="Font families"
            className="mt-2 max-h-[380px] scroll-pt-7 overflow-y-auto pb-1 pr-1"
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
                  <div className="space-y-0.5">
                    {group.entries.map((entry) => {
                      const selected = !mixed && entry.value === value;
                      const detail = fontRowDetail(entry.availableLocally, entry.faceCount, entry.source, entry.note, entry.styles, entry.id === selectedEntry?.id ? missingFallback : null);

                      return (
                        <Popover.Close asChild key={entry.id}>
                          <button
                            aria-label={'Use ' + entry.label + '. ' + detail}
                            aria-selected={selected}
                            className={
                              'focus-ring flex min-h-[42px] w-full items-center gap-2 rounded px-2 py-1 text-left transition-colors duration-150 ease-pro '
                              + (selected ? 'bg-accent-surface text-primary' : 'text-secondary hover:bg-hover hover:text-primary')
                            }
                            data-font-option-id={entry.id}
                            onClick={() => onChange(entry.value)}
                            onFocus={() => setActiveOptionId(entry.id)}
                            role="option"
                            tabIndex={entry.id === rovingOptionId ? 0 : -1}
                            type="button"
                          >
                            <span
                              aria-hidden="true"
                              className="grid h-7 w-8 shrink-0 place-items-center rounded bg-control-fill text-[15px] text-primary"
                              style={{ fontFamily: entry.value }}
                            >
                              Ag
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[12px] font-medium" style={{ fontFamily: entry.value }}>{entry.label}</span>
                              <span className="block truncate text-[11px] text-muted">{detail}</span>
                            </span>
                            {selected ? <Check aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-accent-hover" /> : null}
                          </button>
                        </Popover.Close>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
