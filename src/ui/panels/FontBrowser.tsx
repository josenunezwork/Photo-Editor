import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';

import * as Popover from '@radix-ui/react-popover';
import { Check, ChevronDown, HardDrive, Search } from 'lucide-react';

import {
  buildFontCatalog,
  discoverLocalFonts,
  filterFontCatalog,
  fontBrowserListKeyboardAction,
  groupFontCatalog,
  localFontAccessCapability,
  primaryFontFamily,
  type LocalFontDiscoveryResult,
  type LocalFontFaceMetadata,
} from '@/lib/shell/fontCatalog';
import { DialogEmptyState, DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { SearchInput } from '@/ui/primitives';
import { SkeletonSheen } from '@/ui/primitives/SkeletonSheen';
import { countNoun } from '@/lib/shell/copyFormat';
import { EnergyMark } from '@/ui/primitives/energyEdge';
import { energyView } from '@/ui/primitives/energy';
const WORKING_VIEW = energyView('working');

interface FontBrowserProps {
  disabled?: boolean;
  onChange: (fontFamily: string) => void;
  value: string;
}

type FontDiscoveryViewStatus = 'idle' | 'loading' | LocalFontDiscoveryResult['status'];

interface FontDiscoveryViewState {
  message: string;
  status: FontDiscoveryViewStatus;
}

function initialDiscoveryState(): FontDiscoveryViewState {
  const capability = localFontAccessCapability();

  if (capability.status === 'available') {
    return { status: 'idle', message: capability.message };
  }

  return capability;
}

function fontRowDetail(
  availableLocally: boolean,
  faceCount: number,
  source: 'current' | 'fallback' | 'local',
  styles: readonly string[],
): string {
  if (availableLocally) {
    const faces = faceCount === 1 ? '1 face' : faceCount.toString() + ' faces';
    const styleSummary = styles.slice(0, 2).join(', ');
    return styleSummary ? faces + ' · ' + styleSummary : faces + ' · Installed';
  }

  if (source === 'current') {
    return 'Stored with this document';
  }

  return 'Built in';
}

export function FontBrowser({ disabled = false, onChange, value }: FontBrowserProps) {
  const groupIdPrefix = useId();
  const requestIdRef = useRef(0);
  const listRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const loadButtonRef = useRef<HTMLButtonElement>(null);
  // Where focus goes after a local-font request settles, set only when focus
  // would otherwise be lost (on body, or on the load button that may unmount).
  const pendingFocusRef = useRef<'retry' | 'search' | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [localFaces, setLocalFaces] = useState<LocalFontFaceMetadata[]>([]);
  const [discovery, setDiscovery] = useState<FontDiscoveryViewState>(initialDiscoveryState);
  const [activeOptionId, setActiveOptionId] = useState<string | null>(null);
  const catalog = useMemo(() => buildFontCatalog(localFaces, value), [localFaces, value]);
  const filteredCatalog = useMemo(() => filterFontCatalog(catalog, query), [catalog, query]);
  const groups = useMemo(() => groupFontCatalog(filteredCatalog), [filteredCatalog]);
  const optionIds = useMemo(() => groups.flatMap((group) => group.entries.map((entry) => entry.id)), [groups]);
  // Roving tabindex: exactly one option is a tab stop. Prefer the last focused
  // option, then the selected family, then the first row — but always fall back
  // to a live option so filtering can never leave the list with no tab stop.
  const selectedOptionId = filteredCatalog.find((entry) => entry.value === value)?.id ?? null;
  const rovingOptionId =
    (activeOptionId !== null && optionIds.includes(activeOptionId) ? activeOptionId : null)
    ?? selectedOptionId
    ?? optionIds[0]
    ?? null;
  const selectedEntry = catalog.find((entry) => entry.value === value);
  const selectedLabel = selectedEntry?.label ?? primaryFontFamily(value);
  const canRequestLocalFonts = discovery.status === 'idle' || discovery.status === 'denied' || discovery.status === 'error';
  const localFamilyCount = useMemo(
    () => new Set(localFaces.map((face) => face.family.toLocaleLowerCase('en-US'))).size,
    [localFaces],
  );

  useEffect(() => () => {
    requestIdRef.current += 1;
  }, []);

  useLayoutEffect(() => {
    const target = pendingFocusRef.current;

    if (target === null || discovery.status === 'loading') {
      return;
    }

    pendingFocusRef.current = null;
    (target === 'retry' ? loadButtonRef.current : searchInputRef.current)?.focus();
  }, [discovery.status]);

  const loadLocalFonts = async () => {
    if (!canRequestLocalFonts) {
      return;
    }

    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setDiscovery({ status: 'loading', message: 'Waiting for permission to list installed fonts…' });
    const result = await discoverLocalFonts();

    if (requestIdRef.current !== requestId) {
      return;
    }

    if (result.status === 'loaded') {
      setLocalFaces(result.faces);
    }

    const activeElement = globalThis.document.activeElement;
    const focusWouldBeLost = activeElement === null
      || activeElement === globalThis.document.body
      || activeElement === loadButtonRef.current;
    pendingFocusRef.current = focusWouldBeLost
      ? (result.status === 'denied' || result.status === 'error' ? 'retry' : 'search')
      : null;

    setDiscovery({ status: result.status, message: result.message });
  };

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);

    if (!nextOpen) {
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
          aria-label={'Font: ' + selectedLabel}
          className="focus-ring flex h-7 min-w-0 items-center justify-between gap-2 rounded border border-border bg-input px-2 text-[12px] text-primary transition-colors duration-150 ease-pro hover:bg-hover disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-input"
          data-font-browser-trigger="true"
          disabled={disabled}
          type="button"
        >
          <span className="min-w-0 truncate" style={{ fontFamily: value }}>{selectedLabel}</span>
          <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          collisionPadding={8}
          className="z-50 w-[320px] max-w-[calc(100vw-16px)] rounded-dialog bg-elevated p-2.5 text-[12px] text-primary [box-shadow:var(--shadow-dialog)]"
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

          <div className="mt-2 flex min-h-9 items-center gap-2 rounded-floating bg-control-fill px-2.5 py-2">
            {discovery.status === 'loading' ? (
              <span aria-hidden="true" className="inline-flex shrink-0" data-font-discovery-mark="true"><EnergyMark view={WORKING_VIEW} ask={false} /></span>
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
                className="focus-ring inline-flex h-7 shrink-0 items-center justify-center rounded bg-elevated px-2.5 text-[12px] font-medium text-primary [box-shadow:0_1px_2px_rgba(0,0,0,0.16),0_0_0_1px_var(--hairline)] transition-[color,background-color,box-shadow,transform] duration-[var(--motion-fast)] ease-pro hover:bg-hover active:scale-[.98] aria-disabled:cursor-wait aria-disabled:opacity-60 aria-disabled:hover:bg-elevated aria-disabled:active:scale-100"
                onClick={() => void loadLocalFonts()}
                ref={loadButtonRef}
                type="button"
              >
                {discovery.status === 'loading'
                  ? 'Loading local fonts…'
                  : discovery.status === 'idle' ? 'Load local fonts' : 'Retry'}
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
            className="mt-2 max-h-[380px] scroll-pt-7 overflow-y-auto pr-1"
            onKeyDown={handleListKeyDown}
            ref={listRef}
            role="listbox"
          >
            {groups.length === 0 ? (
              <DialogEmptyState
                action={(
                  <button
                    className="focus-ring h-7 rounded bg-control-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover"
                    onClick={() => {
                      // This button unmounts once the list refills; keep focus in the popover.
                      searchInputRef.current?.focus({ preventScroll: true });
                      setQuery('');
                    }}
                    type="button"
                  >
                    Clear search
                  </button>
                )}
                icon={Search}
                message="No matching fonts. Try a family, style, or group such as serif or local."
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
                      const selected = entry.value === value;
                      const detail = fontRowDetail(entry.availableLocally, entry.faceCount, entry.source, entry.styles);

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
