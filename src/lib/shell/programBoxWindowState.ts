import { create } from 'zustand';

import { getPlatformHost } from '@/lib/platform/host/platformHost';

/** Layer ▸ Ask About Files…, and Ask's door to it: `on` only in the Mac app when it was started with `--program-box`; without it there is neither. */
export const useProgramBoxWindow = create<{ readonly on: boolean; readonly asked: boolean; readonly open: boolean; /** The older window: saved buttons, a program written by hand, and the choice between several models. */ readonly older: boolean; /** What the person asked for in Ask. */ readonly wish: string; /** The last such wish whose result was kept, and in which photo. */ readonly kept: { readonly wish: string; readonly documentId: string } | null }>(() => ({ on: false, asked: false, open: false, older: false, wish: '', kept: null }));
/** Asks the Mac app once whether it was started with the switch. */
export function askProgramBoxSwitch(): void {
  void getPlatformHost().programBox?.status({}).then((reply) => { if (reply.ok && reply.value.on) useProgramBoxWindow.setState({ on: true }); });
}
export const openProgramBoxWindow = (): void => useProgramBoxWindow.setState({ asked: true, open: true, older: false, wish: '' });
/** Opens the same window with the person's words in it. It sends nothing. */
export const openProgramForWish = (wish: string): void => useProgramBoxWindow.setState({ asked: true, open: true, older: false, wish });
