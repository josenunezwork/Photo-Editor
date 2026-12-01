import { useId, useRef } from 'react';

import { Check, SlidersHorizontal, Sparkles } from 'lucide-react';
import { clsx } from 'clsx';

import {
  ACCENT_PRESETS,
  type AppearanceState,
  type ThemeMode,
} from '@/lib/platform/appearance';
import {
  EXPERIENCE_MODE_OPTIONS,
  EXPERIENCE_MODE_PARITY_NOTE,
  type ExperienceMode,
} from '@/lib/shell/experienceMode';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { ASK_PHOTO_OPEN_COPY } from '@/lib/shell/askPhotoOpenCopy';
import { usePaidImageGenerationPreference } from '@/lib/shell/paidImageGenerationPreference';
import { Dialog, Tooltip } from '@/ui/primitives';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_FOOTER_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { PAID_IMAGE_GENERATION_PREFERENCE_COPY, PREFERENCES_COLORS_STORAGE_NOTE } from './preferencesCopy';

/** Why Reset Workspace is off, shown beside it rather than left to a hover. */
const PREFERENCES_RESET_WORKSPACE_REASON = 'Already the default layout.';

export function PreferencesDialog({
  appearance,
  backgroundColor,
  canResetWorkspace,
  experienceMode,
  foregroundColor,
  onAccentChange,
  onBackgroundChange,
  onForegroundChange,
  onExperienceModeChange,
  onOpenChange,
  onResetColors,
  onResetWorkspace,
  onThemeChange,
  onTogglePanels,
  onTogglePixelGrid,
  onToggleRulers,
  open,
  showPanels,
  showPixelGrid,
  showRulers,
}: {
  appearance: AppearanceState;
  backgroundColor: string;
  canResetWorkspace: boolean;
  experienceMode: ExperienceMode;
  foregroundColor: string;
  onAccentChange: (accent: string) => void;
  onBackgroundChange: (color: string) => void;
  onForegroundChange: (color: string) => void;
  onExperienceModeChange: (mode: ExperienceMode) => void;
  onOpenChange: (open: boolean) => void;
  onResetColors: () => void;
  onResetWorkspace: () => void;
  onThemeChange: (theme: ThemeMode) => void;
  onTogglePanels: () => void;
  onTogglePixelGrid: () => void;
  onToggleRulers: () => void;
  open: boolean;
  showPanels: boolean;
  showPixelGrid: boolean;
  showRulers: boolean;
}) {
  // The first section, not the header's close button and not the workspace
  // cards inside it: Preferences scrolls, and Space on a focused workspace card
  // would switch workspaces before the user has read the section it sits in.
  const showAskOnPhotoOpen = useAgentWorkspaceStore(state => state.showAskOnPhotoOpen);
  const setShowAskOnPhotoOpen = useAgentWorkspaceStore(state => state.setShowAskOnPhotoOpen);
  const paidImageGeneration = usePaidImageGenerationPreference(state => state.choice ?? true);
  const experienceSectionRef = useRef<HTMLElement>(null);

  return (
    <Dialog initialFocusRef={experienceSectionRef} open={open} onOpenChange={onOpenChange} title="Preferences" surfaceWidthClass="w-[min(680px,calc(100vw-32px))]">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <section aria-labelledby="preferences-experience-heading" className="space-y-2" ref={experienceSectionRef} tabIndex={-1}>
          <div className="text-[10px] uppercase tracking-normal text-muted" id="preferences-experience-heading">Workspace experience</div>
          <div className="grid grid-cols-2 gap-2">
            {EXPERIENCE_MODE_OPTIONS.map((option) => {
              const active = experienceMode === option.value;
              const ModeIcon = option.value === 'essentials' ? Sparkles : SlidersHorizontal;

              return (
                <button
                  aria-describedby="preferences-experience-parity"
                  aria-label={'Use ' + option.label + ' workspace'}
                  aria-pressed={active}
                  className={clsx(
                    'focus-ring min-h-[78px] rounded border p-2.5 text-left transition-[background,border,color,transform] duration-150 ease-pro hover:-translate-y-0.5 hover:bg-hover',
                    active
                      ? 'border-accent bg-accent-surface text-primary'
                      : 'border-border bg-input text-secondary',
                  )}
                  key={option.value}
                  onClick={() => onExperienceModeChange(option.value)}
                  type="button"
                >
                  <span className="flex items-center gap-2 text-[12px] font-medium">
                    <ModeIcon aria-hidden="true" className={clsx('h-4 w-4', active ? 'text-accent-hover' : 'text-muted')} />
                    {option.label}
                    {active ? <Check aria-hidden="true" className="ml-auto h-3.5 w-3.5 text-accent-hover" /> : null}
                  </span>
                  <span className="mt-1.5 block text-[10px] leading-4 text-muted">{option.description}</span>
                </button>
              );
            })}
          </div>
          {/* The cards already say what each workspace is; what stays the same
              across them is read with each card rather than printed under both. */}
          <p className="sr-only" id="preferences-experience-parity">{EXPERIENCE_MODE_PARITY_NOTE}</p>
        </section>
        <section aria-labelledby="preferences-appearance-heading" className="space-y-2">
          <div className="text-[10px] uppercase tracking-normal text-muted" id="preferences-appearance-heading">Appearance</div>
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
                <span className="min-w-0 truncate font-mono text-[10px] uppercase text-muted">{appearance.accent}</span>
              </label>
            </div>
          </div>
        </section>
        <section aria-labelledby="preferences-workspace-heading" className="space-y-2 border-t border-border pt-3">
          <div className="text-[10px] uppercase tracking-normal text-muted" id="preferences-workspace-heading">Workspace</div>
          <PreferenceCheck checked={showRulers} label="Show rulers" onChange={onToggleRulers} />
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
          <PreferenceCheck checked={showPanels} label="Show panels" onChange={onTogglePanels} />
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
        <section aria-describedby="preferences-colors-storage" aria-labelledby="preferences-colors-heading" className="space-y-2 border-t border-border pt-3">
          {/* Reset Colors is the section's own action, on its heading row, so the
              footer has one obvious button and the dialog does not grow. */}
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-[10px] uppercase tracking-normal text-muted" id="preferences-colors-heading">Colors</div>
              <p className="text-[11px] text-muted" id="preferences-colors-storage">{PREFERENCES_COLORS_STORAGE_NOTE}</p>
            </div>
            <button
              className={`focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary`}
              onClick={onResetColors}
              type="button"
            >
              Reset Colors
            </button>
          </div>
          <ColorPreference label="Foreground" onChange={onForegroundChange} value={foregroundColor} />
          <ColorPreference label="Background" onChange={onBackgroundChange} value={backgroundColor} />
        </section>
        <div className={DIALOG_FOOTER_CLASS + ' sm:col-span-2'}>
          <button className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={() => onOpenChange(false)} type="button">
            Done
          </button>
        </div>
      </div>
    </Dialog>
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
    <label className="flex min-h-8 cursor-pointer items-center gap-2 rounded border border-border bg-input px-2 py-1.5 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary focus-within:border-accent [@media(pointer:coarse)]:min-h-11">
      <input aria-label={label} aria-describedby={description ? descriptionId : undefined} checked={checked} className="h-3.5 w-3.5 accent-[var(--accent)]" onChange={onChange} type="checkbox" />
      <span className="min-w-0">
        <span className="block leading-4">{label}</span>
        {description ? <span id={descriptionId} className="block text-[10px] leading-3 text-muted">{description}</span> : null}
      </span>
    </label>
  );
}

function ColorPreference({ label, onChange, value }: { label: string; onChange: (value: string) => void; value: string }) {
  return (
    <label className="grid grid-cols-[88px_1fr] items-center gap-2 text-[12px] text-secondary">
      <span>{label}</span>
      <span className="flex h-8 items-center gap-2 rounded border border-border bg-input px-2 [@media(pointer:coarse)]:min-h-11">
        <input className="h-4 w-7 cursor-pointer rounded border border-border bg-transparent p-0 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" onChange={(event) => onChange(event.currentTarget.value)} type="color" value={value} />
        <span className="font-mono text-[11px] uppercase">{value}</span>
      </span>
    </label>
  );
}
