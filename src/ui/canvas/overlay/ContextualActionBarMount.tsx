import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

import { loadContextualActionBarCollapsed, persistContextualActionBarCollapsed } from '@/lib/shell/contextualActionBar';
import type { ContextualCommandSuggestion } from '@/lib/shell/contextualCommands';

import { ContextualActionBar, CONTEXTUAL_ACTION_BAR_PORTAL_ID } from './ContextualActionBar';

interface ContextualActionBarMountProps {
  commandCount: number;
  onMoreActions: () => void;
  onRun: (suggestion: ContextualCommandSuggestion) => void;
  suggestions: readonly ContextualCommandSuggestion[];
  /** The command surface decides when the strip has anything to say; this decides where it lands. */
  visible: boolean;
}

/**
 * Where the strip lives, as opposed to what it says.
 *
 * The strip is painted over the canvas but its suggestions are read off the
 * command catalog, so its two halves used to have two owners: the placement
 * class here in `ContextualActionBar.tsx`, and the collapsed state, the
 * persistence write-through and the portal mount inside `MenuBar.tsx`. Every
 * lane that changed the strip therefore had to take MenuBar — the single
 * biggest single-writer file in the shell — for a change that never touched a
 * menu. Mount, placement and component now sit together under
 * `src/ui/canvas/overlay/`, and MenuBar hands over only what it alone knows:
 * the suggestions, the command count, and whether the strip should show.
 *
 * Collapsed is seeded lazily from storage and written back on every change:
 * hiding a strip that stands on the image is a decision about the picture, and
 * a reload that undoes it makes the person take it twice.
 *
 * The portal host is looked up once, on mount — `AppShell` renders it above
 * this in the tree, so it is in the document by the time effects flush. The
 * component stays mounted while `visible` is false rather than being rendered
 * conditionally: the lookup must not be re-run, and the collapsed choice must
 * not be forgotten, merely because the strip had nothing to suggest for a
 * moment.
 */
export function ContextualActionBarMount({
  commandCount,
  onMoreActions,
  onRun,
  suggestions,
  visible,
}: ContextualActionBarMountProps) {
  const [collapsed, setCollapsed] = useState(loadContextualActionBarCollapsed);
  const [portal, setPortal] = useState<HTMLElement | null>(null);

  useEffect(() => {
    setPortal(globalThis.document.getElementById(CONTEXTUAL_ACTION_BAR_PORTAL_ID));
  }, []);

  if (!portal || !visible) {
    return null;
  }

  return createPortal(
    <ContextualActionBar
      collapsed={collapsed}
      commandCount={commandCount}
      onCollapsedChange={(next) => {
        setCollapsed(next);
        persistContextualActionBarCollapsed(next);
      }}
      onMoreActions={onMoreActions}
      onRun={onRun}
      suggestions={suggestions}
    />,
    portal,
  );
}
