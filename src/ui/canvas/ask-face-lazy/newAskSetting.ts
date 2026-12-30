/** The new Ask on or off, by a person's click on its setting or its first card. Nothing unkept is lost either way. */
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';
import { forgetUnsentWords } from '@/lib/shell/unsentAskWords';

/** What the new Ask still holds that the person has not kept: work in the bar, that many files, or a set on its project. */
export type NotKept = { readonly is: 'bar' | 'set' } | { readonly is: 'files'; readonly count: number };

export async function whatIsNotKept(): Promise<NotKept | null> {
  const { isAlive, older, open, set } = useProgramBoxWindow.getState();
  if (open && (isAlive || older)) return { is: 'bar' };
  const count = (await import('@/ui/canvas/program-box-lazy/finishedFiles')).filesLeftBehind().length;
  return count > 0 ? { is: 'files', count } : set?.isSent() ? { is: 'set' } : null;
}

/** False when it could not be stored: then nothing has changed. What is in the bar or on a project when it goes off stays there until it is kept or closed. */
export async function chooseNewAsk(on: boolean): Promise<boolean> {
  const reply = await getPlatformHost().programBox?.choose({ on });
  if (!reply?.ok) return false;
  if (!on) forgetUnsentWords();
  const { set } = useProgramBoxWindow.getState();
  if (!on && set && !set.isSent()) set.close();
  useProgramBoxWindow.setState(({ isAlive, older, open }) => ({ on: reply.value.on, isNew: !reply.value.isKnown, open: open && (reply.value.on || isAlive || older) }));
  return true;
}

/** The person has read the card. If that cannot be stored, it comes again with the next start. */
export function knowNewAsk(): void {
  useProgramBoxWindow.setState({ isNew: false });
  void getPlatformHost().programBox?.known({});
}
