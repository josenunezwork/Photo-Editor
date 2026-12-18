import { createContext } from 'react';

/**
 * True inside a popover that draws the engine door (Ask's door from More Options, the header badge): there a Terminal
 * command shows only when the person asks for it, or when copying it fails. A door drawn in a panel shows it as before.
 */
export const EngineDoorCommandOnAsk = createContext(false);
