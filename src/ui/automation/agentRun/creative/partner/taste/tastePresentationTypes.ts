import type { CreativeAssignmentDecisionV1, CreativeAssignmentFrameV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { TasteAxisV1 } from '@/lib/automation/agent/creativePartner/taste/tasteExperiment';
import type { TasteAnswerV1 } from '@/lib/automation/agent/creativePartner/taste/tasteDecision';

/** Display assets are local CP02 captures, not resources or publication grants. */
export interface TastePreviewV1 {
  readonly frame: CreativeAssignmentFrameV1;
  readonly imageUrl: string;
  readonly width: number;
  readonly height: number;
  readonly coordinate: number;
}
export interface TasteViewportV1 { readonly zoom: number; readonly panX: number; readonly panY: number }
export interface TasteDecisionCardProps {
  readonly decision: CreativeAssignmentDecisionV1;
  readonly axis: TasteAxisV1;
  readonly previews: readonly [TastePreviewV1, TastePreviewV1] | null;
  readonly viewedBranchId: string | null;
  readonly answeredQuestions: number;
  readonly status: 'preparing' | 'ready' | 'unavailable' | 'no-difference' | 'finished';
  readonly compact: boolean;
  readonly viewport: TasteViewportV1;
  readonly onView: (branchId: string) => void;
  readonly onAnswer: (decisionId: string, answer: TasteAnswerV1) => void;
  readonly onDone: () => void;
  readonly onStop: () => void;
}
