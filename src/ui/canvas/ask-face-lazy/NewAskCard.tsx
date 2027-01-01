import { useState } from 'react';

import { addedBy } from '@/lib/automation/provider/whatCommandsAdd';
import { AskMark } from '@/ui/primitives/AskMark';
import { BUTTON_ASK, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';

import { chooseNewAsk, knowNewAsk } from './newAskSetting';

const COPY = {
  title: 'Ask can do more now',
  short: 'It can do what the tools here cannot. For that the AI account you have connected gets your words, names, and small pictures and close views of your photos. Before each press you see who gets what, and any price.',
  paid: 'Some wishes need a picture made by the paid image service. You see the price and who gets the photo first, and nothing is paid before you say yes.',
  more: 'How It Works and What Is Sent',
  lines: [
    'It writes programs for what the tools here cannot do. They run closed off on this Mac, with no way to the internet.',
    'The AI account you have connected writes them and looks at the results. It gets your words, the names of your files and layers, small pictures of your photos, and for a closer look places in them at full size. Each time you see who gets what before you send.',
    `With a Claude plan: ${addedBy('claude')!}`,
  ],
  where: 'You can turn this off in Preferences, under Ask.', off: 'Turn Off', goOn: 'Go On', failed: 'This could not be saved. Try again.',
} as const;

/** Before the first use of the new Ask. While it stands there, nothing is looked at and nothing is sent. */
export function NewAskCard({ note, onOff }: { /** About the wish that brought them here. */ readonly note?: string | undefined; readonly onOff?: () => void }) {
  const [hasFailed, setHasFailed] = useState(false);
  const off = async () => { if (await chooseNewAsk(false)) onOff?.(); else setHasFailed(true); };
  return (
    <div className="flex flex-col gap-2" data-new-ask-card="true">
      <p className="flex items-center gap-2 text-[15px] leading-[22px] text-primary"><AskMark size={16} />{COPY.title}</p>
      <p className="text-[13px] leading-[18px] text-primary">{COPY.short}</p>
      <p className="text-[13px] leading-[18px] text-primary">{COPY.paid}</p>
      {note === undefined ? null : <p className="text-[13px] leading-[18px] text-primary">{note}</p>}
      <details className="text-[12px] leading-4 text-secondary">
        <summary className="focus-ring w-fit cursor-pointer rounded hover:text-primary">{COPY.more}</summary>
        <div className="mt-2 flex max-h-64 flex-col gap-2 overflow-y-auto">{COPY.lines.map(line => <p className="text-[13px] leading-[18px] text-primary" key={line}>{line}</p>)}</div>
      </details>
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 text-[12px] leading-4 text-secondary" role="status">{hasFailed ? COPY.failed : COPY.where}</p>
        <button className={BUTTON_SECONDARY} onClick={() => void off()} type="button">{COPY.off}</button>
        <button className={BUTTON_ASK} onClick={knowNewAsk} type="button">{COPY.goOn}</button>
      </div>
    </div>
  );
}
