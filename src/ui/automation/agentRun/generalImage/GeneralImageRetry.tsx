import { AskRefineRow, type AskRefineDoubt, type AskRefineNotDoneChip } from '@/ui/automation/agentRun/creative/partner/AskRefineRow';
import { GENERAL_IMAGE_FOLLOWUP_COPY as COPY } from '@/automationRuntime/generalImage/generalImageFollowupCopy';
import { GeneralImagePaidHoldDisclosure } from './generalImagePaidDisclosure';

/** The corrections an engine result offers beside Less / More: the old menu's other three are what those already say. */
const ENGINE_REASONS = Object.freeze(['edges', 'colour'] as const);

/**
 * "Nearly right" on an engine result: the device's refine row (doubt first, then not-done parts, Edges, Colour, Less,
 * More, Only here, Try again). Every chip that sends goes through `onCorrection`, the same steer the old five-reason
 * menu used, so a correction that may spend carries the paid tag and this same canvas-correction hold line above the
 * row. Keep the hold line here: the paid-disclosure registry names this file for canvas corrections.
 */
export function GeneralImageRetry({ busy, imageHoldNotice = null, blockedReason = null, onCorrection, doubt = null, onRepair, notDoneParts = null, draftKey = null, onTryAgain, className }: Readonly<{
  busy: boolean;
  imageHoldNotice?: string | null;
  blockedReason?: string | null;
  onCorrection: (text: string) => void;
  /** The engine's own doubt about this result, offered first; its fix runs `onRepair`. */
  doubt?: AskRefineDoubt | null;
  onRepair?: () => void;
  /** What the result did not do, each offered as "Try: …". */
  notDoneParts?: readonly AskRefineNotDoneChip[] | null;
  draftKey?: string | null;
  /** One more try at the same request; without it Try again sends `tryAgainWords` as a correction. */
  onTryAgain?: () => void;
  className?: string;
}>) {
  // No engine correction can be scoped to a mark yet, so "Only here" is left out rather than drawn as a chip that can
  // only ever say "Click what should change".
  return <AskRefineRow view={{ kind: 'engine', scopable: false, doubt, notDoneParts, reasons: ENGINE_REASONS, maySpend: Boolean(imageHoldNotice) }}
    draftKey={draftKey} busy={busy} blockedReason={blockedReason}
    paidHoldNotice={imageHoldNotice ? <GeneralImagePaidHoldDisclosure entry="canvas-correction" summary={imageHoldNotice} /> : null}
    onSend={onCorrection} onScope={() => undefined} onTryAgain={onTryAgain ?? (() => onCorrection(COPY.tryAgainWords))}
    {...(onRepair ? { onRepair } : {})} {...(className ? { className } : {})} />;
}
