import { create } from 'zustand';

import { getPlatformHost } from '@/lib/platform/host/platformHost';

/** Layer ▸ Run a Program…: `on` only in the Mac app when it was started with `--program-box`; without it there is no row. */
export const useProgramBoxWindow = create<{ readonly on: boolean; readonly asked: boolean; readonly open: boolean }>(() => ({ on: false, asked: false, open: false }));
/** Asks the Mac app once whether it was started with the switch. */
export function askProgramBoxSwitch(): void {
  void getPlatformHost().programBox?.status({}).then((reply) => { if (reply.ok && reply.value.on) useProgramBoxWindow.setState({ on: true }); });
}
export const openProgramBoxWindow = (): void => useProgramBoxWindow.setState({ asked: true, open: true });
