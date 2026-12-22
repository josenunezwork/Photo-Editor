import type { LucideIcon } from 'lucide-react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Spot, type SpotName } from '@/ui/primitives/Spot';
import { GHOST, PRIMARY } from '@/ui/projects/projectButtonStyles';

/** One empty-state action: a label, an optional 14 px icon and ordinary button props (data attributes, disabled, title). */
export interface HubEmptyAction extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'className'> {
  label: ReactNode;
  icon?: LucideIcon;
  [dataAttribute: `data-${string}`]: string | boolean | undefined;
}

export interface HubEmptyStateProps {
  /** The 120 px illustration above the title. */
  spot: SpotName;
  /** Section title (15 / 600). */
  title: string;
  /** One Body sentence, held to 60 characters wide. */
  description: string;
  /** The step's forward action. Omitted where the pane has nothing to start. */
  primary?: HubEmptyAction;
  /** One optional quiet action beside the primary. */
  ghost?: HubEmptyAction;
  /** Additional custom actions rendered in the same centered row after `ghost`. */
  extraActions?: ReactNode;
  /** Meta text under the buttons (for example the storage caution). */
  meta?: string;
  /** Extra attributes for the wrapper, such as the pane's `data-*` marker. */
  wrapperProps?: Record<`data-${string}`, string | undefined>;
}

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
export function HubEmptyState({ spot, title, description, primary, ghost, extraActions, meta, wrapperProps }: HubEmptyStateProps) {
  return (
    <div className="flex h-full min-h-[280px] flex-1 flex-col items-center px-4" {...wrapperProps}>
      <div aria-hidden="true" className="flex-1" />
      <div className="flex w-full flex-col items-center text-center">
        <Spot name={spot} size={120} />
        <h2 className="mt-4 text-[15px] font-semibold text-primary">{title}</h2>
        <p className="mt-1 max-w-[60ch] text-[13px] text-secondary [text-wrap:balance]">{description}</p>
        {primary || ghost || extraActions ? (
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            {primary ? <ActionButton action={primary} className={PRIMARY} /> : null}
            {ghost ? <ActionButton action={ghost} className={GHOST} /> : null}
            {extraActions}
          </div>
        ) : null}
        {meta ? <p className="mt-3 max-w-[60ch] text-[11px] text-secondary">{meta}</p> : null}
      </div>
      <div aria-hidden="true" className="flex-[2]" />
    </div>
  );
}
