import { useState } from 'react';

import { AskMark } from '@/ui/primitives/AskMark';
import { BUTTON_ASK, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';

import { ASK_FACE_COPY } from './askFaceCopy';
import { chooseNewAsk, knowNewAsk } from './newAskSetting';

const COPY = {
  title: 'Ask can do more now',
  lines: [
    'It writes programs for what the tools here cannot do. They run closed off on this Mac, with no way to the internet.',
    'The AI accounts you have connected write them and look at the results. They get your words and pictures of your photos. Each time you see who gets what before you send.',
    'Some wishes need a picture made by the paid image service. You see the price and who gets the photo first, and nothing is paid before you say yes.',
  ],
  where: 'You can turn this off in Preferences, under Ask.', off: 'Turn Off', goOn: 'Go On', failed: 'This could not be saved. Try again.',
} as const;

/** Before the first use of the new Ask. While it stands there, nothing is looked at and nothing is sent. */
export function NewAskCard({ isPartlyHere = false, onOff }: { /** Of the wish that brought them here. */ readonly isPartlyHere?: boolean; readonly onOff?: () => void }) {
  const [hasFailed, setHasFailed] = useState(false);
  const off = async () => { if (await chooseNewAsk(false)) onOff?.(); else setHasFailed(true); };
  return (
    <div className="flex flex-col gap-2" data-new-ask-card="true">
      <p className="flex items-center gap-2 text-[15px] leading-[22px] text-primary"><AskMark size={16} />{COPY.title}</p>
      {COPY.lines.map(line => <p className="text-[13px] leading-[18px] text-primary" key={line}>{line}</p>)}
      {isPartlyHere ? <p className="text-[13px] leading-[18px] text-primary">{ASK_FACE_COPY.partlyHere}</p> : null}
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 text-[12px] leading-4 text-secondary" role="status">{hasFailed ? COPY.failed : COPY.where}</p>
        <button className={BUTTON_SECONDARY} onClick={() => void off()} type="button">{COPY.off}</button>
        <button className={BUTTON_ASK} onClick={knowNewAsk} type="button">{COPY.goOn}</button>
      </div>
    </div>
  );
}
