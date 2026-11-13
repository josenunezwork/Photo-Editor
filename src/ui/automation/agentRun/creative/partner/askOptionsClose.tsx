import { createContext, useContext, type ReactNode } from 'react';
import { ASK_CONTROL_CLASS } from './askCopy';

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
export function AskOptionAction({ onAction, children }: Readonly<{ onAction: () => void; children: ReactNode }>) {
  const closeOptions = useCloseAskOptions();
  return <button type="button" className={ASK_CONTROL_CLASS} onClick={() => { closeOptions(); onAction(); }}>{children}</button>;
}
