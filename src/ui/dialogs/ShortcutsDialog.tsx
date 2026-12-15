import { Fragment, useEffect, useMemo, useRef, useState } from 'react';

import { Keyboard, Search } from 'lucide-react';

import { countNoun } from '@/lib/shell/copyFormat';
import {
  countShortcutRows,
  currentPlatformLabel,
  filterShortcutSections,
  shortcutDisplayLabel,
  shortcutGlyphLabel,
  shortcutPlatform,
  shortcutSearchEmptyState,
  shortcutSectionsForContext,
  type ShortcutHelpSection,
} from '@/lib/shell/keymap';
import { shortcutGestureLabel } from '@/lib/shell/shortcutLabels';
import { SHORTCUT_CONTEXT_LABELS, detectShortcutContext, type ShortcutContext } from '@/lib/shell/shortcutContexts';
import { useEditorStore } from '@/state/editorStore';
import { Dialog, SearchInput, ToggleGroup, type ToggleGroupItem } from '@/ui/primitives';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, DialogEmptyState } from '@/ui/primitives/dialogParts';

import { TRANSFORM_SHORTCUT_HELP } from './ShortcutsDialog.copy';

const MAC_MODIFIER_GLYPHS: Readonly<Record<string, string>> = {
  Ctrl: '⌃',
  Alt: '⌥',
  Option: '⌥',
  Shift: '⇧',
  Cmd: '⌘',
};

const MAC_MODIFIER_ORDER = ['Ctrl', 'Alt', 'Shift', 'Cmd'];

const BROWSE_CONTEXT_ITEMS: readonly ToggleGroupItem[] = [
  { value: 'editor', label: 'Editor' },
  { value: 'ask', label: 'Ask' },
  { value: 'project', label: 'Projects' },
];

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

  const glyph = shortcutGlyphLabel(shortcut, platform);
  if (!mac) return glyph;

  // `shortcutGlyphLabel` leaves multi-key names such as `Shift+Arrows` with English modifier words;
  // normalize any remaining modifier prefix so Mac chips never mix glyphs and words.
  return glyph.split(' / ').map((chord) => {
    const parts = chord.split('+');
    if (parts.length < 2) return chord;
    const key = parts[parts.length - 1] ?? '';
    const mods = parts.slice(0, -1);
    if (!key || !mods.every((mod) => mod in MAC_MODIFIER_GLYPHS)) return chord;
    const ordered = [...new Set(mods.map((mod) => (mod === 'Option' ? 'Alt' : mod)))]
      .sort((a, b) => MAC_MODIFIER_ORDER.indexOf(a) - MAC_MODIFIER_ORDER.indexOf(b));
    return ordered.map((mod) => MAC_MODIFIER_GLYPHS[mod]).join('') + key;
  }).join(' / ');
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

const sheetSections = (context: ShortcutContext) => shortcutSectionsForContext(context).map((section) => (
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
export function ShortcutsDialog({ open, onOpenChange, context: pinned }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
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

  useEffect(() => {
    if (!open) {
      setShortcutSearch('');
      setSelectedContext(null);
    }
  }, [open]);

  const clearShortcutSearch = () => {
    searchRef.current?.focus({ preventScroll: true });
    setShortcutSearch('');
  };

  const renderSection = (section: ShortcutHelpSection) => (
    <section className="space-y-2" key={section.title}>
      <h3 className={`${DIALOG_SECTION_LABEL_CLASS} border-b border-hairline pb-1.5`}>
        {section.title}
      </h3>
      <div className="space-y-1">
        {section.rows.map((row) => {
          const gesture = isGestureShortcut(row.shortcut);
          const chipLabel = gesture ? row.shortcut : formatShortcutChip(row.shortcut);
          return (
            <div
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-0.5 text-[12px]"
              key={row.action + row.shortcut}
            >
              <span className="min-w-0 leading-4 text-secondary">{row.action}</span>
              {gesture ? (
                <span className="text-right text-[11px] leading-4 text-muted">{row.shortcut}</span>
              ) : (
                <kbd
                  className={
                    'numeric rounded-[5px] bg-control-fill px-1.5 py-0.5 ' +
                    'text-[11px] font-medium leading-4 text-primary ' +
                    'shadow-[inset_0_0_0_1px_var(--hairline),0_1px_0_var(--hairline)] ' +
                    (chipLabel.length > 24
                      ? 'inline-block max-w-[196px] text-right'
                      : 'inline-flex items-center justify-center whitespace-nowrap')
                  }
                >
                  {chipLabel.length > 24 && chipLabel.includes(' / ')
                    ? chipLabel.split(' / ').map((part, index) => (
                      <Fragment key={`${part}-${index.toString()}`}>
                        {index > 0 ? ' / ' : null}
                        <span className="whitespace-nowrap">{part}</span>
                      </Fragment>
                    ))
                    : chipLabel}
                </kbd>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );

  const footer = (
    <button
      className={DIALOG_SUBMIT_BUTTON_CLASS}
      onClick={() => onOpenChange(false)}
      type="button"
    >
      Done
    </button>
  );

  return (
    <Dialog
      footer={footer}
      icon={Keyboard}
      initialFocusRef={searchRef}
      onOpenChange={onOpenChange}
      open={open}
      subtitle={`Showing the keys for ${SHORTCUT_CONTEXT_LABELS[context]} · ${countNoun(totalShortcutCount, 'shortcut')}`}
      surfaceWidthClass="w-[min(720px,calc(100vw-24px))]"
      title="Keyboard Shortcuts"
      tone="tool"
    >
      {/* `cq-inline` makes the grid below branch on the width this body really
          has. The sheet used `sm:`, a VIEWPORT breakpoint that is true on every
          desktop however narrow the 420px surface was, so 59 rows rendered
          two-up in ~180px columns and the sheet could not print its own
          sentences. */}
      <div className="cq-inline space-y-4" data-shortcuts-context={context}>
        <div className="flex flex-wrap items-center gap-2">
          {/* The primitive, not a hand-rolled copy of it: it owns the frame, the
              field that fills the frame, the named clear button and the
              coarse-pointer floor, so no height is passed through `className`. */}
          <SearchInput
            className="min-w-0 flex-1"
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
        </div>
        {emptyState ? (
          <DialogEmptyState
            action={
              <button
                className={`focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded bg-control-fill px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover`}
                onClick={clearShortcutSearch}
                type="button"
              >
                {emptyState.actionLabel}
              </button>
            }
            icon={Search}
            message={emptyState.body}
          />
        ) : (
          <div className="cq-grid-pair grid max-h-[min(60vh,calc(100dvh-280px))] items-start gap-x-6 gap-y-5 overflow-y-auto pb-2 pr-1">
            <div className={rightSections.length === 0 ? 'col-span-full space-y-5' : 'space-y-5'}>
              {leftSections.map(renderSection)}
            </div>
            {rightSections.length > 0 ? (
              <div className="space-y-5">
                {rightSections.map(renderSection)}
              </div>
            ) : null}
          </div>
        )}
      </div>
    </Dialog>
  );
}
