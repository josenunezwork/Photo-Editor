/**
 * The seam where DT2's council plugs into the quality lab (DT8).
 *
 * ## Why the lab does not import the council today
 *
 * DT8 was built while DT2 was live in `studio/council/**`. A gate whose verdict
 * depends on another lane's in-flight modules — and on cassette fixtures that do
 * not exist yet — is a gate that goes red for reasons that have nothing to do
 * with quality, and a red build nobody believes is worse than no build at all.
 *
 * So the corpus is hand-authored (`labCorpus.ts`) and the scorecard says exactly
 * what that means: it measures **the compiler and the evaluators over a fixed set
 * of designs**, not whether a model proposes good ones.
 *
 * ## What this module is
 *
 * A port, not a stub. `LabCandidateSourceV1` is the whole contract a council-fed
 * corpus has to satisfy, `assertLabCandidateSourceV1` is the check that a source
 * actually satisfies it, and `labCorpusSourceV1` is the hand-authored
 * implementation the gate runs today. When DT2's cassettes land, the work is:
 *
 *   1. Write a `LabCandidateSourceV1` that replays recorded council responses
 *      into `DesignCandidateSpecV2` records. It must be offline, deterministic,
 *      and free of any provider call — `assertLabCandidateSourceV1` checks the
 *      determinism directly, by asking twice and comparing.
 *   2. Pass it to `runDesignLabV1`. Nothing in the scorecard, the baseline, the
 *      regression gate or the blind-review export changes shape.
 *   3. Re-baseline once, with the written reason, in the same commit — and drop
 *      the "council is not in this loop" line from the scorecard header, because
 *      it will no longer be true.
 *
 * The one thing that must NOT happen at step 1 is a live provider call. The
 * lab's determinism is the reason anyone would trust a red build, and a network
 * round trip inside a scored path destroys it whether or not it happens to
 * succeed. `assertLabCandidateSourceV1` cannot detect a network call; it can only
 * detect the non-determinism one produces, which is why the contract below says
 * "cassettes only" in words as well.
 *
 * Pure: no capability, no I/O, no clock, no network.
 */
import { buildDesignLabCorpusV1, type LabBoardV1 } from './labCorpus';

export const DESIGN_LAB_COUNCIL_SEAM_V1 = 'design-lab-council-seam-v1' as const;

/** How a corpus was produced. Printed on the scorecard; never inferred. */
export type LabCandidateProvenanceV1 =
  /** Specifications written by hand in this repository. */
  | 'hand-authored'
  /** Specifications replayed from recorded council responses. */
  | 'council-cassette'
  /** Specifications from the preset fallback path. */
  | 'preset-fallback';

export interface LabCandidateSourceV1 {
  readonly id: string;
  readonly provenance: LabCandidateProvenanceV1;
  /**
   * Produce the boards.
   *
   * Must be a pure function of committed data: called twice in the same process
   * it must produce equal boards, and called on another machine with no network
   * it must produce the same ones. Cassettes only — a source that reaches a
   * provider is not admissible however good its responses are.
   */
  readonly boards: () => readonly LabBoardV1[];
}

export const LAB_COUNCIL_SEAM_CONTRACT_V1: readonly string[] = Object.freeze([
  'A candidate source must be deterministic: two calls in one process, and one call on any',
  'machine with no network, produce the same boards.',
  'A candidate source must not call a provider. Recorded cassettes are the only admissible',
  'provider surface, because a gate that can vary with a remote service teaches its readers',
  'to ignore it.',
  'A candidate source must state its provenance, and the scorecard must print it. A corpus of',
  'model output and a corpus of hand-authored fixtures support completely different claims,',
  'and a reader cannot tell them apart from the numbers.',
]);

/** The hand-authored source the gate runs today. */
export function labCorpusSourceV1(): LabCandidateSourceV1 {
  return Object.freeze({
    id: 'lab-corpus-v1',
    provenance: 'hand-authored' as const,
    boards: buildDesignLabCorpusV1,
  });
}

export type LabSourceCheckV1 =
  | Readonly<{ readonly ok: true; readonly boardCount: number; readonly caseCount: number }>
  | Readonly<{ readonly ok: false; readonly reason: string }>;

/**
 * Check a candidate source against the contract, as far as a check can.
 *
 * It calls `boards()` twice and compares the case ids and specifications. That
 * catches the failure modes that actually happen — a `Math.random` in a layout
 * chooser, a `Date.now()` in a digest, an iteration over a `Set` built from a
 * hash — and it is honest about the one it cannot catch: a source that calls a
 * network service and happens to get the same answer twice passes this check and
 * is still inadmissible. Determinism is verified; offline-ness is a contract.
 */
export function assertLabCandidateSourceV1(source: LabCandidateSourceV1): LabSourceCheckV1 {
  if (typeof source.id !== 'string' || source.id.length === 0) {
    return Object.freeze({ ok: false as const, reason: 'a candidate source must have an id' });
  }
  const first = source.boards();
  const second = source.boards();
  if (first.length !== second.length) {
    return Object.freeze({ ok: false as const, reason: `board count changed between calls: ${first.length} then ${second.length}` });
  }
  for (let index = 0; index < first.length; index += 1) {
    const a = first[index]!;
    const b = second[index]!;
    if (a.id !== b.id) return Object.freeze({ ok: false as const, reason: `board ${index} changed id: ${a.id} then ${b.id}` });
    if (a.cases.length !== b.cases.length) {
      return Object.freeze({ ok: false as const, reason: `board ${a.id} changed case count` });
    }
    for (let entry = 0; entry < a.cases.length; entry += 1) {
      const left = a.cases[entry]!;
      const right = b.cases[entry]!;
      if (left.id !== right.id) return Object.freeze({ ok: false as const, reason: `case ${entry} of ${a.id} changed id` });
      if (JSON.stringify(left.spec) !== JSON.stringify(right.spec)) {
        return Object.freeze({ ok: false as const, reason: `case ${left.id} produced a different specification on the second call` });
      }
    }
  }
  return Object.freeze({
    ok: true as const,
    boardCount: first.length,
    caseCount: first.reduce((total, board) => total + board.cases.length, 0),
  });
}
