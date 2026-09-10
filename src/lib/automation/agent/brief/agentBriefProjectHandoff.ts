import {
  publishAgentWorkspaceGoalDraft,
  useAgentWorkspaceGoalDraftStore,
} from '@/lib/shell/agentWorkspaceGoalDraft';
import {
  openAgentWorkspace,
  useAgentWorkspaceStore,
} from '@/lib/shell/agentWorkspaceLayout';
import type {
  LibraryProjectBriefV1,
  LibraryProjectDecisionV1,
} from '@/lib/library/types';

import { peekAgentBriefInboxHeadV1 } from './agentBriefInbox';
import { queueAgentBriefV1 } from './agentBriefPump';
import { compileLibraryProjectBriefGoalBlockV1 } from './agentBriefProjectCompiler';

export interface ProjectBriefHandoffRuntimeV1 {
  /** Optional test/host lock in addition to the three shared-store signals. */
  readonly isAgentRunLocked?: () => boolean;
  /** Test seams retain the production order: publish once, then focus once. */
  readonly publishDraft?: (text: string) => void;
  readonly openWorkspace?: () => void;
  /** A durable older draft keeps FIFO priority even after a page reload. */
  readonly hasQueuedBrief?: () => boolean;
  /** A busy workspace queues the draft through AX5; queueing starts nothing. */
  readonly queueBrief?: (input: Readonly<{
    readonly origin: 'workspace';
    readonly goalText: string;
  }>) => Readonly<
    | { readonly ok: true; readonly position: number }
    | { readonly ok: false }
  >;
}

export type ProjectBriefHandoffResultV1 =
  | Readonly<{ readonly code: 'draft-published'; readonly text: string }>
  | Readonly<{ readonly code: 'draft-published-open-failed'; readonly text: string }>
  | Readonly<{ readonly code: 'brief-queued'; readonly position: number; readonly text: string }>
  | Readonly<{ readonly code: 'brief-invalid' | 'resume-required' }>;

// GR1: the two-stage lazy edge that keeps Project Detail from precaching Agent Run's full
// dependency-name map now lives in `@/ui/projects/agentProjectBriefEditorLazyEntry`. Both stages
// and their measured byte shape are unchanged; what moved is ownership. Presentation loading does
// not belong in a domain contract module — and because the loader was a literal `import()`,
// `no-restricted-imports` could not see the UI↔library cycle it created. Do not reintroduce it:
// `eslint.config.js` now fails this file on any dynamic import of `@/ui` or `@/automationRuntime`.

function defaultLocked(): boolean {
  return useAgentWorkspaceStore.getState().liveRunGuard
    || useAgentWorkspaceGoalDraftStore.getState().pending !== null
    || useAgentWorkspaceGoalDraftStore.getState().composerOccupied;
}

/**
 * Copy one compiled standing brief into the ordinary visible goal mailbox.
 * Drafting starts nothing; a busy workspace is never replaced or appended to.
 */
export function handoffLibraryProjectBriefToAgentRunV1(
  projectName: string,
  brief: LibraryProjectBriefV1,
  decisions: readonly LibraryProjectDecisionV1[] = [],
  runtime: ProjectBriefHandoffRuntimeV1 = {},
): ProjectBriefHandoffResultV1 {
  const text = compileLibraryProjectBriefGoalBlockV1(projectName, brief, decisions);
  if (text === null) return Object.freeze({ code: 'brief-invalid' });

  try {
    const hasQueuedBrief = (runtime.hasQueuedBrief ?? (() => peekAgentBriefInboxHeadV1() !== null))();
    if (defaultLocked() || hasQueuedBrief || (runtime.isAgentRunLocked?.() ?? false)) {
      const queued = (runtime.queueBrief ?? queueAgentBriefV1)({
        origin: 'workspace',
        goalText: text,
      });
      return queued.ok
        ? Object.freeze({ code: 'brief-queued', position: queued.position, text })
        : Object.freeze({ code: 'resume-required' });
    }
    (runtime.publishDraft ?? publishAgentWorkspaceGoalDraft)(text);
  } catch {
    return Object.freeze({ code: 'resume-required' });
  }

  try {
    (runtime.openWorkspace ?? openAgentWorkspace)();
  } catch {
    return Object.freeze({ code: 'draft-published-open-failed', text });
  }
  return Object.freeze({ code: 'draft-published', text });
}
