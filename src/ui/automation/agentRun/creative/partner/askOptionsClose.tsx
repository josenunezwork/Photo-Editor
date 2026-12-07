import { createContext, useContext, type ReactNode } from 'react';
import { ASK_MENU_ROW_CLASS } from './askCopy';

/**
 * More Options' own close, for an option that starts something outside the disclosure — in the conversation or the
 * decision area. `AskExperience` provides it around the disclosure's content, so a launcher the host composes into
 * `slots.optionActions` closes the disclosure the same way Ask's own options do. Call it only once the thing has
 * started: a refusal reported inside the disclosure must stay in view. Settings inside it (the view switcher,
 * involvement) never call it, because a person adjusts those in a row. Outside Ask it does nothing.
 */
export const AskOptionsCloseContext = createContext<() => void>(() => undefined);

export function useCloseAskOptions(): () => void {
  return useContext(AskOptionsCloseContext);
}

/** An option that always starts what it names: it closes More Options, then acts. */
export function AskOptionAction({ onAction, children, tone = 'default' }: Readonly<{ onAction: () => void; children: ReactNode;
  /** `stop` sets Stop apart from the launchers around it: it ends work rather than opening something. */ tone?: 'default' | 'stop' }>) {
  const closeOptions = useCloseAskOptions();
  return <button type="button" data-ask-option-tone={tone === 'stop' ? 'stop' : undefined}
    className={tone === 'stop' ? `${ASK_MENU_ROW_CLASS} !text-danger` : ASK_MENU_ROW_CLASS} onClick={() => { closeOptions(); onAction(); }}>{children}</button>;
}
