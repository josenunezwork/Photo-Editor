import type { MouseEvent } from 'react';

import { clsx } from 'clsx';
import { TriangleAlert, type LucideIcon } from 'lucide-react';

import { TooltipIconButton } from '@/ui/primitives';
import { BusyMark } from '@/ui/primitives/BusyMark';

interface PanelButtonProps {
  disabled?: boolean;
  icon: LucideIcon;
  label: string;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  /** A stable hook for the page driver; an attribute only. */
  testId?: string;
  shortcut?: string;
  tooltip?: string;
}

export function PanelButton({ disabled = false, icon: Icon, label, onClick, shortcut, testId, tooltip }: PanelButtonProps) {
  return (
    <TooltipIconButton data-testid={testId} disabled={disabled} label={label} onClick={onClick} shortcut={shortcut} side="bottom" size="sm" tooltip={tooltip ?? label}>
      <Icon aria-hidden="true" className="h-4 w-4" />
    </TooltipIconButton>
  );
}

interface LayerWorkflowFallbackProps {
  bindContent?: (node: HTMLElement | null) => void;
  closeLabel: string;
  loadFailed: boolean;
  message: string;
  onClose: () => void;
}

export function LayerWorkflowFallback({ bindContent, closeLabel, loadFailed, message, onClose }: LayerWorkflowFallbackProps) {
  return (
    <div
      className="flex flex-col items-center gap-2 rounded-floating bg-control-fill px-3 py-3 text-center"
      data-layer-workflow-fallback={loadFailed ? 'failed' : 'loading'}
      ref={bindContent}
    >
      <span
        aria-hidden="true"
        className={clsx(
          'flex h-8 w-8 shrink-0 items-center justify-center rounded-full',
          loadFailed ? 'bg-warn-surface text-warn' : 'bg-accent-surface text-primary',
        )}
      >
        {loadFailed
          ? <TriangleAlert className="h-4 w-4" strokeWidth={2} />
          : <span className="inline-flex"><BusyMark size={16} /></span>}
      </span>
      <p className="text-[12px] leading-4 text-secondary" role="status">{message}</p>
      <button
        className="btn btn-ghost focus-ring mo-press min-h-8 rounded px-2.5 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:min-h-11"
        onClick={onClose}
        type="button"
      >
        {closeLabel}
      </button>
    </div>
  );
}

interface LayerReviewFallbackProps {
  copy: { readonly close: string; readonly loadFailed: string; readonly loading: string };
  review: Pick<LayerWorkflowFallbackProps, 'bindContent'> & {
    readonly close: () => void;
    readonly presentation: { readonly loadFailed: boolean; readonly message: string; readonly workspace: unknown } | null;
  };
}

/** Stands in for a review of the layers until its own box has loaded, and when it could not. */
export function LayerReviewFallback({ copy, review: { bindContent, close, presentation } }: LayerReviewFallbackProps) {
  if (!presentation || presentation.workspace) return null;
  return <LayerWorkflowFallback bindContent={bindContent} closeLabel={copy.close} loadFailed={presentation.loadFailed}
    message={presentation.loadFailed ? copy.loadFailed : presentation.message || copy.loading} onClose={close} />;
}
