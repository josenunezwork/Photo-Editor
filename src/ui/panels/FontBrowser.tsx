import { Suspense, useRef, useState } from 'react';

import * as Popover from '@radix-ui/react-popover';
import { clsx } from 'clsx';
import { ChevronDown, TriangleAlert } from 'lucide-react';

import { FALLBACK_FONT_CATALOG, primaryFontFamily } from '@/lib/shell/fontCatalog';
import { missingFontSubstitute } from '@/lib/text/fontPresence';
import type { TextFormatRange } from '@/lib/text/textRunFormatting';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { POPOVER_COLLISION_PADDING } from '@/ui/primitives/menuStyles';

const FontList = retryableSurface(async () => ({ default: (await import('./FontList')).FontList }), 'Fonts', 'inline');

interface FontBrowserProps {
  align?: 'start' | 'end';
  disabled?: boolean;
  /** What this font is for, when a surface has more than one. */
  label?: string;
  /** The letters this sets use different fonts: the trigger shows "—" and no font is marked as chosen. */
  mixed?: boolean;
  onChange: (fontFamily: string) => void;
  /** Called when the popover closes, when the caller wants to restore focus elsewhere (e.g. an inline canvas edit). */
  onClose?: () => void;
  /** Shown while `value` is empty. */
  placeholder?: string;
  /** Resting on a font shows it on the selected text, or on the letters in `range` alone. */
  previewOnText?: { readonly range: TextFormatRange | null };
  triggerClassName?: string;
  value: string;
}

export function FontBrowser({ align = 'end', disabled = false, label = 'Font', mixed = false, onChange, onClose, placeholder, previewOnText, triggerClassName, value }: FontBrowserProps) {
  const [open, setOpen] = useState(false);
  const interactedOutsideRef = useRef(false);
  const missing = !mixed && value !== '' && missingFontSubstitute(value) !== null;
  const chosen = FALLBACK_FONT_CATALOG.find((entry) => entry.value === value);
  const selectedLabel = mixed ? '—' : chosen?.label ?? (value === '' && placeholder ? placeholder : primaryFontFamily(value));
  // A ready-made choice is a list of fonts by design: it is only missing when a document asked for one by name.
  const flagged = missing && !chosen;

  return (
    <Popover.Root onOpenChange={(nextOpen) => { if (nextOpen) interactedOutsideRef.current = false; setOpen(nextOpen); }} open={open}>
      <Popover.Trigger asChild>
        <button
          aria-label={label + ': ' + (mixed ? 'Mixed' : selectedLabel) + (flagged ? ', not on this device' : '')}
          className={clsx(
            'btn btn-quiet focus-ring mo-press flex h-7 min-w-0 items-center justify-between gap-2 rounded border border-transparent bg-button-fill px-2 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover',
            triggerClassName,
          )}
          data-font-browser-trigger="true"
          disabled={disabled}
          onPointerEnter={() => { void FontList.preload(); }}
          type="button"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="min-w-0 truncate" style={{ fontFamily: value }}>{selectedLabel}</span>
            {flagged ? <TriangleAlert aria-hidden="true" className="h-3 w-3 shrink-0 text-ask" data-font-missing="true" /> : null}
          </span>
          <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align={align}
          aria-label="Font browser"
          className="z-dialog flex max-h-[var(--radix-popover-content-available-height)] w-[320px] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-dialog bg-elevated p-2.5 text-[12px] text-primary [box-shadow:var(--shadow-dialog)]"
          collisionPadding={POPOVER_COLLISION_PADDING}
          data-gimpshop-focus-layer="true"
          onCloseAutoFocus={(event) => {
            const outside = interactedOutsideRef.current;
            interactedOutsideRef.current = false;
            if (!onClose || outside) return;
            event.preventDefault();
            onClose();
          }}
          onInteractOutside={() => { interactedOutsideRef.current = true; }}
          sideOffset={6}
        >
          <Suspense fallback={<div className="h-[460px]" />}>
            <FontList mixed={mixed} onPick={(fontFamily) => { setOpen(false); onChange(fontFamily); }} previewOnText={previewOnText} value={value} />
          </Suspense>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
