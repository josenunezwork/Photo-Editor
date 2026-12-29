/** Which wishes go to a job in steps, and the job of each open photo. Loaded only when the switch is on (`chainSwitch.ts`). */
import { create } from 'zustand';

import { asksForNoChange } from '@/lib/automation/generalImage/noChangeRequest';
import { usePaidImageGenerationPreference } from '@/lib/shell/paidImageGenerationPreference';
import type { Document } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';

import { createChainJob, type ChainJob, type ChainTools } from './chainJob';
import { findJob, type ChainRecord } from './chainMemory';

interface ChainDesk { readonly canAsk: boolean; readonly canPaint: boolean; readonly jobs: Readonly<Record<string, ChainJob>> }
export const useChainDesk = create<ChainDesk>(() => ({ canAsk: false, canPaint: false, jobs: {} }));
const { getState: desk, setState: set } = useChainDesk;

const tools = (): Promise<ChainTools> => import('./chainAppPorts');
/** Asks the shell and the engine what they can do. A question to this Mac; nothing leaves it. */
export async function lookWhatIsHere(): Promise<void> {
  const can = await import('./chainAppPorts').then(({ chainAble }) => chainAble()).catch(() => null);
  set({ canAsk: can?.ask === true, canPaint: can?.paint === true });
}

function seat(document: Document, words: string, stored?: ChainRecord): void {
  const canPaint = desk().canPaint && usePaidImageGenerationPreference.getState().choice !== false;
  const job: ChainJob = createChainJob({ document, words, canPaint, stored }, tools, () => {
    const { [document.id]: mine, ...jobs } = desk().jobs;
    if (mine === job) set({ jobs });
  });
  set({ jobs: { ...desk().jobs, [document.id]: job } });
}

/** A sentence that wants the photo changed. Decided at once, so that exactly one way takes it. */
export const takesWish = (words: string): boolean => desk().canAsk && words.trim() !== '' && !asksForNoChange(words);

/** The card for this wish; it sends nothing. The same words again, while their card is there, are the same wish. */
export function openJob(document: Document, words: string): void {
  const last = desk().jobs[document.id], isSame = last?.words === words && last.useView.getState().show !== 'kept' && last.useView.getState().show !== 'ended';
  if (isSame) return;
  last?.drop();
  seat(document, words);
}

/** A photo came to the front: a job that a reload cut off is offered again, and those of photos that were closed are let go. */
export async function offerToGoOn(document: Document): Promise<void> {
  const { tabs } = useDocumentTabsStore.getState(), open = new Set([document.id, ...tabs.flatMap(({ id, session }) => [id, session?.document?.id])]);
  if (tabs.length) for (const [id, job] of Object.entries(desk().jobs)) if (!open.has(id)) job.leave();
  if (desk().jobs[document.id]) return;
  const stored = await findJob(document);
  if (stored && desk().canAsk && !Object.values(desk().jobs).some((job) => job.isFor(stored.id)) && !desk().jobs[document.id]) seat(document, stored.words, stored);
}
