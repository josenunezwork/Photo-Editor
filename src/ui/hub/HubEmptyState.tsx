import type { LucideIcon } from 'lucide-react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';

/** One empty-state action: a label, an optional 14 px icon and ordinary button props (data attributes, disabled, title). */
export interface HubEmptyAction extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'className'> {
  label: ReactNode;
  icon?: LucideIcon;
  [dataAttribute: `data-${string}`]: string | boolean | undefined;
}

export interface HubEmptyStateProps {
  /** 24 px icon above the title. */
  icon: LucideIcon;
  /** Section title (15 / 600). */
  title: string;
  /** One Body sentence, held to 60 characters wide. */
  description: string;
  /** The step's forward action. Omitted where the pane has nothing to start. */
  primary?: HubEmptyAction;
  /** One optional quiet action beside the primary. */
  ghost?: HubEmptyAction;
  /** Meta text under the buttons (for example the storage caution). */
  meta?: string;
  /** Extra attributes for the wrapper, such as the pane's `data-*` marker. */
  wrapperProps?: Record<`data-${string}`, string | undefined>;
}

const BUTTON = 'focus-ring inline-flex h-8 items-center gap-1.5 rounded px-3 text-[12px] font-medium transition-colors duration-150 ease-pro disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-60 [@media(pointer:coarse)]:h-11';
const PRIMARY = `${BUTTON} bg-action text-white hover:bg-action-hover`;
const GHOST = `${BUTTON} text-secondary hover:bg-hover hover:text-primary`;

function ActionButton({ action, className }: { action: HubEmptyAction; className: string }) {
  const { label, icon: Icon, ...buttonProps } = action;
  return (
    <button {...buttonProps} className={className} type="button">
      {Icon ? <Icon aria-hidden="true" className="h-3.5 w-3.5" /> : null}
      {label}
    </button>
  );
}

/**
 * The one empty state of the Hub (Projects, Archived, Recently deleted, Recents): no box, centred in
 * the pane with its middle at one third of the height. The flex-1 / flex-[2] spacers do that without
 * a measured offset, so it holds at every window size.
 */
export function HubEmptyState({ icon: Icon, title, description, primary, ghost, meta, wrapperProps }: HubEmptyStateProps) {
  return (
    <div className="flex h-full min-h-[280px] flex-1 flex-col items-center px-4" {...wrapperProps}>
      <div aria-hidden="true" className="flex-1" />
      <div className="flex w-full flex-col items-center text-center">
        <Icon aria-hidden="true" className="h-6 w-6 text-muted" />
        <h2 className="mt-3 text-[15px] font-semibold text-primary">{title}</h2>
        <p className="mt-1 max-w-[60ch] text-[13px] text-secondary">{description}</p>
        {primary || ghost ? (
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            {primary ? <ActionButton action={primary} className={PRIMARY} /> : null}
            {ghost ? <ActionButton action={ghost} className={GHOST} /> : null}
          </div>
        ) : null}
        {meta ? <p className="mt-3 max-w-[60ch] text-[11px] text-secondary">{meta}</p> : null}
      </div>
      <div aria-hidden="true" className="flex-[2]" />
    </div>
  );
}
