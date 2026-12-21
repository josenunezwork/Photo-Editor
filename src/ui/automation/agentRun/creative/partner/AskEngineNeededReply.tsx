import type { ImageEngineFallbackAlternative, ImageEngineFallbackPlan } from '@/lib/automation/agent/creativePartner/imageEngineFallbackCopy';
import { ASK_PRIMARY_CLASS } from './askCopy';
import { ASK_CHIP_CLASS } from './askConversationStyle';
import { ASK_OFFER_COPY } from './askOfferCopy';

/**
 * Ask's whole answer to a request only the image engine can make: the sentence (never clamped), one primary, then what
 * works here as chips. Nothing here sends by itself: Turn On Image Engine… opens the engine's door, Review and Send…
 * (once the engine is on without a tab setup yet) opens the Send card so the person can review sharing and limits, Send
 * to Image Engine sends the person's own words through the normal send with its consent and spend steps, and a chip
 * sends its words once, as the person's pick.
 */
export function AskEngineNeededReply({ plan, engineOn, onTurnOnEngine, onSendToEngine, onReviewInEngine, reviewLabel = ASK_OFFER_COPY.reviewInEngine, onPick, pickDisabled = false, describedBy }: Readonly<{
  plan: ImageEngineFallbackPlan;
  /** The engine is connected now, so the primary opens or sends the request there. */
  engineOn: boolean;
  /** Absent when this host has no way to the engine: then there is no primary. */
  onTurnOnEngine?: (() => void) | undefined;
  onSendToEngine?: (() => void) | undefined;
  /** Opens the Send card when the engine is connected without a tab setup yet; sends nothing by itself. */
  onReviewInEngine?: (() => void) | undefined;
  /** The review button's name, from the host's route for these words (askEngineOpenLabel); without a host route it reads Review and Send…. */
  reviewLabel?: string | undefined;
  onPick: (alternative: ImageEngineFallbackAlternative) => void;
  /** The box's own safety gate: a pick waits (aria-disabled) while the photo is stale or a Keep is uncertain. */
  pickDisabled?: boolean;
  describedBy?: string | undefined;
}>) {
  const send = engineOn ? onSendToEngine : undefined;
  const review = engineOn && !send ? onReviewInEngine : undefined;
  const primary = send ?? review ?? onTurnOnEngine;
  const primaryKind = send ? 'send' : review ? 'review' : 'turn-on';
  const primaryLabel = send ? ASK_OFFER_COPY.sendToEngine : review ? reviewLabel : ASK_OFFER_COPY.turnOnEngine;
  return <div data-ask-engine-needed={plan.kind} className="grid min-w-0 basis-full gap-2">
    <p data-ask-reply="true" data-ask-reply-kind="hint" className="min-w-0 max-w-full break-words text-[13px] leading-5 text-primary">{plan.sentence}</p>
    {primary ? <button type="button" data-ask-engine-primary={primaryKind} className={`${ASK_PRIMARY_CLASS} w-fit`}
      onClick={primary}>{primaryLabel}</button> : null}
    {plan.alternatives.length > 0 ? <div className="grid gap-1">
      <p className="text-[12px] leading-5 text-secondary">{ASK_OFFER_COPY.orHere}</p>
      {/* `data-ask-refusal-starters` gives these the conversation's staggered chip reveal (useAskChipsReveal). */}
      <div role="group" aria-label={ASK_OFFER_COPY.offersLabel} data-ask-offers="true" data-ask-refusal-starters="true" className="flex flex-wrap gap-2">
        {plan.alternatives.map((alternative, index) => <button key={alternative.label} type="button" data-ask-offer={index}
          className={ASK_CHIP_CLASS} aria-disabled={pickDisabled || undefined}
          aria-describedby={pickDisabled ? describedBy : undefined}
          onClick={() => { if (!pickDisabled) onPick(alternative); }}>{alternative.label}</button>)}
      </div>
    </div> : null}
  </div>;
}
