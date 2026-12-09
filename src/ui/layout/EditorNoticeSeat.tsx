import { createContext, useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export const EditorNoticeSeatContext = createContext<HTMLElement | null | undefined>(undefined);
export const EditorNoticeContentContext = createContext<ReactNode>(null);

export function useEditorNoticeSeat() {
  return useContext(EditorNoticeSeatContext);
}

export function EditorNotice({ children }: { children: ReactNode }) {
  const seat = useEditorNoticeSeat();
  return seat === undefined ? children : seat && createPortal(children, seat);
}

export const EDITOR_NOTICE_CLASS = 'editor-notice pointer-events-none flex min-w-0 max-w-full items-center gap-2 rounded border px-2 text-[12px] text-primary';
/** Two lines in the hub's fixed notice row; the floating editor seat raises the cap (index.css) so a whole message shows. */
export const EDITOR_NOTICE_MESSAGE_CLASS = 'pointer-events-auto max-h-[var(--editor-notice-message-max,2rem)] min-w-0 overflow-y-auto leading-4 [overflow-wrap:anywhere]';
