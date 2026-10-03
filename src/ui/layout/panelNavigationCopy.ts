import { PANEL_DOCK_PANEL_LABELS, isEssentialPanelDockPanelId, type PanelDockPanelId } from '@/lib/shell/panelDock';
import type { ExperienceMode } from '@/lib/shell/experienceMode';

export const PANEL_NAVIGATION_COPY = {
  submenu: 'Go to Panel',
  unavailable: 'Return to the editor panels before going to a panel.',
  interrupted: 'Panel navigation could not finish. Try Go to Panel again.',
} as const;

export function panelNavigationLabel(panel: PanelDockPanelId, mode: ExperienceMode): string {
  return 'Go to ' + PANEL_DOCK_PANEL_LABELS[panel] + ' Panel'
    + (mode === 'essentials' && !isEssentialPanelDockPanelId(panel) ? ' in Pro Workspace' : '');
}
