import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { Check, KeyRound, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { clsx } from 'clsx';

import {
  ACCENT_PRESETS,
  APPEARANCE_RESOLVED_EVENT,
  DEFAULT_ACCENT,
  GRAPHITE_ACCENT,
  accentVarsFor,
  normalizeAccent,
  resolveThemeMode,
  type AppearanceState,
  type ResolvedThemeMode,
  type ThemeMode,
} from '@/lib/platform/appearance';
import {
  EXPERIENCE_MODE_OPTIONS,
  EXPERIENCE_MODE_PARITY_NOTE,
  experienceModeOption,
  type ExperienceMode,
} from '@/lib/shell/experienceMode';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { ASK_PHOTO_OPEN_COPY } from '@/lib/shell/askPhotoOpenCopy';
import { usePaidImageGenerationPreference } from '@/lib/shell/paidImageGenerationPreference';
import { ColorSwatch, Dialog, Switch, ToggleGroup, Tooltip } from '@/ui/primitives';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_CANCEL_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { ACCOUNTS_PREFERENCE_COPY, PAID_IMAGE_GENERATION_PREFERENCE_COPY, PREFERENCES_COPY as COPY } from './preferencesCopy';

// Desktop only: loads when a person opens it, never in the web build's path.
const DesktopAccountsDialog = lazy(() => import('./accounts/DesktopAccountsDialog'));

export function PreferencesDialog({
  accountsRequest = 0,
  appearance,
  canResetWorkspace,
  experienceMode,
  onAccentChange,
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
  onAccentChange: (accent: string) => void;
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
  // The first section, not the header's close button and not the workspace
  // cards inside it: Preferences scrolls, and Space on a focused workspace card
  // would switch workspaces before the user has read the section it sits in.
  const showAskOnPhotoOpen = useAgentWorkspaceStore(state => state.showAskOnPhotoOpen);
  const setShowAskOnPhotoOpen = useAgentWorkspaceStore(state => state.setShowAskOnPhotoOpen);
  const paidImageGeneration = usePaidImageGenerationPreference(state => state.choice ?? true);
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
  const experienceSectionRef = useRef<HTMLElement>(null);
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

  const effectiveTheme = appearance.theme === 'system' ? resolvedSystemTheme : appearance.theme;
  const normalizedAccent = normalizeAccent(appearance.accent) ?? DEFAULT_ACCENT;
  const resolvedAccent = accentVarsFor(normalizedAccent, effectiveTheme).accent;
  // Pass the chosen hex to the picker so Light-mode contrast clamping does not pull the handle back during drags.
  const pickerAccent = normalizedAccent === GRAPHITE_ACCENT ? resolvedAccent : normalizedAccent;
  const accentAdjusted = normalizedAccent !== GRAPHITE_ACCENT && resolvedAccent.toLowerCase() !== pickerAccent.toLowerCase();

  const footer = (
    <>
      <div className="mr-auto flex min-w-0 flex-wrap items-center gap-2">
        <button
          aria-describedby={canResetWorkspace ? undefined : 'preferences-reset-workspace-reason'}
          aria-disabled={!canResetWorkspace}
          className={`btn btn-ghost focus-ring mo-press ${DIALOG_ACTION_HEIGHT_CLASS} inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded px-2 text-[12px] font-medium text-secondary transition-[color,background-color,transform] duration-[var(--motion-fast)] ease-pro hover:bg-control-fill-hover hover:text-primary active:scale-[.98]`}
          onClick={() => { if (canResetWorkspace) onResetWorkspace(); }}
          type="button"
        >
          <RotateCcw aria-hidden="true" className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
          {COPY.resetWorkspace}
        </button>
        {canResetWorkspace ? null : (
          <span className="text-[11px] text-muted" id="preferences-reset-workspace-reason">
            {COPY.resetWorkspaceReason}
          </span>
        )}
      </div>
      <button
        className={`${DIALOG_CANCEL_BUTTON_CLASS} shrink-0 whitespace-nowrap`}
        onClick={() => onOpenChange(false)}
        type="button"
      >
        Close
      </button>
    </>
  );

  return (
    <>
    <Dialog
      footer={footer}
      icon={SlidersHorizontal}
      initialFocusRef={returnToAccountsButton ? accountsButtonRef : experienceSectionRef}
      onOpenChange={onOpenChange}
      open={open}
      returnFocusFallback={() => preferencesOpenerRef.current}
      surfaceWidthClass="w-[min(680px,calc(100vw-32px))]"
      title={COPY.title}
      tone="tool"
    >
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <section aria-labelledby="preferences-experience-heading" className="space-y-2.5 outline-none" ref={experienceSectionRef} tabIndex={-1}>
          <div className={DIALOG_SECTION_LABEL_CLASS} id="preferences-experience-heading">{COPY.modeHeading}</div>
          <ToggleGroup
            coarse="floor"
            items={EXPERIENCE_MODE_OPTIONS.map((option) => ({
              ariaLabel: 'Use ' + option.label + ' workspace',
              describedBy: 'preferences-experience-parity',
              label: option.label,
              value: option.value,
            }))}
            label={COPY.modeHeading}
            onValueChange={(value) => {
              if (value !== experienceMode) onExperienceModeChange(value as ExperienceMode);
            }}
            value={experienceMode}
          />
          <p className="text-[11px] leading-4 text-muted">{experienceModeOption(experienceMode).description}</p>
          {/* The line above says what the chosen workspace is; what stays the same
              across them is read with each option rather than printed under both. */}
          <p className="sr-only" id="preferences-experience-parity">{EXPERIENCE_MODE_PARITY_NOTE}</p>
        </section>
        <section aria-labelledby="preferences-appearance-heading" className="space-y-2.5">
          <div className={DIALOG_SECTION_LABEL_CLASS} id="preferences-appearance-heading">{COPY.appearanceHeading}</div>
          <div className="grid grid-cols-[60px_1fr] items-start gap-3 text-[12px] text-secondary">
            <span className="pt-1.5" id="preferences-theme-label">{COPY.theme}</span>
            <div className="space-y-1">
              <ToggleGroup
                coarse="floor"
                items={(['system', 'light', 'dark'] as const).map((mode) => ({
                  label: COPY.themes[mode],
                  value: mode,
                }))}
                label={COPY.theme}
                onValueChange={(value) => {
                  if (value !== appearance.theme) onThemeChange(value as ThemeMode);
                }}
                value={appearance.theme}
              />
              {appearance.theme === 'system' ? (
                <p className="text-[11px] leading-4 text-muted">{COPY.themeFollowing(resolvedSystemTheme)}</p>
              ) : null}
            </div>
          </div>
          <div className="grid grid-cols-[60px_1fr] items-start gap-3 text-[12px] text-secondary">
            <span className="pt-1">{COPY.accent}</span>
            <div className="flex min-w-0 flex-col gap-2">
              <div className="grid w-fit grid-cols-8 gap-1.5 [@media(pointer:coarse)]:grid-cols-4">
                {ACCENT_PRESETS.map((preset) => {
                  const active = normalizedAccent === preset.value.toLowerCase();
                  // Graphite is a per-theme ink, not a hex, so every swatch paints the fill and check it resolves to.
                  const swatch = accentVarsFor(preset.value, effectiveTheme);

                  return (
                    <Tooltip content={preset.name} key={preset.id} side="top">
                      <button
                        aria-label={COPY.accentNamed(preset.name)}
                        aria-pressed={active}
                        className={clsx(
                          'focus-ring grid h-6 w-6 place-items-center rounded-full transition-transform duration-150 ease-pro hover:scale-105 active:scale-95 [@media(pointer:coarse)]:h-9 [@media(pointer:coarse)]:w-9',
                          active
                            ? '[&:not(:focus-visible)]:ring-[1.5px] [&:not(:focus-visible)]:ring-primary [&:not(:focus-visible)]:ring-offset-1 [&:not(:focus-visible)]:ring-offset-elevated'
                            : '[&:not(:focus-visible)]:shadow-[inset_0_0_0_1px_var(--hairline)]',
                        )}
                        onClick={() => onAccentChange(preset.value)}
                        style={{ backgroundColor: swatch.accent, color: swatch.onAccent }}
                        type="button"
                      >
                        {active ? <Check aria-hidden="true" className="h-3.5 w-3.5 drop-shadow" strokeWidth={2.5} /> : null}
                      </button>
                    </Tooltip>
                  );
                })}
              </div>
              <div className="inline-flex w-fit max-w-full items-center gap-2 rounded-floating bg-control-fill py-0.5 pl-1.5 pr-2.5">
                <ColorSwatch hideLabel label={COPY.customAccent} onChange={onAccentChange} value={pickerAccent} />
                <Tooltip content={<span className="numeric font-mono uppercase">{pickerAccent}</span>} side="top">
                  <span className="whitespace-nowrap text-[11px] text-secondary">{COPY.customAccentChip}</span>
                </Tooltip>
              </div>
              {accentAdjusted ? (
                <p className="text-[11px] leading-4 text-muted">{COPY.accentAdjusted(resolvedAccent)}</p>
              ) : null}
            </div>
          </div>
        </section>
        <section aria-labelledby="preferences-ask-heading" className="space-y-2.5 border-t border-hairline pt-4 sm:col-span-2">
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
          </div>
        </section>
        <section aria-labelledby="preferences-workspace-heading" className="space-y-2.5 border-t border-hairline pt-4 sm:col-span-2">
          <div className={DIALOG_SECTION_LABEL_CLASS} id="preferences-workspace-heading">{COPY.workspaceHeading}</div>
          <div className="divide-y divide-hairline rounded-floating bg-control-fill">
            <PreferenceCheck
              checked={showPixelGrid}
              description={COPY.pixelGridDescription}
              label={COPY.pixelGrid}
              onChange={onTogglePixelGrid}
            />
          </div>
        </section>
        {desktopAccounts ? (
          <section aria-labelledby="preferences-accounts-heading" className="space-y-2.5 border-t border-hairline pt-4 sm:col-span-2">
            <div className={DIALOG_SECTION_LABEL_CLASS} id="preferences-accounts-heading">{ACCOUNTS_PREFERENCE_COPY.heading}</div>
            <div className="flex items-center justify-between gap-3">
              <p className="min-w-0 text-[12px] text-secondary">{ACCOUNTS_PREFERENCE_COPY.description}</p>
              <button
                className={`btn btn-quiet focus-ring mo-press ${DIALOG_ACTION_HEIGHT_CLASS} inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded bg-button-fill px-3 text-[12px] font-medium text-primary transition-[color,background-color,transform] duration-[var(--motion-fast)] ease-pro hover:bg-button-fill-hover active:scale-[.98]`}
                onClick={openAccountsFromPreferences}
                ref={accountsButtonRef}
                type="button"
              >
                <KeyRound aria-hidden="true" focusable="false" className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                {ACCOUNTS_PREFERENCE_COPY.open}
              </button>
            </div>
          </section>
        ) : null}
      </div>
    </Dialog>
    {accountsOpen ? (
      <Suspense fallback={null}>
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

function PreferenceCheck({
  checked,
  description,
  label,
  onChange,
}: {
  checked: boolean;
  description?: string;
  label: string;
  onChange: () => void;
}) {
  return (
    <div className="px-3 py-2">
      <Switch
        checked={checked}
        className="w-full [&>span]:-mt-0.5 [&>span]:pb-0 [&>span]:text-muted"
        description={description}
        label={label}
        onChange={onChange}
        rowClassName="min-h-7 w-full"
      />
    </div>
  );
}
