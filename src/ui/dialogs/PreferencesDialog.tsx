import { Suspense, lazy, useEffect, useId, useRef, useState } from 'react';

import { Check } from 'lucide-react';
import { clsx } from 'clsx';

import {
  ACCENT_PRESETS,
  type AppearanceState,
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
import { Dialog, ToggleGroup, Tooltip } from '@/ui/primitives';
import { DIALOG_ACTION_HEIGHT_CLASS } from '@/ui/primitives/dialogLayout';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { ACCOUNTS_PREFERENCE_COPY, PAID_IMAGE_GENERATION_PREFERENCE_COPY } from './preferencesCopy';

// Desktop only: loads when a person opens it, never in the web build's path.
const DesktopAccountsDialog = lazy(() => import('./accounts/DesktopAccountsDialog'));

/** Why Reset Workspace is off, shown beside it rather than left to a hover. */
const PREFERENCES_RESET_WORKSPACE_REASON = 'Already the default layout.';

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
  const experienceSectionRef = useRef<HTMLElement>(null);
  const [accountsOpen, setAccountsOpen] = useState(false);
  const host = getPlatformHost();
  const desktopAccounts = Boolean(host.keys) || Boolean(host.accounts);
  const openRef = useRef(open);
  openRef.current = open;
  useEffect(() => {
    if (!accountsRequest || !desktopAccounts) return;
    setAccountsOpen(true);
    if (openRef.current) onOpenChange(false);
    onAccountsRequestHandled?.(accountsRequest);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new request opens Accounts; new callback identities are not one
  }, [accountsRequest, desktopAccounts]);

  return (
    <>
    <Dialog initialFocusRef={experienceSectionRef} open={open} onOpenChange={onOpenChange} title="Preferences" surfaceWidthClass="w-[min(680px,calc(100vw-32px))]">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <section aria-labelledby="preferences-experience-heading" className="space-y-2 outline-none" ref={experienceSectionRef} tabIndex={-1}>
          <div className="text-[11px] text-secondary" id="preferences-experience-heading">Workspace experience</div>
          <ToggleGroup
            coarse="floor"
            items={EXPERIENCE_MODE_OPTIONS.map((option) => ({
              ariaLabel: 'Use ' + option.label + ' workspace',
              describedBy: 'preferences-experience-parity',
              label: option.label,
              value: option.value,
            }))}
            label="Workspace experience"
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
        <section aria-labelledby="preferences-appearance-heading" className="space-y-2">
          <div className="text-[11px] text-secondary" id="preferences-appearance-heading">Appearance</div>
          <div className="grid grid-cols-[88px_1fr] items-center gap-2 text-[12px] text-secondary">
            <span id="preferences-theme-label">Theme</span>
            <div aria-labelledby="preferences-theme-label" className="inline-flex overflow-hidden rounded border border-border bg-input" role="group">
              {(['dark', 'light', 'system'] as const).map((mode) => (
                <button
                  aria-pressed={appearance.theme === mode}
                  className={clsx(
                    'focus-ring h-7 flex-1 px-3 text-[12px] capitalize transition-colors duration-150 ease-pro [@media(pointer:coarse)]:h-11',
                    appearance.theme === mode
                      ? 'bg-active text-primary'
                      : 'text-secondary hover:bg-hover hover:text-primary',
                  )}
                  key={mode}
                  onClick={() => onThemeChange(mode)}
                  type="button"
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-[88px_1fr] items-start gap-2 text-[12px] text-secondary">
            <span className="pt-1">Accent</span>
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              {ACCENT_PRESETS.map((preset) => {
                const active = appearance.accent.toLowerCase() === preset.value.toLowerCase();

                return (
                  <Tooltip content={preset.name} key={preset.id} side="top">
                    <button
                      aria-label={'Accent ' + preset.name}
                      aria-pressed={active}
                      className={clsx(
                        'focus-ring grid h-6 w-6 place-items-center rounded-full border transition-transform duration-150 ease-pro [@media(pointer:coarse)]:h-9 [@media(pointer:coarse)]:w-9',
                        active ? 'border-primary' : 'border-border',
                      )}
                      onClick={() => onAccentChange(preset.value)}
                      style={{ backgroundColor: preset.value }}
                      type="button"
                    >
                      {active ? <Check aria-hidden="true" className="h-3.5 w-3.5 text-white drop-shadow" /> : null}
                    </button>
                  </Tooltip>
                );
              })}
              <label className="ml-1 flex h-6 min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded border border-border bg-input px-1.5 [@media(pointer:coarse)]:ml-0 [@media(pointer:coarse)]:min-h-11">
                <input
                  aria-label="Custom accent color"
                  className="h-4 w-5 shrink-0 cursor-pointer rounded border border-border bg-transparent p-0 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
                  onChange={(event) => onAccentChange(event.currentTarget.value)}
                  type="color"
                  value={appearance.accent}
                />
                <span className="min-w-0 truncate font-mono text-[11px] text-muted">{appearance.accent}</span>
              </label>
            </div>
          </div>
        </section>
        <section aria-labelledby="preferences-workspace-heading" className="space-y-2 border-t border-border pt-3 sm:col-span-2">
          <div className="text-[11px] text-secondary" id="preferences-workspace-heading">Workspace</div>
          <PreferenceCheck
            checked={showPixelGrid}
            description="Visible at 800% zoom and higher."
            label="Show pixel grid"
            onChange={onTogglePixelGrid}
          />
          <PreferenceCheck checked={showAskOnPhotoOpen} label={ASK_PHOTO_OPEN_COPY.preference} onChange={() => setShowAskOnPhotoOpen(!showAskOnPhotoOpen)} />
          {__AGENTIC_PROVIDERS__ ? <PreferenceCheck
            checked={paidImageGeneration}
            description={PAID_IMAGE_GENERATION_PREFERENCE_COPY.description}
            label={PAID_IMAGE_GENERATION_PREFERENCE_COPY.label}
            onChange={() => usePaidImageGenerationPreference.getState().setChoice(!paidImageGeneration)}
          /> : null}
          <div className="flex flex-wrap items-center gap-2">
            <button
              aria-describedby={canResetWorkspace ? undefined : 'preferences-reset-workspace-reason'}
              className={`focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40`}
              disabled={!canResetWorkspace}
              onClick={onResetWorkspace}
              type="button"
            >
              Reset Workspace
            </button>
            {canResetWorkspace ? null : (
              <span className="text-[11px] text-muted" id="preferences-reset-workspace-reason">{PREFERENCES_RESET_WORKSPACE_REASON}</span>
            )}
          </div>
        </section>
        {desktopAccounts ? (
          <section aria-labelledby="preferences-accounts-heading" className="space-y-2 border-t border-border pt-3 sm:col-span-2">
            <div className="text-[11px] text-secondary" id="preferences-accounts-heading">{ACCOUNTS_PREFERENCE_COPY.heading}</div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                className={`focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary`}
                onClick={() => setAccountsOpen(true)}
                type="button"
              >
                {ACCOUNTS_PREFERENCE_COPY.open}
              </button>
              <span className="text-[11px] text-muted">{ACCOUNTS_PREFERENCE_COPY.description}</span>
            </div>
          </section>
        ) : null}
      </div>
    </Dialog>
    {accountsOpen ? (
      <Suspense fallback={null}>
        <DesktopAccountsDialog host={host} onOpenChange={(next) => { if (!next) setAccountsOpen(false); }} open />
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
  const descriptionId = useId();
  return (
    <label className="flex min-h-8 cursor-pointer items-start gap-2 py-1 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:text-primary [@media(pointer:coarse)]:min-h-11">
      <input aria-label={label} aria-describedby={description ? descriptionId : undefined} checked={checked} className="focus-ring mt-0.5 h-3.5 w-3.5 shrink-0 accent-[var(--accent)]" onChange={onChange} type="checkbox" />
      <span className="min-w-0">
        <span className="block leading-4">{label}</span>
        {description ? <span id={descriptionId} className="block text-[11px] leading-4 text-muted">{description}</span> : null}
      </span>
    </label>
  );
}
