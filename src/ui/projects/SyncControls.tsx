import { forwardRef, useState, type ComponentPropsWithoutRef, type ReactNode } from 'react';

import {
  AlertTriangle,
  Check,
  Cloud,
  CloudOff,
  Download,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';

import type { LibraryDocumentPlaceholderSource, LibraryProject } from '@/lib/library/types';
import {
  getProjectSyncBackend,
  getProjectSyncBootstrap,
  projectSyncAuthorityProjection,
  useLibraryStore,
  type RemoteProjectSummary,
} from '@/state/libraryStore';
import { useHostedAccess } from '@/ui/hosted/HostedAccessGate';
import { ConfirmDialog, Dialog, Tooltip } from '@/ui/primitives';

import { PROJECT_SOURCE_RECOVERY_COPY as RECOVERY_COPY } from './projectSourceRecoveryCopy';

import {
  handleSourceDocCount,
  isBackupEnabled,
  retainedCloudCopyState,
  syncBadgeLabel,
  syncBadgeTitle,
  syncStateForProject,
  type SyncState,
} from './syncModel';
import {
  CLOUD_BACKUP_CHECKING,
  CLOUD_BACKUP_CHECK_FAILED,
  CLOUD_BACKUP_CHECK_RETRY,
  CLOUD_BACKUP_LOCAL_ONLY,
  CLOUD_BACKUP_UNAVAILABLE,
  CLOUD_COPY_KEPT,
  CLOUD_ACTION_IN_PROGRESS,
  CLOUD_BACKUP_HEADING,
  CLOUD_BACKUP_IN_PROGRESS,
  CLOUD_BACKUP_NOW,
  CLOUD_BACKUP_TOGGLE_LABEL,
  CLOUD_CANCEL,
  CLOUD_DELETE_COPY,
  CLOUD_DELETE_FROM_CLOUD,
  CLOUD_DELETE_FROM_CLOUD_TITLE,
  CLOUD_DISMISS,
  CLOUD_DOWNLOAD,
  CLOUD_KEEP_COPY,
  CLOUD_REFRESHING,
  CLOUD_REFRESH_LABEL,
  CLOUD_RETRY_BACKUP,
  CLOUD_RETRY_BACKUP_LABEL,
  CLOUD_TURN_OFF_TITLE,
  cloudBackupSrLabel,
  cloudDeleteLabel,
  cloudDeleteRemoteBody,
  cloudDownloadLabel,
  cloudLinkedFilesNote,
  cloudTurnOffBody,
  CLOUD_DELETE_PENDING,
  CLOUD_PROJECT_CONTENT_UNAVAILABLE,
  CLOUD_PROJECT_DELETE_FAILED,
  CLOUD_PROJECT_DOWNLOAD_FAILED,
  CLOUD_PROJECTS_REFRESH_FAILED,
  CLOUD_RETRY_DELETE_COPY,
} from './syncCopy';

import { BusyMark } from '@/ui/primitives/BusyMark';
/**
 * Cloud-backup UI for the IMP7 Projects browser (see the design brief). Every
 * export here early-returns `null` unless `useHostedAccess().enabled && grant`,
 * mirroring {@link HostedAccountButton}: standalone builds (and signed-out
 * states) render zero cloud strings and never touch the sync seam. The UI talks
 * ONLY to the store seam — `getProjectSyncBackend()` + the ephemeral `syncBusy`
 * map + persisted `sync` meta — so the Supabase SDK stays out of this chunk.
 *
 * When no backend is registered yet (the hosted engine mounts lazily) the
 * controls stay visible but disabled with a "Cloud backup unavailable" tooltip.
 */

/**
 * A disabled cloud action must remain discoverable to keyboard users. Native
 * disabled buttons cannot receive focus, so render a non-operable button
 * surrogate instead; callers pair it with the prerequisite tooltip.
 */
interface DisabledCloudActionProps extends Omit<ComponentPropsWithoutRef<'span'>,
  'aria-checked' | 'aria-label' | 'children' | 'className' | 'id' | 'role'> {
  ariaChecked?: boolean;
  ariaLabel: string;
  children: ReactNode;
  className: string;
  dataAttributes?: Record<`data-${string}`, string | boolean | undefined>;
  id?: string;
  role?: 'button' | 'switch';
}

const DisabledCloudAction = /* @__PURE__ */ forwardRef<HTMLSpanElement, DisabledCloudActionProps>(function DisabledCloudAction({
  ariaChecked,
  ariaLabel,
  children,
  className,
  dataAttributes,
  id,
  role = 'button',
  ...triggerProps
}, ref) {
  return (
    <span
      {...triggerProps}
      aria-checked={ariaChecked}
      aria-disabled="true"
      aria-label={ariaLabel}
      className={className + ' cursor-default bg-[var(--button-disabled-fill)] text-[var(--button-disabled-text)] opacity-100'}
      id={id}
      role={role}
      tabIndex={0}
      ref={ref}
      {...dataAttributes}
    >
      {children}
    </span>
  );
});

/** Per-state icon + accent for the {@link SyncBadge}. */
const BADGE_META: Record<SyncState, { Icon: typeof Cloud; className: string; spin: boolean }> = {
  local: { Icon: CloudOff, className: 'text-muted', spin: false },
  syncing: { Icon: RefreshCw, className: 'text-accent', spin: true },
  synced: { Icon: Check, className: 'text-accent', spin: false },
  error: { Icon: AlertTriangle, className: 'text-danger', spin: false },
  conflict: { Icon: AlertTriangle, className: 'text-accent-hover', spin: false },
};

/**
 * The presentational sync badge — a bare span (no nested interactive controls) so
 * it is safe inside the `<button>` project card. `data-sync-state` carries the
 * resolved state for tests / styling; the label is honest per the brief. `title`
 * defaults to the label but callers pass {@link syncBadgeTitle} so a failed backup
 * reveals its real `lastError` on hover.
 */
export function SyncBadge({ state, label, title }: { state: SyncState; label: string; title?: string }) {
  const meta = BADGE_META[state];
  const Icon = meta.Icon;
  return (
    <span
      className="inline-flex max-w-full items-center gap-1 rounded bg-control-fill px-1.5 py-0.5 text-[11px] font-medium text-secondary"
      data-sync-state={state}
      title={title ?? label}
    >
      {meta.spin
        ? <span aria-hidden="true" className="inline-flex h-3 w-3 shrink-0 items-center justify-center overflow-visible"><BusyMark size={12} /></span>
        : <Icon aria-hidden="true" className={'h-3 w-3 shrink-0 ' + meta.className} />}
      {/* The StatusBar pattern: a bare span is role=generic, where ARIA 1.2 prohibits
          naming, so `Cloud backup: …` was dropped. The abbreviation is hidden and the
          sentence sits beside it as content — which also keeps it in the enclosing
          project card's name-from-content. Visible text is unchanged. */}
      <span aria-hidden="true" className="truncate">{label}</span>
      <span className="sr-only">{cloudBackupSrLabel(label)}</span>
    </span>
  );
}

/**
 * Card-slot badge: renders the {@link SyncBadge} only for hosted builds AND only
 * for backup-enabled projects (plain "Local only" cards stay clean, per the
 * brief). Presentational-only so it is valid inside the card's `<button>`.
 */
export function ProjectCardSyncBadge(props: Parameters<typeof HostedProjectCardSyncBadge>[0]) {
  return import.meta.env.VITE_HOSTED_ACCESS_ENABLED?.trim().toLowerCase() === 'true' ? <HostedProjectCardSyncBadge {...props} /> : null;
}

function HostedProjectCardSyncBadge({ project }: { project: LibraryProject }) {
  const hosted = useHostedAccess();
  const busyLabel = useLibraryStore((state) => state.syncBusy[project.id]);
  const authorityEnabled = useLibraryStore((state) => (
    state.syncAuthorityAccountId === hosted.userId
    && state.syncAuthorityByProjectId[project.id] === true
  ));
  if (!hosted.enabled || !hosted.grant || !isBackupEnabled(project, authorityEnabled)) {
    return null;
  }
  const state = syncStateForProject(project, busyLabel, authorityEnabled);
  const label = syncBadgeLabel(state, project, busyLabel);
  return (
    <span className="ml-auto shrink-0">
      <SyncBadge label={label} state={state} title={syncBadgeTitle(state, project, label)} />
    </span>
  );
}

/**
 * The Projects-browser header Refresh button — pulls the remote project list via
 * the sync seam. Hosted-only; disabled (with a tooltip) when no backend is wired.
 */
export function BrowserRefreshButton() {
  return import.meta.env.VITE_HOSTED_ACCESS_ENABLED?.trim().toLowerCase() === 'true' ? <HostedBrowserRefreshButton /> : null;
}

function HostedBrowserRefreshButton() {
  const hosted = useHostedAccess();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!hosted.enabled || !hosted.grant) {
    return null;
  }
  const backend = getProjectSyncBackend();
  const disabled = !backend || busy;
  const disabledReason = busy ? CLOUD_REFRESHING : CLOUD_BACKUP_UNAVAILABLE;
  const refresh = () => {
    if (!backend) {
      return;
    }
    setBusy(true);
    setError(null);
    void Promise.resolve(backend.refresh())
      .catch(() => setError(CLOUD_PROJECTS_REFRESH_FAILED))
      .finally(() => setBusy(false));
  };
  return (<>
    <Tooltip content={disabled ? disabledReason : CLOUD_REFRESH_LABEL}>
      {disabled ? (
        <DisabledCloudAction
          ariaLabel={CLOUD_REFRESH_LABEL}
          className="focus-ring inline-flex min-h-8 min-w-8 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11 shrink-0 items-center justify-center rounded bg-control-fill text-secondary transition-colors duration-150 ease-pro"
          dataAttributes={{ 'data-cloud-refresh': 'true' }}
        >
          {busy
          ? <span aria-hidden="true" className="inline-flex h-3.5 w-3.5 items-center justify-center"><BusyMark size={14} /></span>
          : <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />}
        </DisabledCloudAction>
      ) : (
      <button
        aria-label={CLOUD_REFRESH_LABEL}
        className="btn btn-quiet focus-ring mo-press inline-flex min-h-8 min-w-8 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11 shrink-0 items-center justify-center rounded bg-control-fill text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary"
        data-cloud-refresh="true"
        onClick={refresh}
        type="button"
      >
        {busy
          ? <span aria-hidden="true" className="inline-flex h-3.5 w-3.5 items-center justify-center"><BusyMark size={14} /></span>
          : <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />}
      </button>
      )}
    </Tooltip>
    {error ? <span className="ml-2 text-[11px] text-primary" role="alert">{error}</span> : null}
  </>);
}

/**
 * Download / Delete-from-cloud actions for a remote-only ("In cloud") card.
 * Hosted-only. The delete confirm is a Radix dialog; it reports its open state up
 * so the browser overlay's Esc-to-close handler stands down while it is showing.
 */
export function RemoteProjectActions(props: Parameters<typeof HostedRemoteProjectActions>[0]) {
  return import.meta.env.VITE_HOSTED_ACCESS_ENABLED?.trim().toLowerCase() === 'true' ? <HostedRemoteProjectActions {...props} /> : null;
}

function HostedRemoteProjectActions({
  remote,
  onDialogOpenChange,
}: {
  remote: RemoteProjectSummary;
  onDialogOpenChange: (open: boolean) => void;
}) {
  const remoteId = remote.id;
  const remoteName = remote.name;
  const hosted = useHostedAccess();
  const busyLabel = useLibraryStore((state) => state.syncBusy[remoteId]);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  if (!hosted.enabled || !hosted.grant) {
    return null;
  }
  const backend = getProjectSyncBackend();
  const busy = Boolean(busyLabel);
  const disabled = !backend || busy;
  const deleteDisabled = disabled || !backend?.canMutateCloud;
  const disabledReason = busy ? busyLabel ?? CLOUD_ACTION_IN_PROGRESS : CLOUD_BACKUP_UNAVAILABLE;

  const setDialog = (open: boolean) => {
    setConfirmOpen(open);
    onDialogOpenChange(open);
  };

  const download = () => {
    if (!backend) {
      return;
    }
    setActionError(null);
    void Promise.resolve(backend.downloadRemoteProject(remoteId))
      .catch(() => setActionError(CLOUD_PROJECT_DOWNLOAD_FAILED));
  };
  const confirmDelete = async () => {
    if (!backend) throw new Error(CLOUD_BACKUP_UNAVAILABLE);
    setActionError(null);
    await backend.deleteRemoteProject(remoteId);
  };

  return (
    <>
      {remote.status === 'unreadable'
        ? <p className="mt-1 text-[11px] text-secondary">{CLOUD_PROJECT_CONTENT_UNAVAILABLE}</p>
        : null}
      <div className="mt-1.5 flex items-center gap-1.5">
        {remote.status === 'readable' && (disabled ? (
          <Tooltip content={disabledReason}>
            <DisabledCloudAction
              ariaLabel={cloudDownloadLabel(remoteName)}
              className="focus-ring inline-flex min-h-8 [@media(pointer:coarse)]:min-h-11 items-center gap-1 rounded bg-control-fill px-2 text-[11px] font-medium text-secondary transition-colors duration-150 ease-pro"
              dataAttributes={{ 'data-remote-download': remoteId }}
            >
              <Download aria-hidden="true" className="h-3.5 w-3.5" />
              {busy ? busyLabel : CLOUD_DOWNLOAD}
            </DisabledCloudAction>
          </Tooltip>
        ) : <button
          aria-label={cloudDownloadLabel(remoteName)}
          className="btn btn-quiet focus-ring mo-press inline-flex min-h-8 [@media(pointer:coarse)]:min-h-11 items-center gap-1 rounded bg-button-fill px-2 text-[11px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
          data-remote-download={remoteId}
          onClick={download}
          type="button"
        >
          <Download aria-hidden="true" className="h-3.5 w-3.5" />
          {busy ? busyLabel : CLOUD_DOWNLOAD}
        </button>)}
        {deleteDisabled ? (
          <Tooltip content={disabledReason}>
            <DisabledCloudAction
              ariaLabel={cloudDeleteLabel(remoteName)}
              className="focus-ring ml-auto inline-flex min-h-8 min-w-8 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11 items-center justify-center rounded text-secondary transition-colors duration-150 ease-pro"
              dataAttributes={{ 'data-remote-delete': remoteId }}
            >
              <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
            </DisabledCloudAction>
          </Tooltip>
        ) : <Tooltip content={cloudDeleteLabel(remoteName)} side="bottom"><button
          aria-label={cloudDeleteLabel(remoteName)}
          className="btn btn-ghost focus-ring mo-press ml-auto inline-flex min-h-8 min-w-8 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11 items-center justify-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-danger-surface hover:text-danger"
          data-remote-delete={remoteId}
          onClick={() => setDialog(true)}
          type="button"
        >
          <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
        </button></Tooltip>}
      </div>
      {actionError ? <p className="mt-1 text-[11px] text-primary" role="alert">{actionError}</p> : null}
      {confirmOpen ? (
        <ConfirmDialog
          body={
            cloudDeleteRemoteBody(remoteName)
          }
          confirmLabel={CLOUD_DELETE_FROM_CLOUD}
          failureMessage={CLOUD_PROJECT_DELETE_FAILED}
          onConfirm={confirmDelete}
          onOpenChange={setDialog}
          open
          title={CLOUD_DELETE_FROM_CLOUD_TITLE}
        />
      ) : null}
    </>
  );
}

/** Source-aware entry into the owned review; opening never starts a download. */
export function PlaceholderDownloadButton(props: Parameters<typeof HostedPlaceholderDownloadButton>[0]) {
  if (import.meta.env.VITE_HOSTED_ACCESS_ENABLED?.trim().toLowerCase() === 'true') return <HostedPlaceholderDownloadButton {...props} />;
  return props.source.reason === 'remote-handle' ? <span className="text-[11px] text-secondary">{RECOVERY_COPY.remoteHandle}</span> : null;
}

function HostedPlaceholderDownloadButton({ projectId, documentId, title, source, busy, onRecover }: {
  projectId: string;
  documentId: string;
  title: string;
  source: LibraryDocumentPlaceholderSource;
  busy: boolean;
  onRecover: (opener: HTMLButtonElement, documentId: string) => void;
}) {
  const hosted = useHostedAccess();
  const busyLabel = useLibraryStore((state) => state.syncBusy[projectId]);
  if (source.reason === 'remote-handle') {
    return <span className="text-[11px] text-secondary">{RECOVERY_COPY.remoteHandle}</span>;
  }
  if (!hosted.enabled || !hosted.grant) return null;
  const disabled = !getProjectSyncBackend() || Boolean(busyLabel) || busy;
  return <Tooltip content={disabled ? busyLabel ?? CLOUD_BACKUP_UNAVAILABLE : RECOVERY_COPY.cloudCopy} side="top">
    {disabled ? <DisabledCloudAction ariaLabel={RECOVERY_COPY.launchOne(title)}
      className="focus-ring inline-flex min-h-8 min-w-8 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11 items-center justify-center rounded text-secondary"
      dataAttributes={{ 'data-project-doc-download': documentId }}>
      <Download aria-hidden="true" className="h-3.5 w-3.5" />
    </DisabledCloudAction> : <button aria-label={RECOVERY_COPY.launchOne(title)}
      className="btn btn-ghost focus-ring mo-press inline-flex min-h-8 min-w-8 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11 items-center justify-center rounded text-secondary font-medium transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary"
      data-project-doc-download={documentId} onClick={event => onRecover(event.currentTarget, documentId)} type="button">
      <Download aria-hidden="true" className="h-3.5 w-3.5" />
    </button>}
  </Tooltip>;
}

/**
 * The detail-view "Cloud backup" section: a toggle to opt the project in/out, a
 * status line (badge + Back Up Now / Retry Backup / dismiss), and the handle-source
 * note. Hosted-only. The disable-flow dialog reports its open state up so the
 * overlay Esc-guard stands down while it is showing.
 */
export function CloudBackupSection(props: Parameters<typeof HostedCloudBackupSection>[0]) {
  return import.meta.env.VITE_HOSTED_ACCESS_ENABLED?.trim().toLowerCase() === 'true' ? <HostedCloudBackupSection {...props} /> : null;
}

function HostedCloudBackupSection({
  project,
  onDialogOpenChange,
}: {
  project: LibraryProject;
  onDialogOpenChange: (open: boolean) => void;
}) {
  const hosted = useHostedAccess();
  const busyLabel = useLibraryStore((state) => state.syncBusy[project.id]);
  const authority = useLibraryStore((state) => (
    projectSyncAuthorityProjection(state, project.id, hosted.userId)
  ));
  const authorityEnabled = authority === 'enabled';
  const authorityUnknown = authority === 'unknown';
  const authorityError = useLibraryStore((state) => (
    state.syncAuthorityAccountId === hosted.userId
    && !state.syncAuthorityReady
    && state.syncAuthorityError
  ));
  const accountBoundDisabled = useLibraryStore((state) => (
    state.syncAuthorityAccountId === hosted.userId
    && state.syncAuthorityByProjectId[project.id] === false
  ));
  const updateProjectSyncMeta = useLibraryStore((state) => state.updateProjectSyncMeta);
  const [disableOpen, setDisableOpen] = useState(false);
  if (!hosted.enabled || !hosted.grant) {
    return null;
  }

  const backend = getProjectSyncBackend();
  const bootstrap = getProjectSyncBootstrap(hosted.userId);
  const busy = Boolean(busyLabel);
  const enabled = authorityEnabled;
  const state = syncStateForProject(project, busyLabel, authorityEnabled);
  const label = syncBadgeLabel(state, project, busyLabel);
  const handleCount = handleSourceDocCount(project);
  const writeControlsDisabled = !backend || busy || !backend.canMutateCloud;
  const toggleDisabled = authorityUnknown || !backend || busy || (!enabled && !backend.canMutateCloud);
  const controlsDisabledReason = authorityUnknown
    ? authorityError ? CLOUD_BACKUP_CHECK_FAILED : CLOUD_BACKUP_CHECKING
    : busy ? busyLabel ?? CLOUD_BACKUP_IN_PROGRESS : CLOUD_BACKUP_UNAVAILABLE;
  const retainedCopyState = retainedCloudCopyState(project, accountBoundDisabled);
  const deleteNeedsRetry = retainedCopyState === 'delete-pending';
  const hasRetainedCopy = retainedCopyState === 'retained' || deleteNeedsRetry;
  const visibleSyncError = state === 'error' ? project.sync?.lastError : null;

  const setDialog = (open: boolean) => {
    setDisableOpen(open);
    onDialogOpenChange(open);
  };

  const toggle = () => {
    if (authorityUnknown || !backend || busy || (!enabled && !backend.canMutateCloud)) {
      return;
    }
    if (enabled) {
      setDialog(true);
      return;
    }
    void Promise.resolve(backend.enableBackup(project.id)).catch(() => {
      /* Surfaced through the store's sync meta. */
    });
  };

  const disableBackup = (deleteRemote: boolean) => {
    if (!backend) {
      return;
    }
    void Promise.resolve(backend.disableBackup(project.id, { deleteRemote })).catch(() => {
      /* Surfaced through the store. */
    });
    setDialog(false);
  };

  const backupNow = () => {
    if (!backend || busy) {
      return;
    }
    void Promise.resolve(backend.backupNow(project.id)).catch(() => {
      /* Surfaced through the store. */
    });
  };

  const dismissConflict = () => {
    if (!project.sync) {
      return;
    }
    void updateProjectSyncMeta(project.id, { ...project.sync, replacedRemoteAt: null });
  };

  return (
    <section aria-label={CLOUD_BACKUP_HEADING} className="mt-5" data-cloud-backup-section="true">
      <h3 className="mb-2 flex items-center gap-1.5 text-[12px] font-semibold text-primary">
        <Cloud aria-hidden="true" className="h-3.5 w-3.5 text-secondary" />
        {CLOUD_BACKUP_HEADING}
      </h3>
      <div className="rounded bg-panel-raised p-3">
        <div className="flex items-center justify-between gap-3">
          <label className="text-[12px] text-primary" htmlFor="cloud-backup-toggle">
            {CLOUD_BACKUP_TOGGLE_LABEL}
          </label>
          {authorityUnknown ? (
            <span
              aria-label={authorityError ? CLOUD_BACKUP_CHECK_FAILED : CLOUD_BACKUP_CHECKING}
              className="inline-flex h-5 min-w-9 items-center justify-center text-secondary"
              data-cloud-backup-checking="true"
              role="status"
            >
              {authorityError
                ? <AlertTriangle aria-hidden="true" className="h-3.5 w-3.5 text-danger" />
                : <span aria-hidden="true" className="inline-flex h-3.5 w-3.5 items-center justify-center"><BusyMark size={14} /></span>}
            </span>
          ) : toggleDisabled ? (
            <Tooltip content={controlsDisabledReason}>
              <DisabledCloudAction
                ariaChecked={enabled}
                ariaLabel={CLOUD_BACKUP_TOGGLE_LABEL}
                className={'focus-ring relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-150 ease-pro ' + (enabled ? 'bg-accent' : 'bg-control-fill')}
                dataAttributes={{ 'data-cloud-backup-toggle': 'true' }}
                id="cloud-backup-toggle"
                role="switch"
              >
                <span className={'inline-block h-3.5 w-3.5 rounded-full transition-transform duration-150 ease-pro ' + (enabled ? 'translate-x-5 bg-on-accent' : 'translate-x-0.5 bg-white [:root[data-theme=light]_&]:[box-shadow:var(--thumb-shadow)]')} />
              </DisabledCloudAction>
            </Tooltip>
          ) : <button
            aria-checked={enabled}
            aria-label={CLOUD_BACKUP_TOGGLE_LABEL}
            className={
              'focus-ring relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-150 ease-pro disabled:cursor-default disabled:bg-[var(--button-disabled-fill)] disabled:opacity-100 ' +
              (enabled ? 'bg-accent' : 'bg-[var(--control-edge)]')
            }
            data-cloud-backup-toggle="true"
            id="cloud-backup-toggle"
            onClick={toggle}
            role="switch"
            type="button"
          >
            <span
              className={
                'inline-block h-3.5 w-3.5 rounded-full transition-transform duration-150 ease-pro ' +
                (enabled ? 'translate-x-5 bg-on-accent' : 'translate-x-0.5 bg-white [:root[data-theme=light]_&]:[box-shadow:var(--thumb-shadow)]')
              }
            />
          </button>}
        </div>

        {authorityUnknown ? authorityError ? (
          <div className="mt-2">
            <p className="text-[11px] leading-4 text-primary">{CLOUD_BACKUP_CHECK_FAILED}</p>
            <button
              className="btn btn-quiet focus-ring mo-press mt-2 min-h-8 [@media(pointer:coarse)]:min-h-11 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
              disabled={!bootstrap}
              onClick={() => bootstrap?.retry()}
              type="button"
            >
              {CLOUD_BACKUP_CHECK_RETRY}
            </button>
          </div>
        ) : (
          <p className="mt-2 text-[11px] leading-4 text-secondary">{CLOUD_BACKUP_CHECKING}</p>
        ) : enabled ? (
          <div className="mt-3" data-cloud-backup-status="true">
            <div className="flex flex-wrap items-center gap-2">
              <SyncBadge label={label} state={state} title={syncBadgeTitle(state, project, label)} />
              {writeControlsDisabled ? (
              <Tooltip content={controlsDisabledReason}>
                <DisabledCloudAction
                  ariaLabel={state === 'error' ? CLOUD_RETRY_BACKUP_LABEL : CLOUD_BACKUP_NOW}
                  className="focus-ring inline-flex min-h-8 [@media(pointer:coarse)]:min-h-11 items-center gap-1.5 rounded bg-action px-2.5 text-[12px] font-medium text-on-action transition-colors duration-150 ease-pro"
                  dataAttributes={{ 'data-cloud-backup-now': 'true' }}
                >
                  <Cloud aria-hidden="true" className="h-3.5 w-3.5" />
                  {state === 'error' ? CLOUD_RETRY_BACKUP : CLOUD_BACKUP_NOW}
                </DisabledCloudAction>
              </Tooltip>
              ) : <button
              className="btn btn-solid focus-ring mo-press inline-flex min-h-8 [@media(pointer:coarse)]:min-h-11 items-center gap-1.5 rounded bg-action px-2.5 text-[12px] font-medium text-on-action transition-colors duration-150 ease-pro hover:bg-action-hover"
              data-cloud-backup-now="true"
              onClick={backupNow}
              type="button"
            >
              <Cloud aria-hidden="true" className="h-3.5 w-3.5" />
              {state === 'error' ? CLOUD_RETRY_BACKUP : CLOUD_BACKUP_NOW}
              </button>}
              {state === 'conflict' ? (
              <button
                className="btn btn-quiet focus-ring mo-press inline-flex min-h-8 [@media(pointer:coarse)]:min-h-11 items-center gap-1.5 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
                data-cloud-conflict-dismiss="true"
                onClick={dismissConflict}
                type="button"
              >
                <X aria-hidden="true" className="h-3.5 w-3.5" />
                {CLOUD_DISMISS}
                </button>
              ) : null}
            </div>
            {visibleSyncError ? (
              <p
                className="mt-2 rounded bg-danger-surface px-2 py-1.5 text-[11px] leading-4 text-primary"
                data-cloud-backup-error="true"
                role="status"
              >
                {visibleSyncError}
              </p>
            ) : null}
          </div>
        ) : (
          <div className="mt-2">
            <p className="text-[11px] leading-4 text-secondary">
              {deleteNeedsRetry
                ? CLOUD_DELETE_PENDING
                : hasRetainedCopy ? CLOUD_COPY_KEPT : CLOUD_BACKUP_LOCAL_ONLY}
            </p>
            {hasRetainedCopy ? (
              writeControlsDisabled ? (
                <Tooltip content={controlsDisabledReason}>
                  <DisabledCloudAction
                    ariaLabel={deleteNeedsRetry ? CLOUD_RETRY_DELETE_COPY : CLOUD_DELETE_COPY}
                    className="focus-ring-danger mt-2 min-h-8 [@media(pointer:coarse)]:min-h-11 rounded bg-danger-action px-2.5 text-[12px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-danger-action-hover"
                    dataAttributes={{ 'data-cloud-delete-retry': 'true' }}
                  >
                    {deleteNeedsRetry ? CLOUD_RETRY_DELETE_COPY : CLOUD_DELETE_COPY}
                  </DisabledCloudAction>
                </Tooltip>
              ) : (
              <button
                className="btn btn-solid btn-danger focus-ring-danger mo-press mt-2 min-h-8 [@media(pointer:coarse)]:min-h-11 rounded bg-danger-action px-2.5 text-[12px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-danger-action-hover"
                data-cloud-delete-retry="true"
                onClick={() => disableBackup(true)}
                type="button"
              >
                {deleteNeedsRetry ? CLOUD_RETRY_DELETE_COPY : CLOUD_DELETE_COPY}
              </button>
              )
            ) : null}
          </div>
        )}

        {enabled && handleCount > 0 ? (
          <p className="mt-2 text-[11px] leading-4 text-secondary" data-cloud-handle-note="true">
            {cloudLinkedFilesNote(handleCount)}
          </p>
        ) : null}
      </div>

      <Dialog
        description={cloudTurnOffBody(project.name)}
        onOpenChange={setDialog}
        open={disableOpen}
        title={CLOUD_TURN_OFF_TITLE}
      >
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button
            className="btn btn-quiet focus-ring mo-press min-h-8 [@media(pointer:coarse)]:min-h-11 rounded bg-button-fill px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
            onClick={() => setDialog(false)}
            type="button"
          >
            {CLOUD_CANCEL}
          </button>
          <button
            className="btn btn-quiet focus-ring mo-press min-h-8 [@media(pointer:coarse)]:min-h-11 rounded bg-button-fill px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
            data-cloud-backup-keep="true"
            onClick={() => disableBackup(false)}
            type="button"
          >
            {CLOUD_KEEP_COPY}
          </button>
          <button
            className="btn btn-solid btn-danger focus-ring-danger mo-press min-h-8 [@media(pointer:coarse)]:min-h-11 rounded bg-danger-action px-3 text-[12px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-danger-action-hover"
            data-cloud-backup-delete="true"
            onClick={() => disableBackup(true)}
            type="button"
          >
            {CLOUD_DELETE_COPY}
          </button>
        </div>
      </Dialog>
    </section>
  );
}
