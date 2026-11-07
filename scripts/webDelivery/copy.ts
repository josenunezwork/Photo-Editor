import { countNoun, dimensionText } from '@/lib/shell/copyFormat';
import type { ProfileMode } from './contract';

export const COPY = {
  title: 'Private Web Delivery Review',
  privacy: 'Private local evidence. Share only the verified public folder or client.zip. No client approval is recorded by this tool.',
  inspection: 'Inspect both fitted and native views, every named region, and the worst tile. Reject visible ringing, halos, banding, colour shifts, lost texture or illegible marks even when scores pass.',
  lazy: 'The index loads no image bank. Open one comparison at a time. Native views load on demand; one image pixel occupies one CSS pixel at browser zoom 100%. Display scaling can still affect physical pixels.',
  blind: 'Blind A/B Comparison', reveal: 'Reveal Source and Candidate', fitted: 'Fitted Comparison', native: 'Native 1:1 Comparison',
  source: 'Approved source', candidate: 'Candidate', note: 'Visual observations, including detail, text, skin, dark tones, gradients and marks where present',
  save: 'Save Local Decisions', input: 'Private Input Proof',
  intake: 'This is a technically verified input list. It grants no approval. Review the exact files, roles, caps and regions before passing its input pin to prepare.',
  error: 'Choose a decision for every listed item, identify the examiner, and provide inspection flags and observations for each acceptance.',
};

export const PROOF_COPY = {
  reviewIndex: 'Review Index', nativeInput: 'Open Native Input', privateSource: 'Open Exact Private Source',
  nativeSource: 'Open Approved Source at Native Size', nativeCandidate: 'Open Candidate at Native Size',
  selected: 'Selected technical candidate — visual acceptance required', rejected: 'Rejected or lower-ranked candidate',
  ready: 'Technical floors met; visual acceptance required.', worst: 'Worst RGB Tile',
  lowerRanked: 'lower-ranked qualifying trial', exact: 'Exact PNG', retained: 'exact PNG retention',
  examiner: 'Examiner', acceptance: 'Acceptance scope', qa: 'Local QA', operator: 'Operator', decision: 'Decision',
  undecided: 'Undecided', accept: 'Accept Selected Candidate', reject: 'Reject', hold: 'Hold',
  inspectedFit: 'I inspected the fitted source and candidate', inspectedNative: 'I inspected the native 1:1 source and candidate',
  inspectedRois: 'I inspected all named regions and the worst tile', sourceHash: 'Source SHA-256', candidateHash: 'Candidate SHA-256',
};

export const HELP = `Local Web Delivery — Node 24, private offline inspection, native dimensions.
intake --studio DIR --max-bytes N --out NEW_DIR
prepare --manifest FILE --input-pin SHA256 --out NEW_DIR [--profiles first-passing|all]
review-subset --prepared DIR --scope-pin SHA256 --ids ID,ID --out NEW_DIR
publish --review DIR --scope-pin SHA256 --review-pin SHA256 --decisions FILE --out NEW_DIR
verify --delivery DIR --delivery-pin SHA256

Read docs/WEB_DELIVERY.md. Input pin authorizes only the exact listed source scope.
Retain pins separately. Technical pass is not visual acceptance or client approval.
PNG retention or opaque photo JPEG 4:4:4 only. All caps preserve native dimensions.
Prepare defaults to first-passing: evaluate every higher rank, stop after the first complete pass.
Use --profiles all for all eligible comparison trials. Quality and byte checks are identical.
STOP in an input/prepared/review/output root or SIGINT/SIGTERM aborts. Never reuse incomplete outputs.
`;

export const nativeSummary = (width: number, height: number, cap: number): string =>
  `Same source; native ${dimensionText(width, height)}; stored sRGB; cap ${countNoun(cap, 'byte')}.`;
export const sourceSummary = (bytes: number, cap: number, role: string, width: number | string, height: number | string): string =>
  `${countNoun(bytes, 'source byte')}; cap ${countNoun(cap, 'byte')}; ${role}; ${dimensionText(width, height)}.`;
export const trialSummary = (bytes: number, sampling: string, quality: number | null): string =>
  `${countNoun(bytes, 'actual byte')}; ${sampling}; ${quality === null ? PROOF_COPY.retained : 'JPEG profile ' + quality}.`;
export const blindMapping = (reverse: boolean): string => reverse ? 'A = candidate; B = approved source' : 'A = approved source; B = candidate';
export const profileSummary = (profiles: ProfileMode): string => profiles === 'all'
  ? 'All profiles: every eligible JPEG profile is attempted for comparison; the highest complete pass is selected.'
  : 'First passing profile: every higher rank is attempted; lower ranks after a complete pass are not attempted.';
export const notAttemptedSummary = (quality: number, selected: string): string =>
  `JPEG ${quality} — not attempted because the higher passing choice is ${selected}. No test result or file exists for this profile.`;
