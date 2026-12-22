import type { MutableRefObject, RefObject } from 'react';

/**
 * Lets the project page's ⋯ menu open a header popover (Watch Folder…, Schedule…). With one, the popover's own
 * header button shows only while its work is on, the popover anchors under ⋯ when that button is absent, and closing
 * a popover the menu opened (or one whose button went away meanwhile) hands focus back to ⋯.
 */
export interface ProjectMenuOpener {
  /** Filled by the popover with its one opener; the menu item calls it. */
  readonly openRef: MutableRefObject<(() => void) | null>;
  readonly menuTriggerRef: RefObject<HTMLButtonElement>;
}

/** Menu picks made before their lazily loaded popover mounted. */
const waiting = new WeakSet<ProjectMenuOpener['openRef']>();

/** Opens the popover, or remembers the pick so the popover opens as soon as it has loaded. */
export function openFromProjectMenu(openRef: ProjectMenuOpener['openRef']): void {
  if (openRef.current) openRef.current();
  else waiting.add(openRef);
}

/** True once when a menu pick was waiting for this popover, which has now loaded. */
export const takeWaitingMenuPick = (openRef: ProjectMenuOpener['openRef']): boolean => waiting.delete(openRef);
