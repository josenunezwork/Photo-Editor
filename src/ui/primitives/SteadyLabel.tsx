import type { ReactNode } from 'react';

import { RESERVE_LABEL } from './buttonStyles';

/**
 * The label of a button whose words change while it works ("Save" to "Saving…"). The other words are laid out unseen and
 * unspoken beneath the ones that show, so the button is as wide as the longer of the two and its row never shifts.
 */
export function SteadyLabel({ busy, rest, working }: Readonly<{ busy: boolean | undefined; rest: string; working: string }>): ReactNode {
  return <span className={RESERVE_LABEL} data-reserve={busy ? rest : working}>{busy ? working : rest}</span>;
}
