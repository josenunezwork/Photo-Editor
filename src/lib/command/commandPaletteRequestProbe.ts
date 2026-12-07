import type { interpretCreativeAssignmentLocallyV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import type { describeCreativeAssignmentDraftReplyV1 } from '@/lib/automation/agent/creativePartner/replyLine';

/**
 * MAGIC2 P1: does the on-device planner serve these words, and what would Ask say about the draft?
 *
 * Search Commands asks the planner itself rather than keeping a keyword list of its own, so the palette
 * can never promise a draft Ask would refuse. The planner is pure and synchronous; it lives in the lazy
 * Agent chunk (`agent-lazy/`), so this module holds only types and an `import()` — the palette's own
 * precached chunk never carries it, and the entry never reaches it. Nothing here sends anything anywhere:
 * the answer is computed on this device from the words alone, against an empty draft.
 */
export type CommandPaletteRequestVerdict =
  | Readonly<{ served: true; text: string; reply: string }>
  | Readonly<{ served: false; text: string }>;

export interface CommandPaletteRequestPlanner {
  readonly interpret: typeof interpretCreativeAssignmentLocallyV1;
  readonly describe: typeof describeCreativeAssignmentDraftReplyV1;
}

export type CommandPaletteRequestProbe = (text: string) => CommandPaletteRequestVerdict;

// A request with nothing drafted yet: the question is only whether the words name a change the device makes.
const DIGEST = 'a'.repeat(64);
const EMPTY_GRAPH = Object.freeze({ version: 'creative-assignment-graph-v1', sourceDigest: DIGEST, operations: [], regions: [], protection: null } as const);
const PROBE_SOURCE = Object.freeze({
  documentId: 'command-palette-probe', revision: 0, replacementEpoch: 0, historyEpoch: 0, resourceGeneration: 1, rendererGeneration: 1,
  width: 1, height: 1, sourceDigest: DIGEST, sourceDigestAlgorithm: 'sha256-native-source-v1', sourceTier: 'S0',
} as const);
const PROBE_IDS = Object.freeze({ sessionId: 'command-palette-probe', assignmentId: 'command-palette-probe', attemptId: 'command-palette-probe' });

export function createCommandPaletteRequestProbe(planner: CommandPaletteRequestPlanner): CommandPaletteRequestProbe {
  return (raw) => {
    const text = raw.trim();
    const refused = { served: false, text } as const;
    if (text.length === 0) return refused;
    // The probe runs while the palette renders, so a planner fault must read as unserved, never throw.
    try {
      const result = planner.interpret({
        attempt: { ...PROBE_IDS, intentRevision: 1, workEpoch: 1, source: PROBE_SOURCE, parentBranchId: null, origin: 'local' },
        brief: { version: 'creative-assignment-v1', assignmentId: PROBE_IDS.assignmentId, originalText: text, intentRevision: 1,
          involvement: 'collaborate', context: null, clauses: [] },
        graph: EMPTY_GRAPH, currentDraft: null, scope: { kind: 'whole-photo' }, text,
      });
      // Served means every part of the words is something this device drafts: one unserved clause ("warmer and
      // remove the background") and the choice belongs to Ask, where the person sees what it can and cannot do.
      if (result.code !== 'interpreted' || result.graph.operations.length === 0 || result.brief.clauses.length === 0
        || result.brief.clauses.some((clause) => clause.support !== 'executable')) return refused;
      const reply = planner.describe({ text, before: EMPTY_GRAPH, after: result.graph });
      return reply && reply.kind === 'draft' && reply.text.length > 0 ? { served: true, text, reply: reply.text } : refused;
    } catch {
      return refused;
    }
  };
}

/** The planner, fetched with the Agent chunk on first use. A failed load is an honest absence: today's offer stays. */
export async function loadCommandPaletteRequestProbe(): Promise<CommandPaletteRequestProbe | null> {
  try {
    const [compiler, replyLine] = await Promise.all([
      import('@/lib/automation/agent/creativePartner/intentCompiler'),
      import('@/lib/automation/agent/creativePartner/replyLine'),
    ]);
    return createCommandPaletteRequestProbe({
      interpret: compiler.interpretCreativeAssignmentLocallyV1,
      describe: replyLine.describeCreativeAssignmentDraftReplyV1,
    });
  } catch {
    return null;
  }
}
