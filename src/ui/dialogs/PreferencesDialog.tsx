import { Check, SlidersHorizontal, Sparkles } from 'lucide-react';
import { clsx } from 'clsx';

import {
  ACCENT_PRESETS,
  appearanceSummary,
  type AppearanceState,
  type ThemeMode,
} from '@/lib/platform/appearance';
import {
  EXPERIENCE_MODE_OPTIONS,
  experienceModeSummary,
  type ExperienceMode,
} from '@/lib/shell/experienceMode';
import { preferencesSummary } from '@/lib/platform/preferences';
import { Dialog, Tooltip } from '@/ui/primitives';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_SPLIT_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';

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
  const summary = preferencesSummary({
    backgroundColor,
    canResetWorkspace,
    experienceMode,
    foregroundColor,
    showPanels,
    showPixelGrid,
    showRulers,
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Preferences">
      <div className="space-y-4">
        <div className="rounded border border-border bg-input px-3 py-2 text-[11px] leading-5 text-secondary">
          <div className="text-muted">Current preferences</div>
          <div className="numeric break-words text-primary">{summary}</div>
        </div>
        <section aria-labelledby="preferences-experience-heading" className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <div className="text-[10px] uppercase tracking-normal text-muted" id="preferences-experience-heading">Workspace experience</div>
            <div className="numeric truncate text-[10px] text-muted">{experienceModeSummary(experienceMode)}</div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {EXPERIENCE_MODE_OPTIONS.map((option) => {
              const active = experienceMode === option.value;
              const ModeIcon = option.value === 'essentials' ? Sparkles : SlidersHorizontal;

              return (
                <button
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
          <p className="text-[10px] leading-4 text-muted">
            Both workspaces use the same document, history, shortcuts, and file format. Only direct controls change.
          </p>
        </section>
        <section aria-labelledby="preferences-appearance-heading" className="space-y-2">
          <div className="flex items-center justify-between">
            <div className="text-[10px] uppercase tracking-normal text-muted" id="preferences-appearance-heading">Appearance</div>
            <div className="numeric text-[10px] text-muted">{appearanceSummary(appearance)}</div>
          </div>
          <div className="grid grid-cols-[88px_1fr] items-center gap-2 text-[12px] text-secondary">
            <span>Theme</span>
            <div className="inline-flex overflow-hidden rounded border border-border bg-input">
              {(['dark', 'light', 'system'] as const).map((mode) => (
                <button
                  aria-pressed={appearance.theme === mode}
                  className={clsx(
                    'focus-ring h-7 flex-1 px-3 text-[12px] capitalize transition-colors duration-150 ease-pro',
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
            <div className="flex flex-wrap items-center gap-1.5">
              {ACCENT_PRESETS.map((preset) => {
                const active = appearance.accent.toLowerCase() === preset.value.toLowerCase();

                return (
                  <Tooltip content={preset.name} key={preset.id} side="top">
                    <button
                      aria-label={'Accent ' + preset.name}
                      aria-pressed={active}
                      className={clsx(
                        'focus-ring grid h-6 w-6 place-items-center rounded-full border transition-transform duration-150 ease-pro hover:scale-110',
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
              <label className="ml-1 flex h-6 cursor-pointer items-center gap-1.5 rounded border border-border bg-input px-1.5">
                <input
                  aria-label="Custom accent color"
                  className="h-4 w-5 cursor-pointer rounded border border-border bg-transparent p-0"
                  onChange={(event) => onAccentChange(event.currentTarget.value)}
                  type="color"
                  value={appearance.accent}
                />
                <span className="font-mono text-[10px] uppercase text-muted">{appearance.accent}</span>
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
          <PreferenceCheck checked={showPanels} label="Show panels" onChange={onTogglePanels} />
          <button
            className={`focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40`}
            disabled={!canResetWorkspace}
            onClick={onResetWorkspace}
            type="button"
          >
            Reset Workspace
          </button>
        </section>
        <section aria-labelledby="preferences-colors-heading" className="space-y-2 border-t border-border pt-3">
          <div className="text-[10px] uppercase tracking-normal text-muted" id="preferences-colors-heading">Colors</div>
          <ColorPreference label="Foreground" onChange={onForegroundChange} value={foregroundColor} />
          <ColorPreference label="Background" onChange={onBackgroundChange} value={backgroundColor} />
        </section>
        <div className={DIALOG_SPLIT_FOOTER_CLASS}>
          <button
            className={`focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary`}
            onClick={onResetColors}
            type="button"
          >
            Reset Colors
          </button>
          <button
            className={`focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary`}
            onClick={() => onOpenChange(false)}
            type="button"
          >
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
  return (
    <label className="flex min-h-8 cursor-pointer items-center gap-2 rounded border border-border bg-input px-2 py-1.5 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary focus-within:border-accent">
      <input checked={checked} className="h-3.5 w-3.5 accent-[var(--accent)]" onChange={onChange} type="checkbox" />
      <span className="min-w-0">
        <span className="block leading-4">{label}</span>
        {description ? <span className="block text-[10px] leading-3 text-muted">{description}</span> : null}
      </span>
    </label>
  );
}

function ColorPreference({ label, onChange, value }: { label: string; onChange: (value: string) => void; value: string }) {
  return (
    <label className="grid grid-cols-[88px_1fr] items-center gap-2 text-[12px] text-secondary">
      <span>{label}</span>
      <span className="flex h-8 items-center gap-2 rounded border border-border bg-input px-2">
        <input className="h-4 w-7 cursor-pointer rounded border border-border bg-transparent p-0" onChange={(event) => onChange(event.currentTarget.value)} type="color" value={value} />
        <span className="font-mono text-[11px] uppercase">{value}</span>
      </span>
    </label>
  );
}
