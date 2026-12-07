/**
 * Button looks for the Project Detail header and its grid toolbar. They are the shared recipe in
 * `projectButtonStyles`, under the names the header and toolbar already use.
 */
import { ICON_GHOST, PRIMARY, SECONDARY, TOOLBAR_GHOST } from './projectButtonStyles';

/** The screen's one forward action. */
export const PROJECT_HEADER_PRIMARY = PRIMARY;
/** Named header actions beside the primary. */
export const PROJECT_HEADER_SECONDARY = SECONDARY;
/** Icon-only header controls (Back, Options): no fill until hover or open. */
export const PROJECT_HEADER_GHOST_ICON = ICON_GHOST;
/** Grid toolbar controls. */
export const PROJECT_TOOLBAR_GHOST = TOOLBAR_GHOST;
