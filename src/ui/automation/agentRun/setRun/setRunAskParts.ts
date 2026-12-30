/** What Ask's hook holds anyway: named here, whole files of Ask would be opened up for it. */
interface AsksOwn {
  /** Where the engine is now; it may have been started anew since the last question. */
  readonly engineAddress: () => string | null;
  readonly looks: Readonly<Record<'primary' | 'control' | 'quiet', string>>;
}
const load = async (own: AsksOwn) => {
  const [keptBatches, keepStep, keepUndo, gridResults] = await Promise.all([import('@/ui/automation/agentRun/creative/partner/askSetKeepAllBatch'), import('@/ui/automation/agentRun/creative/partner/askSetKeepStep'), import('@/ui/automation/agentRun/creative/partner/useAskSetKeepUndo'), import('@/ui/automation/agentRun/creative/partner/askSetGridResults')]);
  return { ...own, keptBatches, keepStep, keepUndo, gridResults };
};
/** What a set takes from Ask's own code, which is loaded by then. Named in an `import … from`, all of Ask would count as a part of the set. */
export type AskParts = Awaited<ReturnType<typeof load>>;

let parts: AskParts | null = null;
export async function takeAskParts(own: AsksOwn): Promise<void> { parts ??= await load(own); }
export function askParts(): AskParts { if (!parts) throw new Error('Ask has not handed over its parts.'); return parts; }
