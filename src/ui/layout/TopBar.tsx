import { memo, useEffect, useRef, useState, type ComponentProps, type ReactNode, type RefObject } from 'react';

import { Search } from 'lucide-react';

import { APP_NAME } from '@/lib/brand';
import { commandPaletteLauncherMeta } from '@/lib/command/commandPaletteCore';
import { EXPERIENCE_MODE_OPTIONS, type ExperienceMode } from '@/lib/shell/experienceMode';
import { SHORTCUTS, shortcutGlyphLabel } from '@/lib/shell/shortcutLabels';
import { BrandMark } from '@/ui/primitives/BrandMark';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import { Tooltip } from '@/ui/primitives/Tooltip';

/** The app's mark and name; in the editor it goes to the Project Hub. */
function TopBarBrand({ name, hubOpen, onOpenHub }: { name: string; hubOpen: boolean; onOpenHub: () => void }) {
  return (
    <button
      aria-current={hubOpen ? 'page' : undefined}
      aria-disabled={hubOpen}
      aria-label={hubOpen ? `${APP_NAME}, Project Hub` : `${APP_NAME}, open the Project Hub`}
      className="focus-ring mo-press ml-1.5 flex h-7 w-8 shrink-0 items-center justify-center gap-2 rounded text-secondary hover:bg-hover hover:text-primary aria-disabled:pointer-events-none aria-disabled:cursor-default xl:mr-2 xl:w-auto xl:px-1.5"
      onClick={() => { if (!hubOpen) onOpenHub(); }}
      type="button"
    >
      <BrandMark className="shrink-0 text-primary" size={18} />
      <span className="hidden truncate text-[13px] font-medium xl:inline">{name}</span>
    </button>
  );
}

function wakeTooltip(event: { currentTarget: HTMLElement }): void {
  delete event.currentTarget.dataset.tooltipQuiet;
}

const WORKSPACE_TOOLTIPS: Record<ExperienceMode, string> = {
  essentials: 'Layers, Adjust, History and Color',
  pro: 'Every tool, plus Scopes, Navigator, Channels, Project and Automation',
};
const WORKSPACE_ITEMS = EXPERIENCE_MODE_OPTIONS.map(({ label, value }) => ({ label, value, tooltip: WORKSPACE_TOOLTIPS[value] }));

/**
 * Changing the mode re-renders the whole editor, which held the mark still for about 100 ms after the press.
 * The mark moves first; the change follows once that frame is on screen.
 */
function WorkspaceSwitch({ mode, onChange }: { mode: ExperienceMode; onChange: (mode: ExperienceMode) => void }) {
  const [pressed, setPressed] = useState<ExperienceMode | null>(null);
  const change = useRef(onChange);
  change.current = onChange;
  useEffect(() => {
    if (pressed === null) return undefined;
    let timer = 0;
    const frame = requestAnimationFrame(() => {
      timer = window.setTimeout(() => {
        if (pressed !== mode) change.current(pressed);
        setPressed(null);
      }, 0);
    });
    return () => { cancelAnimationFrame(frame); window.clearTimeout(timer); };
  }, [mode, pressed]);
  return (
    <div className="mr-2 shrink-0" data-experience-mode={mode}>
      <ToggleGroup items={WORKSPACE_ITEMS} label="Workspace" onValueChange={(value) => setPressed(value as ExperienceMode)} value={pressed ?? mode} />
    </div>
  );
}

/**
 * The row's right-hand controls, on plain props and stable handlers so a
 * document or colour change re-renders none of their tooltips.
 */
const TopBarLaunchers = memo(function TopBarLaunchers({
  commandCount, experienceMode, hubOpen, launch, paletteLauncherRef, paletteOpen = false,
}: {
  commandCount: number;
  experienceMode: ExperienceMode;
  hubOpen: boolean;
  launch: { changeExperienceMode: (mode: ExperienceMode) => void; openCommandPalette: () => void };
  paletteLauncherRef: RefObject<HTMLButtonElement>;
  /** While the palette is open its tooltip stays shut: an open tooltip layer would take the palette's first Escape. */
  paletteOpen?: boolean;
}) {
  const palette = commandPaletteLauncherMeta(commandCount, SHORTCUTS.commandPalette, experienceMode);
  const labelRef = useRef<HTMLSpanElement | null>(null);
  const [tooltipOpen, setTooltipOpen] = useState(false);
  useEffect(() => { if (paletteOpen) setTooltipOpen(false); }, [paletteOpen]);
  // The wide field already prints its name and key; only the icon alone needs the tooltip.
  const mayExplain = () => !labelRef.current?.offsetWidth && paletteLauncherRef.current?.dataset.tooltipQuiet !== 'true';
  return (
    <>
      {hubOpen ? null : <WorkspaceSwitch mode={experienceMode} onChange={launch.changeExperienceMode} />}
      <Tooltip content={palette.tooltip} onOpenChange={(next) => setTooltipOpen(next && mayExplain())} open={tooltipOpen && !paletteOpen} side="bottom">
        <button
          aria-label={palette.ariaLabel}
          className="focus-ring mo-press mr-2 flex h-7 w-7 shrink-0 items-center justify-center gap-2 rounded bg-control-fill text-[12px] text-secondary hover:bg-control-fill-hover hover:text-primary lg:w-[min(13.75rem,20vw)] lg:justify-start lg:px-2"
          onBlur={wakeTooltip}
          onClick={launch.openCommandPalette}
          onPointerMove={wakeTooltip}
          ref={paletteLauncherRef}
          type="button"
        >
          <Search aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden min-w-0 flex-1 truncate text-left lg:block" ref={labelRef}>Search commands</span>
          <kbd className="numeric hidden shrink-0 text-[11px] leading-none text-muted lg:inline">{shortcutGlyphLabel(palette.shortcut)}</kbd>
        </button>
      </Tooltip>
    </>
  );
});

/**
 * The top row: the brand, then the menus handed in as `children`, then the Ask and account controls and the launchers.
 * The Mac app finds this row by `data-editor-menu-bar` and drags the window by it, so every control here is a real button, link or field.
 */
export function TopBar({ accountAndAsk, brand, children, launchers }: {
  accountAndAsk: ReactNode;
  brand: ComponentProps<typeof TopBarBrand>;
  children: ReactNode;
  launchers: ComponentProps<typeof TopBarLaunchers>;
}) {
  return (
    <header className="flex graphite-top h-topbar w-full min-w-0 items-center overflow-hidden border-b border-strong bg-app" data-editor-menu-bar="true">
      <TopBarBrand {...brand} />
      {children}
      <div className="ml-auto flex h-full shrink-0 items-center">
        {accountAndAsk}
        <TopBarLaunchers {...launchers} />
      </div>
    </header>
  );
}
