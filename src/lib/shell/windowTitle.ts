const APP_NAME = 'GIMPshop Web';

/** The hub's own name in the browser tab when it shows the project grid rather than one project. */
export const WINDOW_TITLE_HUB = 'Projects';

export interface WindowTitleInput {
  /** The project hub covers the editor; the photo behind it is not what the person is looking at. */
  readonly hubOpen: boolean;
  /** The project the hub shows, or null for the grid. */
  readonly hubProjectName: string | null;
  /** The active photo's tab label, or null when no photo is open. */
  readonly photoTitle: string | null;
  readonly dirty: boolean;
}

/**
 * The browser tab's title names what is on screen: the project (or the hub) while the hub is open, otherwise the
 * active photo with `*` for unsaved changes. The hub reads first so a photo left open behind it never names the tab.
 */
export function windowTitle({ hubOpen, hubProjectName, photoTitle, dirty }: WindowTitleInput): string {
  if (hubOpen) return `${hubProjectName || WINDOW_TITLE_HUB} — ${APP_NAME}`;
  return photoTitle !== null ? `${photoTitle}${dirty ? '*' : ''} — ${APP_NAME}` : APP_NAME;
}
