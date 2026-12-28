import { AutosaveProtectionSnapshot, AutosaveProtectionMeta, snapshot } from '@/lib/platform/autosaveStatus';
import { countNoun } from '@/lib/shell/copyFormat';

/**
 * Status-bar copy for an unprotected session, or `null` while everything is
 * healthy. Every string names the consequence ("unsaved work may not survive a
 * crash") and the one action that helps, because the condition is otherwise
 * indistinguishable from a working session.
 */

export function autosaveProtectionMeta(state: AutosaveProtectionSnapshot): AutosaveProtectionMeta | null {
  if (state.code === 'protected') {
    return null;
  }

  const scope = state.tabCount === 1 ? '1 tab' : state.tabCount.toString() + ' tabs';

  if (state.code === 'unavailable') {
    return {
      ariaLabel: 'Crash recovery is unavailable in this browser — save the project to keep your work',
      label: 'Not protected',
      tooltip: 'This browser is blocking storage, often because the window is private, so no crash-recovery copy can be saved — save the project to keep your work',
    };
  }

  if (state.code === 'quota') {
    return {
      ariaLabel: 'Crash recovery is out of storage in ' + scope + ' — free space or save the project to keep your work',
      label: 'Storage full',
      tooltip: 'This browser is out of storage, so the crash-recovery copy could not be saved — delete old copies in File → Review Recovery Copies… and it tries again by itself, or check the storage meter, export projects you need to keep and free space, then edit again to retry',
    };
  }

  if (state.code === 'limit') {
    const limitScope = countNoun(state.tabCount, 'tab');

    return {
      ariaLabel: 'Crash recovery reached a limit in ' + limitScope + ' — in each affected tab, save the project to keep your work',
      label: 'Recovery limit',
      tooltip: 'The document is too large for a crash-recovery copy in ' + limitScope + ' — in each affected tab, save the project to keep your work',
    };
  }

  if (state.code === 'late') {
    return {
      ariaLabel: 'The last changes in ' + scope + ' have no copy on this device yet — keep the page open, or save the project',
      label: 'No copy yet',
      tooltip: 'The last changes in ' + scope + ' have no copy on this device yet — keep this page open until this note goes, or save the project',
    };
  }

  return {
    ariaLabel: 'Crash recovery failed in ' + scope + ' — save the project to keep your work',
    label: 'Autosave failed',
    tooltip: 'The crash-recovery copy could not be saved, so unsaved work may not survive a crash — save the project to keep your work',
  };
}
/** Stable snapshot, safe as a `useSyncExternalStore` getter. */

export function autosaveProtectionSnapshot(): AutosaveProtectionSnapshot {
  return snapshot;
}
