import { useSyncExternalStore } from 'react';

import { ShieldAlert } from 'lucide-react';

import {
  autosaveProtectionMeta,
  autosaveProtectionSnapshot,
  subscribeAutosaveProtection,
} from '@/lib/platform/autosaveStatus';
import { Tooltip } from '@/ui/primitives';

/**
 * The persistent "not protected" indicator for crash recovery.
 *
 * It renders nothing while checkpoints are landing, so the healthy case costs
 * one subscription and no pixels. When a checkpoint cannot be written it sits
 * beside the document's save state — the one place in the chrome that already
 * answers "is my work safe?" — and stays until protection returns, because the
 * conditions that produce it (no local database, no storage left, a document
 * past the checkpoint budget) are permanent until the user or the environment
 * changes something. The live region announces each transition once; the store
 * only republishes on a real change.
 */
export function AutosaveProtectionIndicator() {
  const snapshot = useSyncExternalStore(
    subscribeAutosaveProtection,
    autosaveProtectionSnapshot,
    autosaveProtectionSnapshot,
  );
  const meta = autosaveProtectionMeta(snapshot);

  if (!meta) {
    return null;
  }

  return (
    <Tooltip content={meta.tooltip} side="top">
      <span
        aria-label={meta.ariaLabel}
        aria-live="polite"
        className="flex shrink-0 items-center gap-1 rounded border border-danger bg-danger-surface px-1.5 text-primary"
        data-autosave-protection={snapshot.code}
        role="status"
      >
        <ShieldAlert aria-hidden="true" className="h-3 w-3 shrink-0 text-danger" />
        {meta.label}
      </span>
    </Tooltip>
  );
}
