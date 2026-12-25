import { APP_NAME } from '@/lib/brand';

/** The hub's own name in the browser tab when it shows the project grid rather than one project. */
export const WINDOW_TITLE_HUB = 'Projects';
/** The hub's other sections, by their rail names. */
export const WINDOW_TITLE_HUB_SECTION = { projects: WINDOW_TITLE_HUB, recents: 'Recents', start: 'Start' } as const;

export interface WindowTitleInput {
  /** The project hub covers the editor; the photo behind it is not what the person is looking at. */
  readonly hubOpen: boolean;
  /** The project the hub shows, or null for the grid. */
  readonly hubProjectName: string | null;
  /**
   * The hub section on screen. A project names the tab only on Projects: the hub remembers the last project while
   * the person is on Start or Recents, and the tab used to keep that project's name (and said "Projects" on Start).
   */
  readonly hubSection?: keyof typeof WINDOW_TITLE_HUB_SECTION;
  /** The active photo's tab label, or null when no photo is open. */
  readonly photoTitle: string | null;
  readonly dirty: boolean;
}

/**
 * The browser tab's title names what is on screen: the project (or the hub) while the hub is open, otherwise the
 * active photo with a leading dot for unsaved changes: a narrow browser tab cuts the end of a title, never its start. The hub reads first so a photo left open behind it never names the tab.
 */
export function windowTitle({ hubOpen, hubProjectName, hubSection = 'projects', photoTitle, dirty }: WindowTitleInput): string {
  if (hubOpen) return `${(hubSection === 'projects' && hubProjectName) || WINDOW_TITLE_HUB_SECTION[hubSection]} — ${APP_NAME}`;
  return photoTitle !== null ? `${dirty ? '• ' : ''}${photoTitle} — ${APP_NAME}` : APP_NAME;
}
