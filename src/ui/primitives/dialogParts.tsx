import type { HTMLAttributes, ReactNode } from 'react';

import { Check, ChevronRight, Circle, Minus, TriangleAlert, type LucideIcon } from 'lucide-react';

import { Spot, type SpotName, type SpotSize } from './Spot';

/*
 * Shared dialog body parts (docs/design/dialog-language.md, "Body patterns").
 * One lead pattern per dialog: choice cards, a preview strip, a checklist, an
 * empty state or a stat row; everything not needed to decide goes in Details.
 */

/** Intent of a dialog; it sets the header tile and the one accent the dialog uses. */
export type DialogTone = 'tool' | 'ask' | 'danger' | 'success' | 'warn';

export const DIALOG_TONE_TILE_CLASS: Record<DialogTone, string> = {
  ask: 'bg-ask-muted text-ask',
  danger: 'bg-danger-surface text-danger',
  success: 'bg-success-surface text-success',
  tool: 'bg-accent-surface text-accent',
  warn: 'bg-warn-surface text-warn',
};

/** The 32 px header tile. Decorative: the title says the same thing in words. */
export function DialogIconTile({ icon: Icon, tone = 'tool' }: { icon: LucideIcon; tone?: DialogTone }) {
  return (
    <span
      aria-hidden="true"
      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded ${DIALOG_TONE_TILE_CLASS[tone]}`}
      data-dialog-icon-tile={tone}
    >
      <Icon className={tone === 'success' ? 'h-4 w-4 animate-done' : 'h-4 w-4'} strokeWidth={2} />
    </span>
  );
}

/** Section label above a group: 11 px, semibold, uppercase. */
export const DIALOG_SECTION_LABEL_CLASS = 'text-[11px] font-semibold uppercase tracking-wide text-muted';

/** The disclosure for everything not needed to decide. */
export function DialogDetails({
  children,
  defaultOpen = false,
  summary,
}: {
  children: ReactNode;
  defaultOpen?: boolean;
  summary: ReactNode;
}) {
  return (
    <details className="group/details text-[12px] text-secondary" open={defaultOpen || undefined}>
      <summary className="focus-ring inline-flex cursor-pointer list-none items-center gap-1 rounded px-1 py-0.5 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:text-primary [&::-webkit-details-marker]:hidden">
        <ChevronRight
          aria-hidden="true"
          className="h-3.5 w-3.5 transition-transform duration-[var(--motion-fast)] ease-pro group-open/details:rotate-90"
        />
        {summary}
      </summary>
      <div className="mt-2">{children}</div>
    </details>
  );
}

/** What a fact means for the person: kept, changes, lost, or not affected. */
export type DialogFactTone = 'success' | 'warn' | 'danger' | 'muted';

export interface DialogFact {
  label: string;
  value?: string;
  tone?: DialogFactTone;
  /** Defaults by tone: check, warning, minus, circle. */
  glyph?: LucideIcon;
}

const FACT_GLYPH: Record<DialogFactTone, LucideIcon> = {
  danger: Minus,
  muted: Circle,
  success: Check,
  warn: TriangleAlert,
};

const FACT_GLYPH_CLASS: Record<DialogFactTone, string> = {
  danger: 'text-danger',
  muted: 'text-muted',
  success: 'text-success',
  warn: 'text-warn',
};

/** Rows on the card before the rest move into Details. */
export const DIALOG_CHECKLIST_VISIBLE_ROWS = 5;

function FactRow({ fact }: { fact: DialogFact }) {
  const tone = fact.tone ?? 'muted';
  const Glyph = fact.glyph ?? FACT_GLYPH[tone];
  return (
    <li className="flex min-h-9 items-center gap-2.5 px-3 py-2 text-[13px] text-primary" data-fact-tone={tone}>
      <Glyph aria-hidden="true" className={`h-3.5 w-3.5 shrink-0 ${FACT_GLYPH_CLASS[tone]}`} strokeWidth={2} />
      <span className="min-w-0 flex-1">{fact.label}</span>
      {fact.value ? <span className="shrink-0 tabular-nums text-secondary">{fact.value}</span> : null}
    </li>
  );
}

/** Consequences as glyph + phrase + value rows instead of a paragraph; rows past five go into Details. */
export function DialogChecklist({
  facts,
  label,
  moreLabel,
}: {
  facts: readonly DialogFact[];
  /** Accessible name of the list. */
  label: string;
  /** Summary for the overflow disclosure; defaults to "N more". */
  moreLabel?: (count: number) => string;
}) {
  const visible = facts.slice(0, DIALOG_CHECKLIST_VISIBLE_ROWS);
  const rest = facts.slice(DIALOG_CHECKLIST_VISIBLE_ROWS);
  const card = 'flex flex-col divide-y divide-hairline rounded-floating bg-control-fill py-0.5';
  return (
    <div className="flex flex-col gap-2">
      <ul aria-label={label} className={card}>
        {visible.map((fact, index) => <FactRow fact={fact} key={`${fact.label}-${index.toString()}`} />)}
      </ul>
      {rest.length > 0 ? (
        <DialogDetails summary={moreLabel ? moreLabel(rest.length) : `${rest.length.toString()} more`}>
          <ul aria-label={`${label}, more`} className={card}>
            {rest.map((fact, index) => <FactRow fact={fact} key={`${fact.label}-${index.toString()}`} />)}
          </ul>
        </DialogDetails>
      ) : null}
    </div>
  );
}

/**
 * Nothing here yet, in the Hub's shape at dialog scale: a spot illustration, an optional title, one short line and
 * one action 16 px below. Never a sentence in a black well. A warning keeps a 24 px icon instead of a drawing. Panels
 * keep their own smaller block (`DockPanelEmpty`) because the dock is 288 px wide.
 */
export function DialogEmptyState({
  action,
  icon: Icon,
  message,
  spot,
  spotSize = 96,
  title,
  titleProps,
}: {
  action?: ReactNode;
  message: string;
  title?: string;
  /** For a title the dialog moves focus to: its id and `tabIndex`. */
  titleProps?: Pick<HTMLAttributes<HTMLHeadingElement>, 'id' | 'tabIndex'>;
} & (
  | { icon: LucideIcon; spot?: undefined; spotSize?: undefined }
  /** 72 px suits a popover or a short list; a dialog body takes the default 96. */
  | { icon?: undefined; spot: SpotName; spotSize?: Extract<SpotSize, 72 | 96> }
)) {
  return (
    <div className="flex flex-col items-center px-4 py-6 text-center">
      {spot ? <Spot name={spot} size={spotSize} /> : Icon ? <Icon aria-hidden="true" className="h-6 w-6 text-muted" /> : null}
      {title ? <h2 {...titleProps} className="mt-3 text-[13px] font-semibold text-primary">{title}</h2> : null}
      <p className={`${title ? 'mt-1' : 'mt-3'} max-w-[34ch] text-[12px] text-secondary text-balance`}>{message}</p>
      {action ? <div className="mt-4 flex flex-col items-center gap-3">{action}</div> : null}
    </div>
  );
}

/** Two to four big numbers with small labels, for receipts and results. */
export function DialogStatRow({ label, stats }: { label: string; stats: readonly { label: string; value: string }[] }) {
  return (
    <dl aria-label={label} className="flex gap-2">
      {stats.map((stat) => (
        <div className="flex min-w-0 flex-1 flex-col-reverse gap-0.5 rounded-floating bg-control-fill px-3 py-2.5" key={stat.label}>
          <dt className="truncate text-[11px] text-muted">{stat.label}</dt>
          <dd className="text-[20px] font-semibold leading-6 tabular-nums text-primary">{stat.value}</dd>
        </div>
      ))}
    </dl>
  );
}
