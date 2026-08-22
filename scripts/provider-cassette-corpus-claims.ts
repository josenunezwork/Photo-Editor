/**
 * Owns every sentence that claims the provider cassette corpus is empty, plus
 * the CI notice that explains why the empty-corpus gate is vacuous. The pure
 * core below keeps those claims coupled to reality; the thin Node shell at the
 * end is the only code here that reads process.env or touches the filesystem,
 * mirroring the providerCassette.ts / provider-cassette-io.ts seam.
 */

export const EMPTY_CORPUS_CLAIMS_V1 = Object.freeze({
  automationDoc: '**The corpus ships empty and is never fabricated.**',
  ciLadderStep: '- name: Evidence ladder with cassette replay tier (0 recorded, tier empty)',
  ciReplayStep: '- name: Replay provider cassettes (0 recorded, wire-shape UNGATED)',
  corpusReadme: '**This corpus is currently empty, and that is the expected shipped state.**',
});
export type EmptyCorpusClaimId = keyof typeof EMPTY_CORPUS_CLAIMS_V1;

export interface CorpusClaimSourcesV1 {
  readonly automationDoc: string;
  readonly cassetteCount: number;
  readonly ciWorkflow: string;
  readonly corpusReadme: string;
}

function literalOccurrencesV1(source: string, literal: string): number {
  let count = 0;
  let offset = 0;
  while (offset <= source.length - literal.length) {
    const next = source.indexOf(literal, offset);
    if (next === -1) break;
    count += 1;
    offset = next + literal.length;
  }
  return count;
}

/** Counts only top-level rendered prose, never comment, code, or container shadows. */
function topLevelMarkdownClaimOccurrencesV1(source: string, literal: string): number {
  const withoutComments = source.replace(/<!--[\s\S]*?(?:-->|$)/gu, '');
  let count = 0;
  let containerMayContinue = false;
  let fence: { readonly character: '`' | '~'; readonly width: number } | null = null;
  let rawCodeTag: 'pre' | 'script' | 'style' | 'textarea' | null = null;
  for (const line of withoutComments.split(/\r?\n/gu)) {
    if (rawCodeTag !== null) {
      if (new RegExp(`</${rawCodeTag}\\s*>`, 'iu').test(line)) rawCodeTag = null;
      continue;
    }
    const rawCodeStart = line.match(/^ {0,3}<(pre|script|style|textarea)(?:\s|>|$)/iu)?.[1]
      ?.toLowerCase();
    if (
      rawCodeStart === 'pre'
      || rawCodeStart === 'script'
      || rawCodeStart === 'style'
      || rawCodeStart === 'textarea'
    ) {
      if (!new RegExp(`</${rawCodeStart}\\s*>`, 'iu').test(line)) rawCodeTag = rawCodeStart;
      continue;
    }
    const match = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/u);
    const marker = match?.[1];
    if (fence !== null) {
      const character = marker?.startsWith('`') === true ? '`'
        : marker?.startsWith('~') === true ? '~'
          : null;
      const closesFence = (
        character === fence.character
        && marker !== undefined
        && marker.length >= fence.width
        && match?.[2]?.trim() === ''
      );
      if (closesFence) {
        fence = null;
        containerMayContinue = false;
      }
      continue;
    }
    if (marker !== undefined) {
      fence = {
        character: marker.startsWith('`') ? '`' : '~',
        width: marker.length,
      };
      continue;
    }
    if (line.trim() === '') {
      containerMayContinue = false;
      continue;
    }
    const hasContainerPrefix = /^ {0,3}(?:>|[-+*]\s|\d+[.)]\s)/u.test(line);
    if (!containerMayContinue && line.startsWith(literal)) {
      count += literalOccurrencesV1(line, literal);
    }
    if (hasContainerPrefix) containerMayContinue = true;
  }
  return count;
}

interface ActiveYamlLineV1 {
  readonly indent: number;
  readonly text: string;
}

function isYamlBlockScalarHeaderV1(text: string): boolean {
  return /(?:^|:\s+|-\s+)[>|](?:[1-9][+-]?|[+-][1-9]?)?(?:\s+#.*)?$/u.test(text);
}

/** Drops comments, invalid tab indentation, and block-scalar content. */
function activeYamlLinesV1(source: string): readonly ActiveYamlLineV1[] {
  const active: ActiveYamlLineV1[] = [];
  let blockScalarIndent: number | null = null;
  for (const rawLine of source.split(/\r?\n/gu)) {
    const text = rawLine.trim();
    if (text === '') continue;
    const indentation = rawLine.match(/^ */u)?.[0] ?? '';
    if (rawLine[indentation.length] === '\t') continue;
    const indent = indentation.length;
    if (blockScalarIndent !== null) {
      if (indent > blockScalarIndent) continue;
      blockScalarIndent = null;
    }
    if (text.startsWith('#')) continue;
    active.push({ indent, text });
    if (isYamlBlockScalarHeaderV1(text)) blockScalarIndent = indent;
  }
  return active;
}

function nearestShallowerYamlLineV1(
  lines: readonly ActiveYamlLineV1[],
  before: number,
  indent: number,
): number | null {
  for (let index = before - 1; index >= 0; index -= 1) {
    if (lines[index]!.indent < indent) return index;
  }
  return null;
}

function isWorkflowStepNameV1(lines: readonly ActiveYamlLineV1[], index: number): boolean {
  const candidate = lines[index]!;
  const stepsIndex = nearestShallowerYamlLineV1(lines, index, candidate.indent);
  if (stepsIndex === null || lines[stepsIndex]!.text !== 'steps:') return false;
  const jobIndex = nearestShallowerYamlLineV1(lines, stepsIndex, lines[stepsIndex]!.indent);
  if (jobIndex === null || !/^[A-Za-z0-9_-]+:$/u.test(lines[jobIndex]!.text)) return false;
  const jobsIndex = nearestShallowerYamlLineV1(lines, jobIndex, lines[jobIndex]!.indent);
  return jobsIndex !== null
    && lines[jobsIndex]!.indent === 0
    && lines[jobsIndex]!.text === 'jobs:';
}

/** Counts exact, structurally active jobs.*.steps[*].name scalars only. */
function activeYamlScalarOccurrencesV1(source: string, literal: string): number {
  const lines = activeYamlLinesV1(source);
  return lines.filter((line, index) => (
    line.text === literal && isWorkflowStepNameV1(lines, index)
  )).length;
}

/**
 * Pure and bidirectional: empty corpora require exactly one rendered/active
 * occurrence of each admission; seeded corpora require zero. Duplicate or
 * non-rendered shadow copies therefore cannot mask a missing real claim.
 */
export function corpusClaimDisagreementsV1(
  sources: CorpusClaimSourcesV1,
): readonly EmptyCorpusClaimId[] {
  const empty = sources.cassetteCount === 0;
  const occurrences: Readonly<Record<EmptyCorpusClaimId, number>> = {
    automationDoc: topLevelMarkdownClaimOccurrencesV1(
      sources.automationDoc,
      EMPTY_CORPUS_CLAIMS_V1.automationDoc,
    ),
    ciLadderStep: activeYamlScalarOccurrencesV1(
      sources.ciWorkflow,
      EMPTY_CORPUS_CLAIMS_V1.ciLadderStep,
    ),
    ciReplayStep: activeYamlScalarOccurrencesV1(
      sources.ciWorkflow,
      EMPTY_CORPUS_CLAIMS_V1.ciReplayStep,
    ),
    corpusReadme: topLevelMarkdownClaimOccurrencesV1(
      sources.corpusReadme,
      EMPTY_CORPUS_CLAIMS_V1.corpusReadme,
    ),
  };
  const disagreements: EmptyCorpusClaimId[] = [];
  for (const claimId of Object.keys(EMPTY_CORPUS_CLAIMS_V1) as EmptyCorpusClaimId[]) {
    if (occurrences[claimId] !== (empty ? 1 : 0)) disagreements.push(claimId);
  }
  return Object.freeze(disagreements);
}

export interface CiStatusNoticeV1 {
  readonly detail: readonly string[];
  readonly headline: string;
  readonly title: string;
}

export const CASSETTE_CORPUS_UNGATED_NOTICE_V1: CiStatusNoticeV1 = Object.freeze({
  detail: Object.freeze([
    'The corpus is empty (`cassette-corpus-empty`), which is the expected shipped state — see `tests/cassettes/README.md`.',
    'While it is empty, a changed Gemini `finishReason` enum, part shape, or `functionCall` field will NOT fail this build.',
    'Hand-authored wire-shape coverage is unaffected: `geminiNodeTransport.test.ts` and `responsesProtocol.test.ts` still gate both vendors\' parsers against their closed failure taxonomies. Cassettes add recorded-exchange evidence on top of that, and add none today.',
    'Re-seeding needs a live billed key. Follow `tests/cassettes/README.md` > Re-seeding.',
  ]),
  headline: '0 cassettes replayed — provider wire-shape regression is UNGATED.',
  title: 'Provider cassette replay: nothing was checked',
});

/** Deterministic GitHub-flavoured Markdown. Pure: reads no env, touches no disk. */
export function formatCiStatusSummaryV1(notice: CiStatusNoticeV1): string {
  return [
    '### ' + notice.title,
    '',
    '**' + notice.headline + '**',
    '',
    ...notice.detail.map((detail) => '- ' + detail),
    '',
  ].join('\n');
}

// Thin Node shell: everything above is pure; only this function reads an env
// default and appends to the runner-owned summary file.

/**
 * Appends to the GitHub runner's step summary when it supplies a path. Local
 * runs are byte-identical no-ops, and this function never writes to stdout.
 */
export async function appendCiStatusSummary(
  notice: CiStatusNoticeV1,
  summaryPath: string | undefined = process.env.GITHUB_STEP_SUMMARY,
): Promise<void> {
  if (!summaryPath) return;
  const { appendFile } = await import('node:fs/promises');
  await appendFile(summaryPath, formatCiStatusSummaryV1(notice), 'utf8');
}
