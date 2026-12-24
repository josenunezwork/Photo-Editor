import { useState, useSyncExternalStore } from 'react';

import { ShieldAlert } from 'lucide-react';

import {
  autosaveProtectionForTab,
  subscribeAutosaveProtection,
  type AutosaveProtectionSnapshot,
} from '@/lib/platform/autosaveStatus';
import { autosaveProtectionSnapshot, autosaveProtectionMeta } from '@/lib/platform/autosaveProtection';
import { openProjectsForStorage } from '@/lib/shell/projectHub';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Tooltip } from '@/ui/primitives';

function noticeAnnounces(snapshot: AutosaveProtectionSnapshot, activeTabId: string | undefined): boolean {
  return snapshot.code === 'quota' && snapshot.tabCount === 1 && activeTabId !== undefined && autosaveProtectionForTab(activeTabId).code === 'quota';
}

/**
 * The persistent "not protected" indicator for crash recovery.
 *
 * It renders nothing while checkpoints are landing, so the healthy case costs
 * one subscription and no pixels. When a checkpoint cannot be written it sits
 * beside the document's save state — the one place in the chrome that already
 * answers "is my work safe?" — and stays until protection returns, because the
 * conditions that produce it (no local database, no storage left, a document
 * past the checkpoint budget) are permanent until the user or the environment
 * changes something. Clicking the pill rescues work directly (opening Projects
 * storage management on quota exhaustion, or saving a `.gimpshop` file to disk
 * otherwise). The live region announces each transition once; the store only
 * republishes on a real change. A full storage in the photo on screen is
 * announced by the canvas notice alone, which is raised with it; the notice of
 * a photo in another tab is not read here, so that case keeps the live region.
 */
export function AutosaveProtectionIndicator() {
  const actions = useOptionalCanvasActions();
  const snapshot = useSyncExternalStore(
    subscribeAutosaveProtection,
    autosaveProtectionSnapshot,
    autosaveProtectionSnapshot,
  );
  const meta = autosaveProtectionMeta(snapshot);
  // Settled per transition, so a later tab switch does not announce an old one.
  const [announced, setAnnounced] = useState(() => ({ snapshot, byNotice: noticeAnnounces(snapshot, actions?.activeDocumentTabId) }));
  if (announced.snapshot !== snapshot) {
    setAnnounced({ snapshot, byNotice: noticeAnnounces(snapshot, actions?.activeDocumentTabId) });
  }

  if (!meta) {
    return null;
  }

  const handleClick = () => {
    if (snapshot.code === 'quota') {
      openProjectsForStorage();
      return;
    }
    void actions?.saveProject();
  };

  return (
    <>
      {announced.byNotice ? null : <span aria-label={meta.ariaLabel} aria-live="polite" className="sr-only" role="status">
        {meta.ariaLabel}
      </span>}
      <Tooltip content={meta.tooltip} side="top">
        <button
          aria-label={meta.ariaLabel}
          className="focus-ring flex shrink-0 cursor-pointer items-center gap-1 rounded border border-danger bg-danger-surface px-1.5 text-primary transition-colors duration-150 ease-pro hover:bg-hover"
          data-autosave-protection={snapshot.code}
          onClick={handleClick}
          type="button"
        >
          <ShieldAlert aria-hidden="true" className="h-3 w-3 shrink-0 text-danger" />
          {meta.label}
        </button>
      </Tooltip>
    </>
  );
}
