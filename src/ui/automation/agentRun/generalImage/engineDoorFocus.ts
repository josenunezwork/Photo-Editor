import { focusUnlessTyping } from '@/lib/shell/automaticFocus';

/**
 * Where focus goes when an engine door closes. Both doors hang off a virtual anchor with no Radix trigger, so Radix's
 * own close focus lands on the page body and the next Tab starts from the top of the window. Focus returns to the
 * opening control while it is still on the page, else to Ask's request box. A close that already moved focus (a click
 * on another control outside the door) keeps it there.
 */
export function returnEngineDoorFocus(event: Event, anchor: HTMLElement | null): void {
  event.preventDefault();
  const active = document.activeElement;
  if (active instanceof HTMLElement && active !== document.body && active.isConnected) return;
  if (anchor?.isConnected) { anchor.focus({ preventScroll: true }); return; }
  focusUnlessTyping(document.querySelector<HTMLTextAreaElement>('textarea[data-ask-composer="true"]'));
}
