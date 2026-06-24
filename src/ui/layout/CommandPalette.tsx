import { Fragment, useEffect, useMemo, useRef, useState } from 'react';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import { clsx } from 'clsx';
import { CircleX, CornerDownLeft, Search, X } from 'lucide-react';

import {
  canActivatePaletteResultByPointer,
  commandPaletteClearQueryMeta,
  commandPaletteCloseMeta,
  commandPaletteDisabledReasonLabel,
  commandPaletteEmptyState,
  commandPaletteFooterMeta,
  commandPaletteOptionAriaLabel,
  firstActiveResultIndex,
  nextActiveResultIndex,
  rankPaletteCommands,
  type MatchRange,
  type PaletteCommand,
} from '@/lib/commandPalette';
import { loadRecentCommands, persistRecentCommands, recentCommandsWith } from '@/lib/recentCommands';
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
  const [recentCommandIds, setRecentCommandIds] = useState<string[]>(() => loadRecentCommands());
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const matches = useMemo(() => rankPaletteCommands(commands, query, 60, recentCommandIds), [commands, query, recentCommandIds]);
  const emptyState = commandPaletteEmptyState(query);
  const footerMeta = commandPaletteFooterMeta(matches, commands.length, query, activeIndex);
  const clearMeta = commandPaletteClearQueryMeta(query);
  const closeMeta = commandPaletteCloseMeta();
  const hasQuery = query.trim().length > 0;
  // The listbox popup is only in the DOM when we are not showing the empty
  // state; aria-expanded / aria-controls must reflect that to stay valid.
  const listRendered = !(matches.length === 0 && emptyState);

  useEffect(() => {
    if (open) {
      setQuery('');
      setRecentCommandIds(loadRecentCommands());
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

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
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
    }
  };

  return (
    <DialogPrimitive.Root onOpenChange={onOpenChange} open={open}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/55" />
        <DialogPrimitive.Content
          aria-label="Command palette"
          className="fixed left-1/2 top-[12vh] z-50 flex max-h-[70vh] w-[min(640px,92vw)] -translate-x-1/2 flex-col overflow-hidden rounded-lg border border-border bg-panel text-primary shadow-2xl shadow-black/50"
          onKeyDown={handleKeyDown}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            inputRef.current?.focus();
          }}
        >
          <DialogPrimitive.Title className="sr-only">Command palette</DialogPrimitive.Title>
          <DialogPrimitive.Description className="sr-only">
            Search and run any tool, adjustment, or menu command.
          </DialogPrimitive.Description>

          <div className="flex items-center gap-2 border-b border-border bg-panel-raised px-3">
            <Search aria-hidden="true" className="h-4 w-4 shrink-0 text-muted" />
            <input
              aria-activedescendant={activeIndex >= 0 ? `command-option-${activeIndex}` : undefined}
              aria-autocomplete="list"
              aria-controls={listRendered ? LIST_ID : undefined}
              aria-expanded={listRendered}
              className="h-12 flex-1 bg-transparent text-[13px] text-primary outline-none placeholder:text-muted"
              onChange={(event) => setQuery(event.currentTarget.value)}
              placeholder="Search commands, tools, and filters…"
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

          {!listRendered && emptyState ? (
            <div className="px-4 py-8 text-center">
              <p className="text-[13px] font-medium text-primary">{emptyState.title}</p>
              <p className="mx-auto mt-1 max-w-[34ch] text-[12px] text-secondary">{emptyState.body}</p>
              <button
                className="focus-ring mt-3 rounded border border-border px-2.5 py-1 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                onClick={() => {
                  setQuery('');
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

                return (
                  <li
                    aria-disabled={!command.enabled}
                    aria-selected={active}
                    className={clsx(!command.enabled && 'cursor-not-allowed')}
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
                        'flex w-full items-center justify-between gap-4 rounded px-2.5 py-2 text-left transition-colors duration-100 ease-pro',
                        active ? 'bg-active text-primary' : 'text-secondary',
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
            <span className="numeric text-right">{footerMeta.resultSummary} · ↑↓ navigate · ⌘/Ctrl+Home/End jump · Esc</span>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
