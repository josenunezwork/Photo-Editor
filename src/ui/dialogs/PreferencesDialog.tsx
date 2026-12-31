import { AccountsDialogWait } from './accounts/AccountsDialogWait';
import { Suspense, lazy, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

import { KeyRound, Monitor, Moon, RotateCcw, Sun } from 'lucide-react';
import { SlidersHorizontal } from '@/ui/icons/startupIcons';

import {
  APPEARANCE_RESOLVED_EVENT,
  resolveThemeMode,
  type AppearanceState,
  type ResolvedThemeMode,
  type ThemeMode,
} from '@/lib/platform/appearance';
import {
  EXPERIENCE_MODE_OPTIONS,
  experienceModeOption,
  type ExperienceMode,
} from '@/lib/shell/experienceMode';
import { storeText } from '@/lib/platform/storedList';
import { HEAD_START_KEY, headStartAllowed } from '@/lib/selection/headStartChoice';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { ASK_PHOTO_OPEN_COPY } from '@/lib/shell/askPhotoOpenCopy';
import { usePaidImageGenerationPreference } from '@/lib/shell/paidImageGenerationPreference';
import { Dialog, ToggleGroup } from '@/ui/primitives';
import { SwitchFace } from '@/ui/primitives/Switch';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_CANCEL_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { openProjectHub } from '@/lib/shell/projectHub';
import { showSafetyCopies } from '@/lib/shell/safetyCopiesOpen';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { estimateBrowserStorage, storageMeterMeta, type StorageMeterMeta } from '@/lib/library/storageUsage';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { ACCOUNTS_PREFERENCE_COPY, PAID_IMAGE_GENERATION_PREFERENCE_COPY, PREFERENCES_COPY as COPY } from './preferencesCopy';

// Desktop only: loads when a person opens it, never in the web build's path.
const DesktopAccountsDialog = lazy(() => import('./accounts/DesktopAccountsDialog'));
const NewAskPreference = lazy(() => import('./accounts/NewAskPreference'));

const THEME_ICONS = {
  dark: <Moon aria-hidden="true" size={13} />, light: <Sun aria-hidden="true" size={13} />, system: <Monitor aria-hidden="true" size={13} />,
} as const;

/** Every row: words on the left, the control on the right edge. The floor fits a name and a line of help. */
const ROW_CLASS = 'flex min-h-12 items-center justify-between gap-3 px-3 py-1.5';

/** The button at a row's right edge: Reset Workspace and Power… look the same. */
const ROW_BUTTON_CLASS = `btn btn-quiet focus-ring mo-press ${DIALOG_ACTION_HEIGHT_CLASS} inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded bg-button-fill px-3 text-[12px] font-medium text-primary transition-[color,background-color,transform] duration-[var(--motion-fast)] ease-pro hover:bg-button-fill-hover`;

export function PreferencesDialog({
  accountsRequest = 0,
  appearance,
  canResetWorkspace,
  experienceMode,
  onAccountsRequestHandled,
  onExperienceModeChange,
  onOpenChange,
  onResetWorkspace,
  onThemeChange,
  onTogglePixelGrid,
  open,
  showPixelGrid,
}: {
  appearance: AppearanceState;
  canResetWorkspace: boolean;
  experienceMode: ExperienceMode;
  onExperienceModeChange: (mode: ExperienceMode) => void;
  onOpenChange: (open: boolean) => void;
  onResetWorkspace: () => void;
  onThemeChange: (theme: ThemeMode) => void;
  onTogglePixelGrid: () => void;
  open: boolean;
  /** Bumped by each Settings… (Cmd+,): open Accounts alone on desktop, in place of Preferences. */
  accountsRequest?: number;
  /** Called with the request once Accounts is open, so the owner can clear it and it is never replayed. */
  onAccountsRequestHandled?: (request: number) => void;
  showPixelGrid: boolean;
}) {
  const showAskOnPhotoOpen = useAgentWorkspaceStore(state => state.showAskOnPhotoOpen);
  const setShowAskOnPhotoOpen = useAgentWorkspaceStore(state => state.setShowAskOnPhotoOpen);
  const paidImageGeneration = usePaidImageGenerationPreference(state => state.choice ?? true);
  const [headStart, setHeadStart] = useState(headStartAllowed);
  const [resolvedSystemTheme, setResolvedSystemTheme] = useState<ResolvedThemeMode>(() => resolveThemeMode('system'));
  useEffect(() => {
    if (!open || appearance.theme !== 'system') return;
    setResolvedSystemTheme(resolveThemeMode('system'));
    const handleResolved = (event: Event) => {
      const detail = (event as CustomEvent<{ theme?: unknown }>).detail;
      if (detail?.theme === 'dark' || detail?.theme === 'light') {
        setResolvedSystemTheme(detail.theme);
      } else {
        setResolvedSystemTheme(resolveThemeMode('system'));
      }
    };
    window.addEventListener(APPEARANCE_RESOLVED_EVENT, handleResolved);
    return () => window.removeEventListener(APPEARANCE_RESOLVED_EVENT, handleResolved);
  }, [open, appearance.theme]);
  // Opens focused on the first section, not the header's close button and not the
  // workspace choice inside it: an arrow key on a focused choice would switch
  // workspaces before the person has read the section it sits in.
  const generalSectionRef = useRef<HTMLElement>(null);
  const [accountsOpen, setAccountsOpen] = useState(false);
  const host = getPlatformHost();
  const desktopAccounts = Boolean(host.keys) || Boolean(host.accounts);
  const openRef = useRef(open);
  openRef.current = open;
  // One way into Accounts from anywhere: it replaces Preferences rather than stacking over it, and returns focus to
  // whatever opened Preferences, as any dialog does.
  const openAccounts = () => {
    setAccountsOpen(true);
    if (openRef.current) onOpenChange(false);
  };
  // Accounts opened from Preferences' own button goes back there on close, with focus on that button, rather
  // than dropping it on the page: the button that opened Accounts no longer exists while Preferences is closed.
  const accountsButtonRef = useRef<HTMLButtonElement>(null);
  const accountsFromPreferencesRef = useRef(false);
  const [accountsFromPreferences, setAccountsFromPreferences] = useState(false);
  const [returnToAccountsButton, setReturnToAccountsButton] = useState(false);
  // What first opened Preferences, kept across the trip through Accounts so the final close still returns there.
  const preferencesOpenerRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  useLayoutEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = open;
    if (!open) {
      setReturnToAccountsButton(false);
      return;
    }
    if (wasOpen || returnToAccountsButton) return;
    const active = document.activeElement;
    preferencesOpenerRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
  }, [open, returnToAccountsButton]);
  const openAccountsFromPreferences = () => {
    accountsFromPreferencesRef.current = true;
    setAccountsFromPreferences(true);
    openAccounts();
  };
  const closeAccounts = () => {
    setAccountsOpen(false);
    setAccountsFromPreferences(false);
    if (!accountsFromPreferencesRef.current) return;
    accountsFromPreferencesRef.current = false;
    setReturnToAccountsButton(true);
    onOpenChange(true);
  };
  const openPreferencesFromAccounts = () => {
    accountsFromPreferencesRef.current = false;
    setAccountsFromPreferences(false);
    setAccountsOpen(false);
    setReturnToAccountsButton(false);
    onOpenChange(true);
  };
  useEffect(() => {
    if (!accountsRequest || !desktopAccounts) return;
    accountsFromPreferencesRef.current = false;
    setAccountsFromPreferences(false);
    openAccounts();
    onAccountsRequestHandled?.(accountsRequest);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new request opens Accounts; new callback identities are not one
  }, [accountsRequest, desktopAccounts]);

  const footer = (
    <button
      className={`${DIALOG_CANCEL_BUTTON_CLASS} shrink-0 whitespace-nowrap`}
      onClick={() => onOpenChange(false)}
      type="button"
    >
      Close
    </button>
  );

  return (
    <>
    <Dialog
      footer={footer}
      icon={SlidersHorizontal}
      initialFocusRef={returnToAccountsButton ? accountsButtonRef : generalSectionRef}
      onOpenChange={onOpenChange}
      open={open}
      returnFocusFallback={() => preferencesOpenerRef.current}
      surfaceWidthClass="w-[min(680px,calc(100vw-32px))]"
      title={COPY.title}
      tone="tool"
    >
      <div className="space-y-4">
        <section aria-labelledby="preferences-general-heading" className="space-y-2 outline-none" ref={generalSectionRef} tabIndex={-1}>
          <div className={DIALOG_SECTION_LABEL_CLASS} id="preferences-general-heading">{COPY.generalHeading}</div>
          <div className="divide-y divide-hairline rounded-floating bg-control-fill">
            <PreferenceRow
              description={experienceModeOption(experienceMode).description.replace(COPY.modeParity, '').trim()}
              label={COPY.workspace}
            >
              <ToggleGroup
                coarse="floor"
                items={EXPERIENCE_MODE_OPTIONS.map((option) => ({
                  ariaLabel: 'Use ' + option.label + ' workspace',
                  describedBy: 'preferences-experience-parity',
                  label: option.label,
                  value: option.value,
                }))}
                label={COPY.workspace}
                onValueChange={(value) => {
                  if (value !== experienceMode) onExperienceModeChange(value as ExperienceMode);
                }}
                value={experienceMode}
              />
              <span className="sr-only" id="preferences-experience-parity">{COPY.modeParity}</span>
            </PreferenceRow>
            <PreferenceRow
              description={appearance.theme === 'system' ? COPY.themeFollowing(resolvedSystemTheme) : COPY.themeFixed[appearance.theme]}
              label={COPY.appearance}
            >
              <ToggleGroup
                coarse="floor"
                items={(['system', 'light', 'dark'] as const).map((mode) => ({
                  icon: THEME_ICONS[mode],
                  label: COPY.themes[mode],
                  value: mode,
                }))}
                label={COPY.appearance}
                onValueChange={(value) => {
                  if (value !== appearance.theme) onThemeChange(value as ThemeMode);
                }}
                value={appearance.theme}
              />
            </PreferenceRow>
            <PreferenceCheck
              checked={showPixelGrid}
              description={COPY.pixelGridDescription}
              label={COPY.pixelGrid}
              onChange={onTogglePixelGrid}
            />
            <PreferenceCheck
              checked={headStart}
              description={COPY.headStartDescription}
              label={COPY.headStart}
              onChange={() => { storeText(HEAD_START_KEY, headStart ? '0' : null); setHeadStart(headStartAllowed()); }}
            />
            <PreferenceRow
              description={canResetWorkspace ? COPY.resetWorkspaceHelp : COPY.resetWorkspaceReason}
              descriptionId="preferences-reset-workspace-help"
              label={COPY.layout}
            >
              <button
                aria-describedby="preferences-reset-workspace-help"
                aria-disabled={!canResetWorkspace}
                className={ROW_BUTTON_CLASS}
                onClick={() => { if (canResetWorkspace) onResetWorkspace(); }}
                type="button"
              >
                <RotateCcw aria-hidden="true" className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                {COPY.resetWorkspace}
              </button>
            </PreferenceRow>
          </div>
        </section>
        <section aria-labelledby="preferences-ask-heading" className="space-y-2">
          <div className={DIALOG_SECTION_LABEL_CLASS} id="preferences-ask-heading">{COPY.askHeading}</div>
          <div className="divide-y divide-hairline rounded-floating bg-control-fill">
            <PreferenceCheck
              checked={showAskOnPhotoOpen}
              description={ASK_PHOTO_OPEN_COPY.description}
              label={ASK_PHOTO_OPEN_COPY.preference}
              onChange={() => setShowAskOnPhotoOpen(!showAskOnPhotoOpen)}
            />
            {__AGENTIC_PROVIDERS__ ? <PreferenceCheck
              checked={paidImageGeneration}
              description={PAID_IMAGE_GENERATION_PREFERENCE_COPY.description}
              label={PAID_IMAGE_GENERATION_PREFERENCE_COPY.label}
              onChange={() => usePaidImageGenerationPreference.getState().setChoice(!paidImageGeneration)}
            /> : null}
            {host.programBox ? <Suspense fallback={null}><NewAskPreference /></Suspense> : null}
            {desktopAccounts ? (
              <PreferenceRow
                description={ACCOUNTS_PREFERENCE_COPY.description}
                label={ACCOUNTS_PREFERENCE_COPY.label}
              >
                <button
                  className={ROW_BUTTON_CLASS}
                  onClick={openAccountsFromPreferences}
                  ref={accountsButtonRef}
                  type="button"
                >
                  <KeyRound aria-hidden="true" focusable="false" className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                  {ACCOUNTS_PREFERENCE_COPY.open}
                </button>
              </PreferenceRow>
            ) : null}
          </div>
        </section>
        <StorageSection onSafetyCopies={() => {
          onOpenChange(false);
          openProjectHub({ section: 'projects', projectId: null, onApplied: () => showSafetyCopies('folder') });
        }} />
      </div>
    </Dialog>
    {accountsOpen ? (
      <Suspense fallback={<AccountsDialogWait onClose={closeAccounts} />}>
        <DesktopAccountsDialog
          host={host}
          onOpenChange={(next) => { if (!next) closeAccounts(); }}
          onOpenPreferences={accountsFromPreferences ? undefined : openPreferencesFromAccounts}
          open
        />
      </Suspense>
    ) : null}
    </>
  );
}

/** A setting's name and its one line of help, with the control at the right edge. */
function PreferenceRow({
  children,
  description,
  descriptionId,
  label,
}: {
  children: ReactNode;
  description?: string;
  descriptionId?: string;
  label: string;
}) {
  return (
    <div className={ROW_CLASS}>
      <div className="min-w-0">
        <div className="text-[12px] text-primary">{label}</div>
        {description ? <p className="text-[11px] leading-snug text-muted" id={descriptionId}>{description}</p> : null}
      </div>
      {children}
    </div>
  );
}

/**
 * The storage readout is read once each time Preferences opens. Its row is there from the first frame, so the answer never
 * makes the dialog grow; it goes only where the browser cannot say.
 */
function StorageSection({ onSafetyCopies }: { onSafetyCopies: () => void }) {
  const [meter, setMeter] = useState<StorageMeterMeta | 'reading' | null>('reading');
  useEffect(() => {
    let live = true;
    void estimateBrowserStorage({ fresh: true }).then((estimate) => {
      if (live) setMeter(estimate && estimate.quotaBytes > 0 ? storageMeterMeta(estimate.usageBytes, estimate.quotaBytes) : null);
    });
    return () => { live = false; };
  }, []);
  return (
    <section aria-labelledby="preferences-storage-heading" className="space-y-2">
      <div className={DIALOG_SECTION_LABEL_CLASS} id="preferences-storage-heading">{COPY.storageHeading}</div>
      <div className="divide-y divide-hairline rounded-floating bg-control-fill">
        {meter ? <PreferenceRow description={COPY.storageDescription} label={COPY.storage}>
          <span className="shrink-0 text-[12px] tabular-nums text-secondary">
            {meter === 'reading' ? null : COPY.storageUsage(meter.usageLabel, meter.quotaLabel)}
          </span>
        </PreferenceRow> : null}
        <PreferenceRow description={COPY.safetyCopiesDescription} label={COPY.safetyCopies}>
          <button className={ROW_BUTTON_CLASS} data-safety-copies-open="true" onClick={onSafetyCopies} type="button">{COPY.safetyCopiesOpen}</button>
        </PreferenceRow>
      </div>
    </section>
  );
}

/** A row like `PreferenceRow` that is one switch: a press anywhere on it flips the setting. */
function PreferenceCheck({
  checked,
  description,
  label,
  onChange,
}: {
  checked: boolean;
  description: string;
  label: string;
  onChange: () => void;
}) {
  const labelId = useId();
  const descriptionId = useId();
  return (
    <button
      aria-checked={checked}
      aria-describedby={descriptionId}
      aria-labelledby={labelId}
      className={`${ROW_CLASS} focus-ring w-full cursor-pointer text-left transition-colors duration-[var(--motion-fast)] first:rounded-t-floating last:rounded-b-floating hover:bg-control-fill-hover`}
      onClick={onChange}
      role="switch"
      type="button"
    >
      <span className="block min-w-0">
        <span className="block text-[12px] text-primary" id={labelId}>{label}</span>
        <span className="block text-[11px] leading-snug text-muted" id={descriptionId}>{description}</span>
      </span>
      <SwitchFace on={checked} />
    </button>
  );
}
