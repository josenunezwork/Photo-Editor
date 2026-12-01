import type { ChangeEvent, RefObject } from 'react';
import type { GeneralImageAsset, GeneralImageAssetRole, GeneralImageCandidate, GeneralImagePace, GeneralImagePixels, GeneralImageRequirement, GeneralImageTaskJournalEntry, GeneralImageTaskSummary, GeneralImageTaskView, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { GeneralImageRegionCapability } from '@/lib/automation/generalImage/regionTypes';

export interface SetupProps {
  /** The request came from Ask's own box: the edit form shows its words, with Change Request opening the box. */
  readonly requestFromAsk?: boolean;
  /** Whether the edit form's Enter Address disclosure starts open (an address to confirm, or the person asked for it). */
  readonly addressOpen?: boolean;
  readonly mode: 'edit' | 'summary'; readonly goal: string; readonly onGoalChange: (text: string) => void;
  readonly pairingAddress: string; readonly onPairingAddressChange: (text: string) => void; readonly onPair: () => void; readonly pairing: boolean; readonly worker: GeneralImageWorkerStatus | null;
  readonly assets: readonly GeneralImageAsset[]; readonly onCapture: (selection: 'ignore' | 'editable' | 'protected') => void; readonly selectionChoice: 'ignore' | 'editable' | 'protected'; readonly onSelectionChoiceChange: (selection: 'ignore' | 'editable' | 'protected') => void; readonly capturedSelection: boolean | null; readonly selectionNeedsRecapture?: boolean; readonly regionCapabilities?: readonly GeneralImageRegionCapability[]; readonly onAddFile: (role: GeneralImageAssetRole, event: ChangeEvent<HTMLInputElement>) => void; readonly onRemoveAsset: (id: string) => void; readonly loadingAsset: boolean;
  readonly sharePreviews: boolean; readonly onSharePreviewsChange: (value: boolean) => void; readonly allowImageServices: boolean; readonly onAllowImageServicesChange: (value: boolean, reason?: 'reconnect') => void;
  readonly maxModelCostMicros: number; readonly onMaxModelCostMicrosChange: (micros: number) => void;
  readonly maxCostMicros: number; readonly onMaxCostMicrosChange: (micros: number) => void; readonly costDisclosure: string; readonly pace: GeneralImagePace; readonly onPaceChange: (pace: GeneralImagePace) => void; readonly locked: boolean; readonly goalInputRef: RefObject<HTMLTextAreaElement>;
}
export interface ProgressProps { readonly view: GeneralImageTaskView; readonly worker: GeneralImageWorkerStatus | null; readonly allowanceMicros: number | null; readonly onPaceChange: (pace: GeneralImagePace) => void; readonly now: () => number; }
export interface ActionBarProps { readonly view: GeneralImageTaskView | null; readonly selected: GeneralImageCandidate | null; readonly direction: string; readonly onDirectionChange: (text: string) => void; readonly answerDescriptionId: string | null; readonly keepDescriptionId?: string | null; readonly startDisabledReason: string | null; readonly startHoldSummary?: string | null; readonly continuationDisabledReason?: string | null; readonly continueHoldSummary?: string | null; readonly sendHoldSummary?: string | null; readonly answerHoldSummary?: string | null; readonly proceedHoldSummary?: string | null; readonly retryHoldSummary?: string | null; readonly onStart: () => void; readonly onStop: () => void; readonly onHold: () => void; readonly onCancelHold: () => void; readonly onResume: (direction: string | null) => void; readonly onSendDirection: () => void; readonly onWithdrawDirection: () => void; readonly onKeep: (review?: 'human') => void; readonly onProceed: () => void; readonly onContinue: (remainingOnly: boolean) => void; readonly onNewTask: () => void; /** Offered after a failure when it would send exactly what Start sent: the sharing sentence shown beside Try Again. */ readonly retryDisclosure?: string | null; readonly onRetry?: () => void; readonly onAnswer: (text: string) => void; readonly busy: boolean; }
export interface CompareProps { readonly source: GeneralImagePixels; readonly candidate: GeneralImagePixels; readonly candidateId: string; readonly mask: GeneralImagePixels | null; readonly size: 'preview' | 'native'; readonly fit?: boolean; }
export interface ActivityTimelineProps { readonly entries: readonly GeneralImageTaskJournalEntry[]; readonly tasks: readonly GeneralImageTaskSummary[]; }
export interface LedgerProps { readonly requirements: readonly GeneralImageRequirement[]; readonly activeRequirementIds: readonly string[]; readonly candidates: readonly GeneralImageCandidate[]; readonly selectedCandidate: GeneralImageCandidate | null; readonly incumbentCandidateId: string | null; readonly steps: GeneralImageTaskView['steps']; readonly intentRevision: number; readonly pendingDirection: GeneralImageTaskView['pendingDirection']; }

export type GeneralImageSetupProps = SetupProps;
export type GeneralImageProgressProps = ProgressProps;
export type GeneralImageActionBarProps = ActionBarProps;
export type GeneralImageCompareViewProps = CompareProps;
export type GeneralImageActivityTimelineProps = ActivityTimelineProps;
