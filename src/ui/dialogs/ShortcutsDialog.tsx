import { useEffect, useMemo, useRef, useState } from 'react';

import { Search } from 'lucide-react';

import {
  countShortcutRows,
  filterShortcutSections,
  shortcutGlyphLabel,
  shortcutSearchEmptyState,
  shortcutSectionsForContext,
} from '@/lib/shell/keymap';
import { shortcutGestureLabel } from '@/lib/shell/shortcutLabels';
import { SHORTCUT_CONTEXT_LABELS, detectShortcutContext, type ShortcutContext } from '@/lib/shell/shortcutContexts';
import { useEditorStore } from '@/state/editorStore';
import { Dialog, SearchInput } from '@/ui/primitives';

import { TRANSFORM_SHORTCUT_HELP } from './ShortcutsDialog.copy';

/** A mouse gesture, not a key: shown as plain text rather than a key chip. */
const isGestureShortcut = (shortcut: string) => /^(Release|Drag|Click|Double-click)\b/.test(shortcut);

/** A chord whose last part is a mouse gesture ("Alt+click mask"): a Mac spells the modifiers as glyphs. */
const isModifierGesture = (shortcut: string) => /\+(click|drag|double-click)\b/i.test(shortcut);

const sheetSections = (context: ShortcutContext) => shortcutSectionsForContext(context).map(section => section.title === 'Canvas and Pointer'
  ? {
    ...section,
    rows: section.rows.flatMap(row => {
      if (row.shortcut === 'Enter') {
        return [TRANSFORM_SHORTCUT_HELP.finishDrag, { ...row, action: TRANSFORM_SHORTCUT_HELP.enter }];
      }
      if (row.shortcut === 'Esc' && row.action.startsWith('Cancel a crop')) {
        return [{ ...row, action: TRANSFORM_SHORTCUT_HELP.escape }];
      }
      return [row];
    }),
  }
  : section);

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
  const context = useMemo<ShortcutContext>(
    () => pinned ?? (open ? detectShortcutContext(document, hubOpen) : 'editor'),
    [open, pinned, hubOpen],
  );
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
  const visibleShortcutCount = countShortcutRows(filteredSections);
  const totalShortcutCount = countShortcutRows(SHORTCUT_SHEET_SECTIONS);
  const emptyState = filteredSections.length === 0 ? shortcutSearchEmptyState(shortcutSearch) : null;

  useEffect(() => {
    if (!open) {
      setShortcutSearch('');
    }
  }, [open]);

  const clearShortcutSearch = () => {
    searchRef.current?.focus({ preventScroll: true });
    setShortcutSearch('');
  };

  return (
    <Dialog
      initialFocusRef={searchRef}
      onOpenChange={onOpenChange}
      open={open}
      surfaceWidthClass="w-[min(720px,calc(100vw-24px))]"
      title="Keyboard Shortcuts"
    >
      {/* `cq-inline` makes the grid below branch on the width this body really
          has. The sheet used `sm:`, a VIEWPORT breakpoint that is true on every
          desktop however narrow the 420px surface was, so 59 rows rendered
          two-up in ~180px columns and the sheet could not print its own
          sentences. */}
      <div className="cq-inline space-y-3">
        <p className="text-[11px] text-muted" data-shortcuts-context={context}>
          {'Showing the keys for ' + SHORTCUT_CONTEXT_LABELS[context] + '.'}
        </p>
        {/* The primitive, not a hand-rolled copy of it: it owns the frame, the
            field that fills the frame, the named clear button and the
            coarse-pointer floor, so no height is passed through `className`. */}
        <SearchInput
          clearLabel="Clear shortcut search"
          countLabel={visibleShortcutCount.toString() + ' of ' + totalShortcutCount.toString()}
          inputRef={searchRef}
          label="Search keyboard shortcuts"
          onChange={setShortcutSearch}
          onClear={clearShortcutSearch}
          placeholder="Search shortcuts"
          value={shortcutSearch}
        />
        {emptyState ? (
          <div className="rounded border border-dashed border-border bg-input px-3 py-8 text-center">
            <Search aria-hidden="true" className="mx-auto mb-2 h-5 w-5 text-muted" />
            <div className="text-[12px] font-medium text-secondary">{emptyState.title}</div>
            <div className="mx-auto mt-1 max-w-[300px] text-[11px] leading-4 text-muted">{emptyState.body}</div>
            <button
              className="focus-ring mt-3 h-8 rounded border border-border bg-panel px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
              onClick={clearShortcutSearch}
              type="button"
            >
              {emptyState.actionLabel}
            </button>
          </div>
        ) : (
          <div className="cq-grid-pair grid max-h-[min(64vh,calc(100dvh-220px))] gap-3 overflow-y-auto pr-1">
            {filteredSections.map((section) => (
              <div className="rounded border border-border bg-input px-3 py-2" key={section.title}>
                <div className="text-[12px] font-medium text-primary">{section.title}</div>
                <div className="mt-2 space-y-1">
                  {section.rows.map((row) => (
                    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 text-[11px]" key={row.action + row.shortcut}>
                      <span className="min-w-0 leading-4 text-secondary">{row.action}</span>
                      {isGestureShortcut(row.shortcut) ? (
                        <span className="text-[10px] text-muted">{row.shortcut}</span>
                      ) : isModifierGesture(row.shortcut) ? (
                        <kbd className="numeric rounded border border-border bg-panel px-1.5 py-0.5 text-[10px] text-primary">{shortcutGestureLabel(row.shortcut)}</kbd>
                      ) : (
                        <kbd className="numeric rounded border border-border bg-panel px-1.5 py-0.5 text-[10px] text-primary">{shortcutGlyphLabel(row.shortcut)}</kbd>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </Dialog>
  );
}
