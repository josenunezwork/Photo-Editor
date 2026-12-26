import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { Keyboard } from '@/ui/icons/moreIcons';

import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { currentPlatformLabel, shortcutDisplayLabel, shortcutGlyphLabel, shortcutPlatform } from '@/lib/shell/keymap';
import {
  countShortcutRows,
  filterShortcutSections,
  shortcutSearchEmptyState,
  shortcutSectionsForContext,
  type ShortcutHelpSection,
} from '@/lib/shell/shortcutHelp';
import { shortcutGestureLabel } from '@/lib/shell/shortcutLabels';
import { SHORTCUT_CONTEXT_LABELS, detectShortcutContext, type ShortcutContext } from '@/lib/shell/shortcutContexts';
import { useEditorStore } from '@/state/editorStore';
import { Dialog, SearchInput, ToggleGroup, type ToggleGroupItem } from '@/ui/primitives';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_CANCEL_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { motionStill } from '@/ui/primitives/motion';
import { DIALOG_SECTION_LABEL_CLASS, DialogEmptyState } from '@/ui/primitives/dialogParts';

import { displayShortcutSections, isDesktopAccountsHost } from './accounts/settingsEntry';
import { SHORTCUT_SHEET_COPY, TRANSFORM_SHORTCUT_HELP } from './ShortcutsDialog.copy';

const BROWSE_CONTEXT_ITEMS: readonly ToggleGroupItem[] = [
  { value: 'editor', label: 'Editor' },
  { value: 'ask', label: 'Ask' },
  { value: 'project', label: 'Project photos' },
];

const KEY_CAP_CLASS =
  'numeric inline-flex min-w-5 items-center justify-center whitespace-nowrap rounded-sm bg-control-fill px-1.5 py-0.5 '
  + 'font-medium text-primary shadow-[inset_0_0_0_1px_var(--hairline),0_1px_0_var(--hairline)]';

const EMPTY_STATE_BUTTON_CLASS =
  `btn btn-quiet focus-ring mo-press ${DIALOG_ACTION_HEIGHT_CLASS} rounded bg-button-fill px-3 text-[12px] font-medium text-primary `
  + 'transition-colors duration-150 ease-pro hover:bg-button-fill-hover';

/** A pure pointer or touch gesture with no keyboard key: shown as muted plain text rather than a key chip. */
export const isGestureShortcut = (shortcut: string) => /^(Release|Drag|Click|Double-click|Pinch)\b/.test(shortcut);

/** A chord whose last part is a pointer gesture ("Alt+click mask", "Space+drag"). */
const isPointerChord = (shortcut: string) => /\+(click|drag|double-click)\b/i.test(shortcut);

/**
 * Formats every key chip under one platform convention:
 * - On Mac: Apple modifier glyphs everywhere (`⌘Enter`, `⇧Arrows`, `⌥-click`, `Space-drag`).
 * - Elsewhere: English modifier words (`Ctrl+Enter`, `Shift+Arrows`, `Alt+click`, `Space+drag`).
 */
export function formatShortcutChip(shortcut: string, platform = currentPlatformLabel()): string {
  const mac = shortcutPlatform(platform) === 'mac';

  if (isPointerChord(shortcut)) {
    if (!mac) return shortcutDisplayLabel(shortcut, platform);
    return shortcutGestureLabel(shortcut, platform).replace(/\+(click|drag|double-click)\b/gi, '-$1');
  }

  return shortcutGlyphLabel(shortcut, platform);
}

export interface ShortcutKeyPart {
  kind: 'key' | 'text';
  text: string;
}

/** What a chord acts on, said in words after its cap: the mask, a thumbnail, the box Enter works in. */
const KEY_WITH_TARGET = /^(\S+)( (?:mask|layer thumbnail|in .+))$/;

/** One cap per key, as on the keyboard: "⇧⌘N" is three, "Ctrl+Shift+N" is three, "⌥-click" is one and what to do with it. */
function chordParts(chord: string): ShortcutKeyPart[] {
  const glyphs = /^([⌃⌥⇧⌘]+)(-(?=.))?(.*)$/u.exec(chord);
  if (glyphs) {
    const [, modifiers, dash, rest] = glyphs;
    return [
      ...Array.from(modifiers!, (text): ShortcutKeyPart => ({ kind: 'key', text })),
      ...(rest ? [{ kind: dash ? 'text' : 'key', text: rest } satisfies ShortcutKeyPart] : []),
    ];
  }
  // A plus with a key on both sides joins two keys; the last one in "Ctrl++" is the key itself.
  return chord.split(/(?<=[^+])\+(?=.)/u).map((text) => ({ kind: /^(?:double-)?(?:click|drag)\b/iu.test(text) ? 'text' : 'key', text }));
}

/** The words of a search, marked where they stand in a row. */
function Marked({ query, text }: { query: string; text: string }) {
  const words = query.trim().split(/\s+/u).filter((word) => word.length > 1);
  if (words.length === 0) return <>{text}</>;
  const escaped = words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'));
  return (
    <>
      {text.split(new RegExp(`(${escaped.join('|')})`, 'iu')).map((piece, index) => (
        index % 2 === 1 ? <mark className="rounded-[2px] bg-accent-surface-strong text-primary" key={index}>{piece}</mark> : piece
      ))}
    </>
  );
}

/** Splits a printed chip into its caps and the words around them. */
export function shortcutKeyParts(chip: string): ShortcutKeyPart[] {
  // A row of bare glyphs ("] [", "← →") is one cap each; "Arrow keys" is a name and stays whole.
  const separator = chip.split(' ').every((token) => Array.from(token).length === 1) && !chip.includes(' / ')
    ? /( )/
    : /( \/ | · )/;
  return chip.split(separator).flatMap((token, index): ShortcutKeyPart[] => {
    if (index % 2 === 1) return [{ kind: 'text', text: token === ' / ' ? 'or' : token.trim() }];
    const target = KEY_WITH_TARGET.exec(token);
    return target
      ? [...chordParts(target[1]!), { kind: 'text', text: target[2]!.trim() }]
      : chordParts(token);
  });
}

/**
 * Splits sections into two contiguous columns balanced by row count so short groups pack cleanly
 * without empty bottom voids while preserving exact reading and DOM order.
 */
function splitSectionsIntoColumns(
  sections: readonly ShortcutHelpSection[],
): [ShortcutHelpSection[], ShortcutHelpSection[]] {
  if (sections.length <= 1) return [[...sections], []];

  const weights = sections.map((section) => section.rows.length + 3);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let bestSplit = 1;
  let bestDiff = Number.POSITIVE_INFINITY;
  let leftWeight = 0;

  for (let index = 1; index < sections.length; index += 1) {
    leftWeight += weights[index - 1] ?? 0;
    const diff = Math.abs(total - 2 * leftWeight);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestSplit = index;
    }
  }

  return [sections.slice(0, bestSplit), sections.slice(bestSplit)];
}

const sheetSections = (context: ShortcutContext) => displayShortcutSections(shortcutSectionsForContext(context), isDesktopAccountsHost(getPlatformHost())).map((section) => (
  section.title === 'Canvas and Pointer'
    ? {
      ...section,
      rows: section.rows.flatMap((row) => {
        if (row.shortcut === 'Enter') {
          return [TRANSFORM_SHORTCUT_HELP.finishDrag, { ...row, action: TRANSFORM_SHORTCUT_HELP.enter }];
        }
        if (row.shortcut === 'Esc' && row.action.startsWith('Cancel a crop')) {
          return [{ ...row, action: TRANSFORM_SHORTCUT_HELP.escape }];
        }
        return [row];
      }),
    }
    : section
));

/**
 * `context` pins the screen (Quick Look opens the sheet itself, over its own dialog); otherwise the sheet reads which
 * screen the keyboard is in at the moment it opens, so "?" lists the keys that work there.
 */
export function ShortcutsDialog({ open, onOpenChange, onSearchAll, context: pinned }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSearchAll?: (words: string) => void;
  context?: ShortcutContext;
}) {
  const hubOpen = useEditorStore((state) => state.hubOpen);
  const detectedContext = useMemo<ShortcutContext>(
    () => pinned ?? (open ? detectShortcutContext(document, hubOpen) : 'editor'),
    [open, pinned, hubOpen],
  );
  const [selectedContext, setSelectedContext] = useState<ShortcutContext | null>(null);
  const context = pinned ?? selectedContext ?? detectedContext;

  const SHORTCUT_SHEET_SECTIONS = useMemo(() => sheetSections(context), [context]);
  const [shortcutSearch, setShortcutSearch] = useState('');
  // The sheet's own search field, not the header's close button: Radix's
  // open-autofocus takes the first tabbable candidate, which is the X, so the
  // first Enter after opening the shortcut map dismissed it.
  const searchRef = useRef<HTMLInputElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const filteredSections = useMemo(
    () => filterShortcutSections(SHORTCUT_SHEET_SECTIONS, shortcutSearch),
    [SHORTCUT_SHEET_SECTIONS, shortcutSearch],
  );
  const [leftSections, rightSections] = useMemo(
    () => splitSectionsIntoColumns(filteredSections),
    [filteredSections],
  );
  const visibleShortcutCount = countShortcutRows(filteredSections);
  const totalShortcutCount = countShortcutRows(SHORTCUT_SHEET_SECTIONS);
  const emptyState = filteredSections.length === 0 ? shortcutSearchEmptyState(shortcutSearch) : null;

  const contextSwitcherItems = useMemo<ToggleGroupItem[]>(() => {
    if (BROWSE_CONTEXT_ITEMS.some((item) => item.value === detectedContext)) {
      return [...BROWSE_CONTEXT_ITEMS];
    }
    return [
      { value: detectedContext, label: SHORTCUT_CONTEXT_LABELS[detectedContext] },
      ...BROWSE_CONTEXT_ITEMS,
    ];
  }, [detectedContext]);

  // The key may belong to another screen: in the editor "rate" finds Desaturate, and the rating keys are Project photos'.
  // A key more than one screen lists counts once, for the first of them.
  const elsewhere = useMemo(() => {
    if (pinned || !shortcutSearch.trim()) return [];
    const listed = new Set(SHORTCUT_SHEET_SECTIONS.flatMap((section) => section.rows.map((row) => row.action)));
    return contextSwitcherItems.flatMap((item) => {
      const other = item.value as ShortcutContext;
      if (other === context) return [];
      const fresh = filterShortcutSections(sheetSections(other), shortcutSearch)
        .flatMap((section) => section.rows)
        .filter((row) => !listed.has(row.action));
      for (const row of fresh) listed.add(row.action);
      return fresh.length > 0 ? [{ context: other, count: fresh.length }] : [];
    });
  }, [SHORTCUT_SHEET_SECTIONS, context, contextSwitcherItems, pinned, shortcutSearch]);

  useEffect(() => {
    if (!open) {
      setShortcutSearch('');
      setSelectedContext(null);
    }
  }, [open]);

  // New rows start at the top. The dialog body scrolls, not this sheet, so a screen or search changed
  // halfway down would otherwise open on the middle of its list.
  useLayoutEffect(() => {
    const scroller = sheetRef.current?.parentElement;
    if (scroller) scroller.scrollTop = 0;
  }, [context, shortcutSearch]);

  // F1 opened the sheet, so F1 closes it. The global keymap stands down while a
  // modal is open, so without this the key reached the browser's Help.
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'F1' || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey
        || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      onOpenChange(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onOpenChange]);

  const clearShortcutSearch = () => {
    searchRef.current?.focus({ preventScroll: true });
    setShortcutSearch('');
  };

  const showElsewhere = (next: ShortcutContext) => {
    // The button leaves with the empty state, so hand focus to the field first.
    searchRef.current?.focus({ preventScroll: true });
    setSelectedContext(next);
  };

  const renderSection = (section: ShortcutHelpSection) => (
    <section className="space-y-2" data-shortcut-section={section.title} key={section.title}>
      <h3 className={`${DIALOG_SECTION_LABEL_CLASS} border-b border-hairline pb-1.5`}>
        {section.title}
      </h3>
      <div className="space-y-1">
        {section.rows.map((row) => {
          const gesture = isGestureShortcut(row.shortcut);
          return (
            <div
              className="-mx-1.5 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded px-1.5 py-0.5 text-[12px] transition-colors duration-[var(--mo-hover)] ease-pro hover:bg-control-fill"
              key={row.action + row.shortcut}
            >
              <span className="min-w-0 leading-4 text-secondary"><Marked query={shortcutSearch} text={row.action} /></span>
              {gesture ? (
                <span className="text-right text-[11px] leading-4 text-muted">{row.shortcut}</span>
              ) : (
                <kbd className="flex max-w-[212px] flex-wrap items-center justify-end gap-1 font-sans text-[11px] leading-4">
                  {shortcutKeyParts(formatShortcutChip(row.shortcut)).map((part, index) => (
                    part.kind === 'key' ? (
                      <span className={KEY_CAP_CLASS} data-key-cap="true" key={index}>{part.text}</span>
                    ) : (
                      <span className="text-muted" key={index}>{part.text}</span>
                    )
                  ))}
                </kbd>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );

  // Set by hand: `scrollIntoView` would also move the page behind the dialog.
  const showSection = (title: string) => {
    const scroller = sheetRef.current?.parentElement;
    const section = [...sheetRef.current?.querySelectorAll<HTMLElement>('[data-shortcut-section]') ?? []]
      .find((node) => node.dataset.shortcutSection === title);
    if (!scroller || !section) return;
    const bar = searchRef.current?.closest('.sticky')?.getBoundingClientRect().height ?? 0;
    scroller.scrollTo({
      behavior: motionStill() ? 'auto' : 'smooth',
      top: scroller.scrollTop + section.getBoundingClientRect().top - scroller.getBoundingClientRect().top - bar - 4,
    });
  };

  const elsewhereButtons = (label: (count: number, screen: string) => string) => elsewhere.map((other) => (
    <button
      className={EMPTY_STATE_BUTTON_CLASS}
      key={other.context}
      onClick={() => showElsewhere(other.context)}
      type="button"
    >
      {label(other.count, SHORTCUT_CONTEXT_LABELS[other.context])}
    </button>
  ));

  const footer = (
    <button
      className={DIALOG_CANCEL_BUTTON_CLASS}
      onClick={() => onOpenChange(false)}
      type="button"
    >
      Close
    </button>
  );

  return (
    <Dialog
      footer={footer}
      icon={Keyboard}
      initialFocusRef={searchRef}
      onOpenChange={onOpenChange}
      open={open}
      subtitle={`Keys for ${SHORTCUT_CONTEXT_LABELS[context]}`}
      // One height whatever is listed, so typing a search or changing screens never moves the field under the pointer.
      // Quick Look's handful of rows keep their own height.
      surfaceClassName={pinned ? undefined : 'h-[min(720px,calc(100vh-24px))] [&>.overflow-y-auto]:flex-1'}
      surfaceWidthClass="w-[min(45rem,calc(100vw-24px))]"
      title="Keyboard Shortcuts"
      tone="tool"
    >
      {/* `cq-inline` makes the grid below branch on the width this body really
          has. The sheet used `sm:`, a VIEWPORT breakpoint that is true on every
          desktop however narrow the 420px surface was, so 59 rows rendered
          two-up in ~180px columns and the sheet could not print its own
          sentences. */}
      <div className="cq-inline space-y-4" data-shortcuts-context={context} ref={sheetRef}>
        <div className="sticky -top-4 z-10 -mx-4 -mt-4 flex flex-wrap items-center gap-2 bg-elevated px-4 pb-3 pt-4">
          {/* The primitive, not a hand-rolled copy of it: it owns the frame, the
              field that fills the frame, the named clear button and the
              coarse-pointer floor, so no height is passed through `className`. */}
          <SearchInput
            className="min-w-[14rem] flex-1"
            clearLabel="Clear shortcut search"
            countLabel={`${visibleShortcutCount.toString()} of ${totalShortcutCount.toString()}`}
            inputRef={searchRef}
            label="Search keyboard shortcuts"
            onChange={setShortcutSearch}
            onClear={clearShortcutSearch}
            placeholder="Search shortcuts"
            value={shortcutSearch}
          />
          {!pinned ? (
            <ToggleGroup
              coarse="floor"
              items={contextSwitcherItems}
              label="Shortcut context"
              onValueChange={(next) => setSelectedContext(next as ShortcutContext)}
              value={context}
            />
          ) : null}
          {SHORTCUT_SHEET_SECTIONS.length > 3 && !shortcutSearch.trim() ? (
            <nav aria-label="Shortcut groups" className="-mx-2 flex basis-full flex-wrap gap-x-0.5">
              {SHORTCUT_SHEET_SECTIONS.map((section) => (
                <button
                  className="btn btn-ghost focus-ring mo-press h-6 rounded px-2 text-[12px] text-secondary transition-colors duration-[var(--mo-hover)] ease-pro hover:bg-button-fill hover:text-primary"
                  key={section.title}
                  onClick={() => showSection(section.title)}
                  type="button"
                >
                  {section.title}
                </button>
              ))}
            </nav>
          ) : null}
        </div>
        {emptyState ? (
          <DialogEmptyState
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                {elsewhereButtons(SHORTCUT_SHEET_COPY.showElsewhere)}
                {onSearchAll ? (
                  <button
                    className={EMPTY_STATE_BUTTON_CLASS}
                    onClick={() => { onOpenChange(false); onSearchAll(shortcutSearch.trim()); }}
                    type="button"
                  >
                    {SHORTCUT_SHEET_COPY.searchAll(shortcutSearch.trim())}
                  </button>
                ) : null}
                <button
                  className={EMPTY_STATE_BUTTON_CLASS}
                  onClick={clearShortcutSearch}
                  type="button"
                >
                  {emptyState.actionLabel}
                </button>
              </div>
            }
            spot="searchMiss"
            message={elsewhere.length > 0 ? SHORTCUT_SHEET_COPY.noneHere(shortcutSearch.trim(), SHORTCUT_CONTEXT_LABELS[context]) : emptyState.body}
          />
        ) : (
          <div className="cq-grid-pair grid items-start gap-x-6 gap-y-5 pb-2 pr-1">
            <div className={rightSections.length === 0 ? 'col-span-full space-y-5' : 'space-y-5'}>
              {leftSections.map(renderSection)}
            </div>
            {rightSections.length > 0 ? (
              <div className="space-y-5">
                {rightSections.map(renderSection)}
              </div>
            ) : null}
            {elsewhere.length > 0 ? (
              <div className="col-span-full flex flex-wrap gap-2">
                {elsewhereButtons(SHORTCUT_SHEET_COPY.showMoreElsewhere)}
              </div>
            ) : null}
          </div>
        )}
      </div>
    </Dialog>
  );
}
