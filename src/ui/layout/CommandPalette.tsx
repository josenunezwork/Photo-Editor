import { Fragment, useEffect, useMemo, useRef, useState } from 'react';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import { clsx } from 'clsx';
import { CircleX, CornerDownLeft, Search, Star, X } from 'lucide-react';

import {
  canActivatePaletteResultByPointer,
  commandPaletteClearQueryMeta,
  commandPaletteCloseMeta,
  commandPaletteDisabledReasonLabel,
  commandPaletteEmptyState,
  commandPaletteFooterMeta,
  commandPaletteGroupFilterItems,
  commandPaletteOptionAriaLabel,
  commandPaletteQueryInsight,
  commandPaletteRecentCommandItems,
  commandPaletteSuggestedQueryItems,
  firstActiveResultIndex,
  nextActiveResultIndex,
  rankPaletteCommands,
  type MatchRange,
  type PaletteCommand,
} from '@/lib/commandPalette';
import {
  isFavoriteCommand,
  loadFavoriteCommands,
  persistFavoriteCommands,
  toggleFavoriteCommand,
} from '@/lib/favoriteCommands';
import { clearRecentCommands, loadRecentCommands, persistRecentCommands, recentCommandsWith } from '@/lib/recentCommands';
import { Tooltip } from '@/ui/primitives';

interface CommandPaletteProps {
  open: boolean;
  commands: PaletteCommand[];
  onOpenChange: (open: boolean) => void;
}

const LIST_ID = 'command-palette-list';

function highlightTitle(title: string, ranges: MatchRange[]) {
  if (ranges.length === 0) {
    return title;
  }

  const segments: Array<{ text: string; match: boolean }> = [];
  let cursor = 0;

  for (const [start, end] of ranges) {
    if (start > cursor) {
      segments.push({ text: title.slice(cursor, start), match: false });
    }

    segments.push({ text: title.slice(start, end), match: true });
    cursor = end;
  }

  if (cursor < title.length) {
    segments.push({ text: title.slice(cursor), match: false });
  }

  return segments.map((segment, index) => (
    <Fragment key={index}>
      {segment.match ? <mark className="bg-transparent font-semibold text-accent-hover">{segment.text}</mark> : segment.text}
    </Fragment>
  ));
}

export function CommandPalette({ open, commands, onOpenChange }: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [groupFilter, setGroupFilter] = useState<string | null>(null);
  const [recentCommandIds, setRecentCommandIds] = useState<string[]>(() => loadRecentCommands());
  const [favoriteCommandIds, setFavoriteCommandIds] = useState<string[]>(() => loadFavoriteCommands());
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const unscopedMatches = useMemo(() => rankPaletteCommands(commands, query, 60, recentCommandIds), [commands, query, recentCommandIds]);
  const groupFilterItems = commandPaletteGroupFilterItems(unscopedMatches, groupFilter);
  const activeGroupFilter = groupFilterItems.find((item) => item.group !== null && item.active)?.group ?? null;
  const matches = useMemo(
    () => activeGroupFilter ? unscopedMatches.filter((match) => match.command.group === activeGroupFilter) : unscopedMatches,
    [activeGroupFilter, unscopedMatches],
  );
  const emptyState = commandPaletteEmptyState(query);
  const footerMeta = commandPaletteFooterMeta(matches, commands.length, query, activeIndex);
  const queryInsight = commandPaletteQueryInsight(matches, query);
  const clearMeta = commandPaletteClearQueryMeta(query);
  const closeMeta = commandPaletteCloseMeta();
  const suggestedQueries = useMemo(() => commandPaletteSuggestedQueryItems(commands), [commands]);
  const recentQuickActions = commandPaletteRecentCommandItems(commands, recentCommandIds);
  const favoriteQuickActions = useMemo(() => {
    const byId = new Map(commands.map((command) => [command.id, command]));
    return favoriteCommandIds
      .map((id) => byId.get(id))
      .filter((command): command is PaletteCommand => Boolean(command))
      .slice(0, 12);
  }, [commands, favoriteCommandIds]);
  const hasQuery = query.trim().length > 0;
  // The listbox popup is only in the DOM when we are not showing the empty
  // state; aria-expanded / aria-controls must reflect that to stay valid.
  const listRendered = !(matches.length === 0 && emptyState);

  useEffect(() => {
    if (open) {
      setQuery('');
      setGroupFilter(null);
      setRecentCommandIds(loadRecentCommands());
      setFavoriteCommandIds(loadFavoriteCommands());
    }
  }, [open]);

  useEffect(() => {
    setActiveIndex(firstActiveResultIndex(matches));
  }, [matches]);

  useEffect(() => {
    if (activeIndex < 0) {
      return;
    }

    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  const runCommand = (command: PaletteCommand) => {
    if (!command.enabled) {
      return;
    }

    const nextRecentCommandIds = recentCommandsWith(recentCommandIds, command.id);

    setRecentCommandIds(nextRecentCommandIds);
    persistRecentCommands(nextRecentCommandIds);
    onOpenChange(false);
    // Defer so the palette unmounts before a command that opens another dialog
    // mounts (avoids Radix focus-scope / scroll-lock conflicts between two modals).
    // Use a macrotask, not requestAnimationFrame: rAF is paused in background or
    // occluded tabs, which would silently delay or drop the command.
    window.setTimeout(() => command.run(), 0);
  };

  const clearRecentQuickActions = () => {
    clearRecentCommands();
    setRecentCommandIds([]);
    inputRef.current?.focus();
  };

  const toggleFavorite = (commandId: string) => {
    const next = toggleFavoriteCommand(favoriteCommandIds, commandId);
    setFavoriteCommandIds(next);
    persistFavoriteCommands(next);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const target = event.target;

    if (target instanceof HTMLElement && target.closest('button')) {
      return;
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((current) => nextActiveResultIndex(matches, current, 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((current) => nextActiveResultIndex(matches, current, -1));
    } else if (event.key === 'Home' && (event.ctrlKey || event.metaKey)) {
      // Bare Home/End belong to the text caret (WAI-ARIA combobox pattern);
      // only the modified chords jump the result list to first / last.
      event.preventDefault();
      setActiveIndex(firstActiveResultIndex(matches));
    } else if (event.key === 'End' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      setActiveIndex(nextActiveResultIndex(matches, 0, -1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const match = matches[activeIndex];
      if (match) {
        runCommand(match.command);
      }
    } else if (event.altKey && event.code === 'KeyS') {
      // Keyboard-first pin: star the active row without leaving the keyboard,
      // completing the otherwise pointer-only favorites flow. Uses event.code
      // (physical key) because Option+S emits a composed character on macOS,
      // so event.key would not be "s" while Alt is held.
      event.preventDefault();
      const match = matches[activeIndex];
      if (match) {
        toggleFavorite(match.command.id);
      }
    }
  };

  return (
    <DialogPrimitive.Root onOpenChange={onOpenChange} open={open}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/55 data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out" />
        <DialogPrimitive.Content
          aria-label="Command palette"
          className="fixed left-1/2 top-[12vh] z-50 flex max-h-[70vh] w-[min(640px,92vw)] -translate-x-1/2 flex-col overflow-hidden rounded-lg border border-border bg-panel text-primary shadow-2xl shadow-black/50 data-[state=open]:animate-palette-in data-[state=closed]:animate-palette-out"
          onKeyDown={handleKeyDown}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            inputRef.current?.focus();
          }}
        >
          <DialogPrimitive.Title className="sr-only">Command palette</DialogPrimitive.Title>
          <DialogPrimitive.Description className="sr-only">
            Search and run any tool, adjustment, preset, or menu command.
          </DialogPrimitive.Description>

          <div className="flex items-center gap-2 border-b border-border bg-panel-raised px-3">
            <Search aria-hidden="true" className="h-4 w-4 shrink-0 text-muted" />
            <input
              aria-activedescendant={activeIndex >= 0 ? `command-option-${activeIndex}` : undefined}
              aria-autocomplete="list"
              aria-controls={listRendered ? LIST_ID : undefined}
              aria-expanded={listRendered}
              className="h-12 flex-1 bg-transparent text-[13px] text-primary outline-none placeholder:text-muted"
              onChange={(event) => {
                setQuery(event.currentTarget.value);
                setGroupFilter(null);
              }}
              placeholder="Search commands, presets, tools, and filters…"
              ref={inputRef}
              role="combobox"
              spellCheck={false}
              type="text"
              value={query}
            />
            <Tooltip content={clearMeta.tooltip} side="bottom">
              <button
                aria-hidden={hasQuery ? undefined : true}
                aria-label={hasQuery ? clearMeta.ariaLabel : undefined}
                className={clsx(
                  'focus-ring grid h-7 w-7 shrink-0 place-items-center rounded border border-transparent text-muted transition-colors duration-150 ease-pro hover:border-border hover:bg-hover hover:text-primary',
                  !hasQuery && 'invisible pointer-events-none',
                )}
                onClick={() => {
                  setQuery('');
                  setGroupFilter(null);
                  inputRef.current?.focus();
                }}
                tabIndex={hasQuery ? 0 : -1}
                type="button"
              >
                <CircleX aria-hidden="true" className="h-3.5 w-3.5" />
              </button>
            </Tooltip>
            <kbd className="numeric hidden rounded border border-border bg-input px-1.5 py-0.5 text-[10px] text-muted sm:block">
              Esc
            </kbd>
            <Tooltip content={closeMeta.tooltip} side="bottom">
              <DialogPrimitive.Close
                aria-label={closeMeta.ariaLabel}
                className="focus-ring grid h-7 w-7 shrink-0 place-items-center rounded border border-border text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                type="button"
              >
                <X aria-hidden="true" className="h-3.5 w-3.5" />
              </DialogPrimitive.Close>
            </Tooltip>
          </div>

          {!hasQuery && favoriteQuickActions.length > 0 ? (
            <div
              aria-label="Command palette favorite commands"
              className="flex flex-wrap items-center gap-1.5 border-b border-border bg-panel px-3 py-2"
            >
              <span className="mr-1 inline-flex items-center gap-1 text-[10px] uppercase tracking-normal text-muted">
                <Star aria-hidden="true" className="h-3 w-3 fill-accent-hover text-accent-hover" />
                Favorites
              </span>
              {favoriteQuickActions.map((command) => (
                <button
                  aria-label={'Run favorite command ' + command.title}
                  className={clsx(
                    'focus-ring inline-flex max-w-full items-center gap-1.5 rounded border px-2 py-1 text-[11px] transition-colors duration-150 ease-pro',
                    command.enabled
                      ? 'border-border bg-input text-secondary hover:bg-hover hover:text-primary'
                      : 'cursor-not-allowed border-border bg-input text-muted opacity-50',
                  )}
                  data-command-palette-favorite-command={command.id}
                  disabled={!command.enabled}
                  key={command.id}
                  onClick={() => runCommand(command)}
                  onKeyDown={(event) => event.stopPropagation()}
                  title={command.group}
                  type="button"
                >
                  <span className="max-w-[180px] truncate">{command.title}</span>
                  <span className="numeric shrink-0 rounded border border-border bg-panel px-1 py-0.5 text-[10px] leading-none text-muted">
                    {command.shortcut ?? command.group}
                  </span>
                </button>
              ))}
            </div>
          ) : null}

          {!hasQuery && recentQuickActions.length > 0 ? (
            <div
              aria-label="Command palette recent commands"
              className="flex flex-wrap items-center gap-1.5 border-b border-border bg-panel px-3 py-2"
            >
              <span className="mr-1 text-[10px] uppercase tracking-normal text-muted">Recent</span>
              {recentQuickActions.map((item) => (
                <button
                  aria-label={item.ariaLabel}
                  className={clsx(
                    'focus-ring inline-flex max-w-full items-center gap-1.5 rounded border px-2 py-1 text-[11px] transition-colors duration-150 ease-pro',
                    item.command.enabled
                      ? 'border-border bg-input text-secondary hover:bg-hover hover:text-primary'
                      : 'cursor-not-allowed border-border bg-input text-muted opacity-50',
                  )}
                  data-command-palette-recent-command={item.command.id}
                  disabled={!item.command.enabled}
                  key={item.command.id}
                  onClick={() => runCommand(item.command)}
                  onKeyDown={(event) => event.stopPropagation()}
                  title={item.disabledReason ?? item.command.group}
                  type="button"
                >
                  <span className="max-w-[180px] truncate">{item.command.title}</span>
                  <span className="numeric shrink-0 rounded border border-border bg-panel px-1 py-0.5 text-[10px] leading-none text-muted">
                    {item.caption}
                  </span>
                </button>
              ))}
              <Tooltip content="Clear recent commands" side="bottom">
                <button
                  aria-label="Clear recent command palette actions"
                  className="focus-ring ml-auto inline-flex h-6 items-center gap-1 rounded border border-border bg-input px-2 text-[11px] text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                  data-command-palette-clear-recent="true"
                  onClick={clearRecentQuickActions}
                  onKeyDown={(event) => event.stopPropagation()}
                  type="button"
                >
                  <CircleX aria-hidden="true" className="h-3 w-3" />
                  <span>Clear</span>
                </button>
              </Tooltip>
            </div>
          ) : null}

          {!hasQuery && suggestedQueries.length > 0 ? (
            <div
              aria-label="Command palette suggested searches"
              className="flex flex-wrap items-center gap-1.5 border-b border-border bg-panel px-3 py-2"
            >
              {suggestedQueries.map((item) => (
                <button
                  aria-label={item.ariaLabel}
                  className="focus-ring inline-flex items-center gap-1.5 rounded border border-border bg-input px-2 py-1 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                  data-command-palette-suggested-query={item.query}
                  key={item.query}
                  onClick={() => {
                    setQuery(item.query);
                    setGroupFilter(null);
                    inputRef.current?.focus();
                  }}
                  onKeyDown={(event) => event.stopPropagation()}
                  title={item.resultLabel}
                  type="button"
                >
                  <span>{item.label}</span>
                  <span className="numeric rounded border border-border bg-panel px-1 py-0.5 text-[10px] leading-none text-muted">
                    {item.resultCount}
                  </span>
                </button>
              ))}
            </div>
          ) : null}

          {queryInsight ? (
            <div className="flex flex-wrap items-center gap-2 border-b border-border bg-panel px-3 py-2 text-[11px] text-secondary">
              <span className="min-w-0 truncate">
                Best{' '}
                <span className="font-medium text-primary">{queryInsight.primaryTitle}</span>
              </span>
              <span className="max-w-[180px] truncate rounded border border-accent-muted bg-accent-muted/25 px-1.5 py-0.5 leading-none text-accent-hover">
                {queryInsight.matchSource}
              </span>
              <span className="numeric rounded border border-border bg-input px-1.5 py-0.5 leading-none text-muted">
                {queryInsight.resultSummary}
              </span>
              <span className="flex min-w-0 flex-wrap items-center gap-1">
                {groupFilterItems.map((item) => (
                  <button
                    aria-label={item.ariaLabel}
                    aria-pressed={item.active}
                    className={clsx(
                      'focus-ring inline-flex max-w-[150px] items-center gap-1 truncate rounded border px-1.5 py-0.5 leading-none transition-colors duration-150 ease-pro',
                      item.active
                        ? 'border-accent-muted bg-accent-muted/30 text-accent-hover'
                        : 'border-border bg-input text-muted hover:bg-hover hover:text-primary',
                    )}
                    data-command-palette-filter-chip={item.group ?? 'all'}
                    key={item.group ?? 'all'}
                    onClick={() => {
                      setGroupFilter(item.group);
                      inputRef.current?.focus();
                    }}
                    onKeyDown={(event) => event.stopPropagation()}
                    type="button"
                  >
                    <span className="truncate">{item.label}</span>
                    <span className="numeric shrink-0">{item.count}</span>
                  </button>
                ))}
              </span>
            </div>
          ) : null}

          {!listRendered && emptyState ? (
            <div className="px-4 py-8 text-center">
              <p className="text-[13px] font-medium text-primary">{emptyState.title}</p>
              <p className="mx-auto mt-1 max-w-[34ch] text-[12px] text-secondary">{emptyState.body}</p>
              <button
                className="focus-ring mt-3 rounded border border-border px-2.5 py-1 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                onClick={() => {
                  setQuery('');
                  setGroupFilter(null);
                  inputRef.current?.focus();
                }}
                type="button"
              >
                {emptyState.actionLabel}
              </button>
            </div>
          ) : (
            <ul className="min-h-0 flex-1 overflow-y-auto p-1" id={LIST_ID} ref={listRef} role="listbox">
              {matches.map((match, index) => {
                const active = index === activeIndex;
                const { command } = match;
                const canActivateByPointer = canActivatePaletteResultByPointer(matches, index);
                const disabledReasonLabel = commandPaletteDisabledReasonLabel(command);

                const favorite = isFavoriteCommand(favoriteCommandIds, command.id);

                return (
                  <li
                    aria-disabled={!command.enabled}
                    aria-selected={active}
                    className={clsx('group flex items-center gap-1 rounded', active && 'bg-active', !command.enabled && 'cursor-not-allowed')}
                    id={`command-option-${index}`}
                    key={command.id}
                    onMouseMove={() => {
                      if (canActivateByPointer && !active) {
                        setActiveIndex(index);
                      }
                    }}
                    role="option"
                  >
                    <button
                      className={clsx(
                        'flex min-w-0 flex-1 items-center justify-between gap-4 rounded px-2.5 py-2 text-left transition-colors duration-150 ease-pro',
                        active ? 'text-primary' : 'text-secondary',
                        !command.enabled && 'pointer-events-none opacity-40',
                      )}
                      aria-label={commandPaletteOptionAriaLabel(match)}
                      data-active={active}
                      disabled={!command.enabled}
                      onClick={() => runCommand(command)}
                      type="button"
                    >
                      <span className="min-w-0 truncate text-[13px]">{highlightTitle(command.title, match.ranges)}</span>
                      <span className="flex max-w-[300px] shrink-0 items-center gap-2">
                        {match.recent ? (
                          <span className="whitespace-nowrap rounded border border-border bg-input px-1.5 py-0.5 text-[10px] leading-none text-muted">
                            Recent
                          </span>
                        ) : null}
                        {match.matchHint?.kind === 'keyword' ? (
                          <span className="max-w-[126px] truncate rounded border border-accent-muted bg-accent-muted/25 px-1.5 py-0.5 text-[10px] leading-none text-accent-hover">
                            Alias: {match.matchHint.label}
                          </span>
                        ) : null}
                        {disabledReasonLabel ? (
                          <span className="max-w-[156px] truncate rounded border border-border bg-input px-1.5 py-0.5 text-[10px] leading-none text-muted">
                            {disabledReasonLabel}
                          </span>
                        ) : null}
                        <span className="max-w-[90px] truncate text-[11px] text-muted">{command.group}</span>
                        {command.shortcut ? <span className="numeric text-[11px] text-muted">{command.shortcut}</span> : null}
                      </span>
                    </button>
                    <Tooltip content={favorite ? 'Unpin from favorites' : 'Pin to favorites'} side="left">
                      <button
                        aria-label={(favorite ? 'Unpin ' : 'Pin ') + command.title + (favorite ? ' from favorites' : ' to favorites')}
                        aria-pressed={favorite}
                        className={clsx(
                          'focus-ring mr-1 grid h-7 w-7 shrink-0 place-items-center rounded border border-transparent transition-colors duration-150 ease-pro hover:border-border hover:bg-hover',
                          favorite ? 'text-accent-hover' : 'text-muted opacity-50 hover:text-primary hover:opacity-100 group-hover:opacity-100',
                        )}
                        data-command-palette-favorite-toggle={command.id}
                        onClick={(event) => {
                          event.stopPropagation();
                          toggleFavorite(command.id);
                        }}
                        onKeyDown={(event) => event.stopPropagation()}
                        type="button"
                      >
                        <Star aria-hidden="true" className={clsx('h-3.5 w-3.5', favorite && 'fill-accent-hover')} />
                      </button>
                    </Tooltip>
                  </li>
                );
              })}
            </ul>
          )}

          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-border bg-panel-raised px-3 py-1.5 text-[11px] text-muted">
            <span className="flex items-center gap-1">
              <CornerDownLeft aria-hidden="true" className="h-3 w-3" />
              {footerMeta.runHint}
            </span>
            <span className="numeric text-right">{footerMeta.resultSummary} · ↑↓ navigate · ⌥S pin · ⌘/Ctrl+Home/End jump · Esc</span>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
