import { useEffect, useId, useRef } from 'react';
import { directPicturePressed } from '@/automationRuntime/generalImage/directPicturePress';
import { DIRECT_PICTURE_WHOLE_PHOTO, directPicturePressCovers, type DirectPicturePart, type DirectPicturePressed, type DirectPictureShare, type DirectPictureWholePhoto } from '@/lib/automation/generalImage/directPicture';
import { GENERAL_IMAGE_PROVIDER_REFUSAL_COPY as PROVIDER_REFUSAL_COPY } from '@/lib/automation/generalImage/imageProviderRefusalCopy';
import type { GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { focusUnlessTyping } from '@/lib/shell/automaticFocus';
import { setAskAreaToolMode } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS, ASK_THREAD_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import { generalImageMoney } from './generalImageMoney';
import { GENERAL_IMAGE_SEND_CARD_COPY as CARD_COPY } from './generalImageSendCardCopy';
import { GENERAL_IMAGE_SETUP_COPY as SETUP_COPY } from './generalImageSetupCopy';
import { ImageLimitField } from './ImageLimitField';
import { ONE_PICTURE_COPY as COPY } from './onePictureCopy';
import { SendCardButton } from './SendCardButton';
import type { OnePicture } from './useOnePicture';
import { useSendCardSeat } from './useSendCardSeat';

const SHARES: readonly DirectPictureShare[] = ['whole-photo', 'marked-part'];

/** The part that goes, drawn on the card's photo; what stays here is dimmed. The press sends this very box (`onePictureLaunch.ts`). */
function PartOnPhoto({ box, photo }: DirectPicturePart) {
  const part = `M${box.x} ${box.y}h${box.width}v${box.height}h${-box.width}Z`;
  return <svg aria-hidden="true" data-one-picture-part={[box.x, box.y, box.width, box.height].join(' ')} viewBox={`0 0 ${photo.width} ${photo.height}`} className="pointer-events-none absolute inset-0 h-full w-full">
    <path d={`M0 0h${photo.width}v${photo.height}h${-photo.width}Z${part}`} fillRule="evenodd" fill="var(--scrim)" />
    <path d={part} fill="none" stroke="var(--ask)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
  </svg>;
}

/**
 * One sentence, one picture. It says what leaves and where it goes in a line of its own above the button, what the picture
 * costs, and nothing else. The press itself is the person's yes for this photo and these words (`directPicture.ts`).
 */
export function OnePictureSendCard({ picture, worker, photoUrl, areaOverlayUrl, marked, limitMicros, rememberedLimit = false, onLimitChange, sending, blockedReason, stopNotice = null, onSend, onFillHere, onBack, rule = DIRECT_PICTURE_WHOLE_PHOTO }: Readonly<{
  picture: OnePicture;
  worker: GeneralImageWorkerStatus | null;
  photoUrl: string | null;
  areaOverlayUrl: string | null;
  marked: boolean;
  limitMicros: number;
  rememberedLimit?: boolean;
  onLimitChange: (micros: number) => void;
  sending: boolean;
  blockedReason: string | null;
  stopNotice?: string | null;
  onSend: (pressed: DirectPicturePressed) => void;
  /** This device fills the marked place itself; nothing is sent. */
  onFillHere: () => void;
  /** Closes a card that is open over the picture that waits (`OnePicture.another`). */
  onBack: () => void;
  rule?: DirectPictureWholePhoto;
}>) {
  const id = useId();
  const cardRef = useRef<HTMLElement>(null);
  const holdFocus = useSendCardSeat(cardRef, [worker !== null, marked, picture.none, picture.tooLarge].join());
  const { another } = picture;
  // Words in Ask's box opened it over the picture that waits: it takes the keyboard from the box as a first card does.
  useEffect(() => { if (another) focusUnlessTyping(cardRef.current); }, [another]);
  const connecting = worker === null;
  // While the engine is being reached there is no limit to compare yet: it reads as 0 until the image service answers.
  const tooLow = !connecting && limitMicros < picture.holdMicros;
  // Someone who wanted only a part go takes the whole photo by a button that names it, never by the one named Send.
  const press = !picture.tooLarge && directPicturePressCovers('send', picture.share, rule) ? 'send' as const : 'whole-photo-button' as const;
  const refusal = worker?.imageProviderRefusal;
  // Neither a new scene nor a whole new background takes the mark along (`markMask`), and a scene is made from the whole photo.
  const choice = marked && picture.markSays !== 'new-scene', placed = choice && picture.markSays !== 'background';
  // Over a picture that waits for Keep the way out is that picture; the other ways would throw it away.
  const quiet = another ? 'back' as const : picture.instead;
  const offers = picture.none === null;
  return <section ref={cardRef} tabIndex={-1} aria-label={COPY.region} data-general-image-send-card="true" data-one-picture-card={picture.share}
    className="grid min-w-0 grid-cols-1 gap-3 rounded-panel bg-panel-raised p-3 outline-none animate-pop-in">
    <div className="flex min-w-0 items-center gap-2.5">
      <div className={`relative shrink-0 overflow-hidden rounded border ${choice ? 'h-20 w-28' : 'h-12 w-16'} ${marked ? 'border-ask' : 'border-transparent'}`}>
        {photoUrl ? <img data-general-image-send-photo="true" src={photoUrl} alt={CARD_COPY.photoAlt} className="h-full w-full object-contain" />
          : <div aria-hidden="true" className="h-full w-full bg-panel" />}
        {areaOverlayUrl ? <img src={areaOverlayUrl} alt="" aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full object-contain" /> : null}
        {offers && picture.part ? <PartOnPhoto {...picture.part} /> : null}
      </div>
      <p data-general-image-request="ask" className="min-w-0 flex-1 break-words text-[13px] leading-5 text-primary">{SETUP_COPY.requestQuote(picture.words)}</p>
    </div>
    {picture.none !== null ? <p role="status" data-one-picture-none={picture.none} className="break-words text-[13px] leading-5 text-primary">{COPY.none[picture.none]}</p> : <>
      <div className="grid min-w-0 justify-items-start gap-1.5">
        <p data-one-picture-goes={picture.share} className="break-words text-[13px] font-medium leading-5 text-primary">{COPY.goes(picture.share, placed)}</p>
        {marked ? <>
          {/* It shows what goes. The whole photo pressed again (an empty value) takes back a part that cannot go. */}
          {choice && !picture.partAlone ? <ToggleGroup label={COPY.share} value={picture.share} coarse="floor" items={SHARES.map(value => ({ value, label: COPY.shares[value], disabled: sending }))}
            onValueChange={value => { if (value === 'marked-part') picture.setShare(value); else if (value === 'whole-photo' || picture.tooLarge) picture.setShare('whole-photo'); }} /> : null}
          {picture.tooLarge ? <p role="status" data-one-picture-too-large="true" className="break-words text-[12px] leading-4 text-primary">{COPY.tooLarge}</p> : null}
          <p className="break-words text-[12px] leading-4 text-secondary">{picture.partAlone ? `${COPY.partAlone} ` : null}{COPY.mark[picture.markSays]}</p>
        </> : null}
      </div>
      <div className="grid min-w-0 gap-1.5 text-[12px] leading-4 text-secondary">
        <p data-one-picture-price="true" className="break-words">{COPY.price} {COPY.hold(picture.holdMicros)}</p>
        {connecting ? null : <ImageLimitField id={`${id}-limit`} label={CARD_COPY.imageLimit} micros={limitMicros} tooLow={tooLow} disabled={sending} onChange={onLimitChange} />}
      </div>
      {refusal ? <p role="status" className="break-words text-[12px] leading-4 text-primary">{PROVIDER_REFUSAL_COPY.declined(refusal)} {PROVIDER_REFUSAL_COPY.next(worker?.imageService?.provider)}</p> : null}
      {blockedReason ? <p className="text-[11px] leading-4 text-secondary">{blockedReason}</p> : null}
      {tooLow ? <div data-general-image-allowance-fix="true" role="status" className="grid gap-1.5 rounded bg-warn-surface p-2 text-[11px] leading-4 text-primary">
        <p>{(rememberedLimit ? CARD_COPY.rememberedAllowanceTooLow : CARD_COPY.allowanceTooLow)(generalImageMoney(limitMicros), generalImageMoney(picture.holdMicros))}</p>
        <button type="button" data-general-image-raise-allowance="true" className={`${ASK_CONTROL_CLASS} ask-focus-ring w-fit`} disabled={sending} onClick={() => onLimitChange(picture.holdMicros)}>{CARD_COPY.raiseLimitTo(generalImageMoney(picture.holdMicros))}</button>
      </div> : null}
    </>}
    {stopNotice ? <p role="status" data-general-image-send-stopped="true" className="break-words text-[12px] leading-4 text-primary">{stopNotice}</p> : null}
    <div data-ask-pill-avoid="true" className="grid gap-1">
      {offers ? <SendCardButton label={press === 'send' ? COPY.send[picture.share] : COPY.sendWhole} disabled={tooLow || blockedReason !== null}
        waitFor={sending ? CARD_COPY.sending : connecting ? CARD_COPY.connecting : picture.finding ? COPY.finding : null}
        onPress={() => { holdFocus(); onSend(directPicturePressed(press)); }} />
        // The one step that is missing; with something marked the same card offers its picture.
        : picture.none === 'unmarked' ? <button type="button" data-one-picture-mark="true" className={`${ASK_PRIMARY_CLASS} w-full`} onClick={() => setAskAreaToolMode('point')}>{ASK_THREAD_COPY.point}</button> : null}
      {quiet === null ? null : <button type="button" data-one-picture-instead={quiet} disabled={sending}
        onClick={quiet === 'back' ? () => { holdFocus(); onBack(); } : quiet === 'fill' ? onFillHere : picture.planInstead}
        className="btn btn-ghost focus-ring ask-focus-ring mo-press justify-self-center rounded px-2 py-1 text-[12px] font-medium leading-4 text-secondary hover:bg-button-fill hover:text-primary">{quiet === 'back' ? COPY.back : COPY.instead[quiet]}</button>}
    </div>
  </section>;
}
