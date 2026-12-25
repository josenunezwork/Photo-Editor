import { hasOpenModalLayer } from '@/lib/shell/focusLayer';

/** The editor's own menus are out of reach: a dialog is open, or the page is held while work runs. */
export function menusAreCovered(): boolean {
  return hasOpenModalLayer() || document.querySelector('[data-editor-menu-bar]')?.closest('[inert]') != null;
}
