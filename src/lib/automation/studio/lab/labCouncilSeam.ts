/**
 * The seam where a candidate source plugs into the quality lab.
 *
 * `LabCandidateSourceV1` is the whole contract a corpus must satisfy;
 * `labCorpusSourceV1` is the hand-authored implementation the gate runs today.
 * A source is pure over committed data — cassettes only, never a provider call.
 * `assertLabCandidateSourceV1` verifies determinism by asking twice; it cannot
 * see a network call, so offline-ness stays a contract stated in words. A live
 * call inside a scored path destroys the determinism the gate's verdict rests
 * on, whether or not it succeeds.
 *
 * Swapping in a cassette-backed source changes nothing downstream, and needs
 * one re-baseline with a written reason plus dropping the scorecard header's
 * "council is not in this loop" line. See `.codex/dt8-quality-lab.md`.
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
