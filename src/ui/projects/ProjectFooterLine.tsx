import { Tooltip } from '@/ui/primitives/Tooltip';

import type { projectFooterSummary } from './detailModel';

/** The one quiet line under a project: how many photos, how large, when it last changed, and whether it is only here. */
export function ProjectFooterLine({ summary, onlyHere }: {
  readonly summary: ReturnType<typeof projectFooterSummary>;
  /** Said when no signed-in account keeps a copy; null when one does. */
  readonly onlyHere: string | null;
}) {
  return (
    <p className="text-[12px] text-muted">
      {summary.count}
      {summary.size ? <> · {summary.size}</> : null}
      {summary.edited ? <> · <Tooltip content={summary.editedAt}>
        <span className="focus-ring rounded-sm" tabIndex={0}>{summary.edited}</span>
      </Tooltip></> : null}
      {onlyHere ? <> · <span data-project-local-only="true">{onlyHere}</span></> : null}
    </p>
  );
}
