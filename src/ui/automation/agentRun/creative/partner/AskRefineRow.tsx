import { useEffect, useId, useState, type ReactNode } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { busyRefusal, BUSY_REFUSED_CLASS } from '@/ui/primitives/busyRefusal';
import {
  askRefineRow,
  askRefineRowSplit,
  type AskRefineChip,
  type AskRefineDoubt,
  type AskRefineNotDoneChip,
  type AskRefineReasonId,
  type AskRefineRowView,
} from './askRefineRowModel';
import { ASK_REFINE_ROW_COPY as COPY } from './askRefineRowCopy';

export { askRefineRow };
export type { AskRefineChip, AskRefineDoubt, AskRefineNotDoneChip, AskRefineReasonId, AskRefineRowView };

/** Quiet floating chip on the photo side, matching the result bar's surface and touch floor. */
const QUIET_CHIP_CLASS = `focus-ring floating-material inline-flex h-6 max-w-full items-center justify-center gap-1.5 rounded-full border border-border px-2.5 text-[12px] font-medium leading-4 text-secondary shadow-sm transition-colors duration-150 mo-press ease-pro hover:bg-hover hover:text-primary ${BUSY_REFUSED_CLASS} [@media(pointer:coarse)]:min-h-11`;

/**
 * Engine doubt chip: the quiet chip with a 1 px Ask edge and no fill, so the result bar's Keep stays the only filled
 * control beneath it; truncates long findings to one line.
 */
const ASK_EDGE_CHIP_CLASS = `focus-ring ask-focus-ring floating-material inline-flex h-6 max-w-64 items-center justify-center gap-1.5 rounded-full border border-ask px-2.5 text-[12px] font-medium leading-4 text-primary shadow-sm transition-colors duration-150 mo-press ease-pro hover:bg-hover ${BUSY_REFUSED_CLASS} [@media(pointer:coarse)]:min-h-11`;

/** The "More…" list: one quiet row per chip it holds, opening above the row toward the photo. */
const MORE_MENU_CLASS = 'floating-material z-50 flex min-w-40 flex-col gap-0.5 rounded-lg border border-border p-1 shadow-md';
const MORE_ITEM_CLASS = 'focus-ring ask-focus-ring flex h-7 cursor-default select-none items-center justify-between gap-2 rounded px-2 text-[12px] font-medium leading-4 text-secondary outline-none data-[highlighted]:bg-hover data-[highlighted]:text-primary aria-disabled:text-[var(--button-disabled-text)] [@media(pointer:coarse)]:min-h-11';

const QUIET_PAID_TAG_CLASS = 'shrink-0 rounded-full bg-button-fill px-1.5 text-[11px] leading-4 text-primary';

export interface AskRefineRowProps {
  /** Plain data describing the unkept result currently on the photo. */
  readonly view: AskRefineRowView;
  /** Stable identifier for the current draft; changing it clears the transient "Only here" hint. */
  readonly draftKey?: string | null;
  /** True while a request or Keep is running; chips stay mounted with aria-disabled so focus never drops. */
  readonly busy?: boolean;
  /** Caller-owned refusal sentence; refuses chips while keeping them focusable. */
  readonly blockedReason?: string | null;
  /** Caller-owned hold line (for example `GeneralImagePaidHoldDisclosure` with `correctionHoldSummary`). */
  readonly paidHoldNotice?: ReactNode;
  /** Optional external description id linked to sending chips. */
  readonly describedBy?: string;
  /** Sends follow-up words (Less, More, Try: part, Edges, Colour). */
  readonly onSend: (text: string) => void;
  /** Reports a quarter-step (±0.25) on a scalable device draft so the strength slider agrees with Less/More. */
  readonly onNudge?: (delta: -0.25 | 0.25) => void;
  /** Re-scopes the current draft immediately when "Only here" is clicked with an existing mark. */
  readonly onScope: () => void;
  /** Optional notification after "Only here" shows the no-mark hint (nothing is sent). */
  readonly onScopeNeedMark?: () => void;
  /** Runs Try again (device: same words at default strength; engine: a new try joining the versions strip). */
  readonly onTryAgain: () => void;
  /** Runs the engine's own doubt repair once when the Ask-filled doubt chip is clicked. */
  readonly onRepair?: () => void;
  /** Arms subject re-picking when "Wrong subject? Click it" is clicked on a subject-and-background draft. */
  readonly onPickSubject?: () => void;
  /** Extra classes on the outer container. */
  readonly className?: string;
}

function chipTitle(chip: AskRefineChip, blockedReason: string | null): string | undefined {
  if (blockedReason) return blockedReason;
  if (chip.kind === 'repair') return chip.paid ? `${chip.label} — ${COPY.paidTitle}` : chip.label;
  return chip.paid ? COPY.paidTitle : undefined;
}

/**
 * One row of quiet correction chips sitting directly above the photo result bar.
 * Every chip means "change this draft": the first Fix/Try chip, Only here and Try again; the rest sit behind "More…".
 */
export function AskRefineRow({
  view,
  draftKey = null,
  busy = false,
  blockedReason = null,
  paidHoldNotice = null,
  describedBy,
  onSend,
  onNudge,
  onScope,
  onScopeNeedMark,
  onTryAgain,
  onRepair,
  onPickSubject,
  className,
}: AskRefineRowProps) {
  const chips = askRefineRow(view);
  const { shown, more } = askRefineRowSplit(chips);
  const [scopeHint, setScopeHint] = useState(false);
  const hintId = useId();
  const blockedId = useId();

  useEffect(() => {
    setScopeHint(false);
  }, [draftKey, view.hasMark]);

  const hintVisible = scopeHint && !view.hasMark;
  const rowRefused = busy || blockedReason !== null;
  // With the amount on the bar and nothing else to offer, no empty row floats over the photo.
  if (chips.length === 0 && !hintVisible && !blockedReason && !paidHoldNotice) return null;

  const activate = (chip: AskRefineChip) => {
    if (chip.action === 'repair') {
      setScopeHint(false);
      onRepair?.();
      return;
    }
    if (chip.action === 'pick-subject') {
      setScopeHint(false);
      onPickSubject?.();
      return;
    }
    if (chip.action === 'send') {
      setScopeHint(false);
      onSend(chip.text);
      if ('nudge' in chip && chip.nudge !== undefined) onNudge?.(chip.nudge);
      return;
    }
    if (chip.action === 'scope') {
      if (chip.ready) {
        setScopeHint(false);
        onScope();
      } else {
        setScopeHint(true);
        onScopeNeedMark?.();
      }
      return;
    }
    setScopeHint(false);
    onTryAgain();
  };

  return (
    <div
      data-ask-refine-container="true"
      className={`pointer-events-auto flex w-full max-w-[640px] flex-col items-center gap-1${className ? ` ${className}` : ''}`}
    >
      {hintVisible ? (
        <p
          id={hintId}
          role="status"
          data-ask-refine-scope-hint="true"
          className="floating-material rounded-full border border-border px-2.5 py-0.5 text-[11px] leading-4 text-primary shadow-sm"
        >
          {COPY.onlyHereHint}
        </p>
      ) : null}
      {blockedReason ? (
        <p
          id={blockedId}
          data-ask-refine-blocked="true"
          className="floating-material rounded-full border border-border px-2.5 py-0.5 text-[11px] leading-4 text-secondary shadow-sm"
        >
          {blockedReason}
        </p>
      ) : null}
      {paidHoldNotice ? (
        <div data-ask-refine-paid-hold="true" className="floating-material rounded-full border border-border px-2.5 py-0.5 text-center shadow-sm">
          {paidHoldNotice}
        </div>
      ) : null}
      <div
        role="group"
        aria-label={COPY.group}
        data-ask-refine-row="true"
        className="flex w-full flex-wrap items-center justify-center gap-1.5"
      >
        {shown.map(chip => {
          const refused = rowRefused || Boolean(chip.disabled);
          const chipDescribedBy = [
            describedBy,
            blockedReason ? blockedId : null,
            chip.kind === 'only-here' && hintVisible ? hintId : null,
          ].filter(Boolean).join(' ') || undefined;
          const refusal = busyRefusal(refused, () => activate(chip), chipTitle(chip, blockedReason));
          const isAskFilled = chip.emphasis === 'ask';

          return (
            <button
              key={chip.id}
              type="button"
              data-ask-refine-chip={chip.id}
              data-ask-refine-kind={chip.kind}
              data-ask-refine-emphasis={chip.emphasis}
              aria-label={chip.ariaLabel}
              aria-describedby={chipDescribedBy}
              className={isAskFilled ? ASK_EDGE_CHIP_CLASS : QUIET_CHIP_CLASS}
              {...refusal}
            >
              <span className={isAskFilled ? 'min-w-0 truncate' : 'whitespace-nowrap'}>{chip.label}</span>
              {chip.paid ? (
                <span
                  aria-hidden="true"
                  data-ask-refine-paid="true"
                  className={QUIET_PAID_TAG_CLASS}
                >
                  {COPY.paidBadge}
                </span>
              ) : null}
            </button>
          );
        })}
        {more.length > 0 ? (
          <DropdownMenu.Root modal={false}>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                data-ask-refine-chip="more-menu"
                data-ask-refine-kind="more-menu"
                data-ask-refine-emphasis="quiet"
                aria-label={COPY.moreMenuName}
                aria-disabled={rowRefused ? 'true' : undefined}
                aria-describedby={[describedBy, blockedReason ? blockedId : null].filter(Boolean).join(' ') || undefined}
                title={blockedReason ?? undefined}
                className={QUIET_CHIP_CLASS}
                // Refused like every chip: focusable, but it does not open while the row is busy or blocked.
                onPointerDown={event => { if (rowRefused) event.preventDefault(); }}
                onKeyDown={event => { if (rowRefused && event.key !== 'Tab') event.preventDefault(); }}
              >
                <span className="whitespace-nowrap">{COPY.moreMenu}</span>
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content side="top" align="center" sideOffset={4} collisionPadding={8}
                aria-label={COPY.moreMenuName} data-ask-refine-more-menu="true" className={`${MORE_MENU_CLASS} max-w-80`}
                // The list is portaled outside Ask's surface, whose keys would read Escape as Discard and K as Keep. Its
                // keys are its own: Radix still handles arrows, typeahead and Escape (which closes the list only).
                onKeyDown={event => { event.stopPropagation(); }}>
                {more.map(chip => {
                  const refused = rowRefused || Boolean(chip.disabled);
                  return (
                    <DropdownMenu.Item
                      key={chip.id}
                      data-ask-refine-chip={chip.id}
                      data-ask-refine-kind={chip.kind}
                      data-ask-refine-emphasis={chip.emphasis}
                      aria-label={chip.ariaLabel}
                      aria-disabled={refused ? 'true' : undefined}
                      aria-describedby={[describedBy, blockedReason ? blockedId : null].filter(Boolean).join(' ') || undefined}
                      title={chipTitle(chip, blockedReason) ?? chip.label}
                      className={MORE_ITEM_CLASS}
                      onSelect={event => {
                        if (refused) { event.preventDefault(); return; }
                        activate(chip);
                      }}
                    >
                      <span className="min-w-0 truncate">{chip.label}</span>
                      {chip.paid ? (
                        <span aria-hidden="true" data-ask-refine-paid="true" className={QUIET_PAID_TAG_CLASS}>{COPY.paidBadge}</span>
                      ) : null}
                    </DropdownMenu.Item>
                  );
                })}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        ) : null}
      </div>
    </div>
  );
}