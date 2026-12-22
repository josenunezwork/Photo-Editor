import { useEffect, useState } from 'react';
import { hasBrandKitLogo, subscribeBrandKits } from '@/lib/library/brandKitColors';
import { ASK_COPY } from './askCopy';

const ADDS_LOGO = /\b(?:add|put|place|insert|include|use|apply|overlay|stamp)\b.*\blogos?\b/iu;
const TAKES_AWAY = /\b(?:remove|erase|delete|hide|clean|without)\b/iu;

export const asksToAddLogo = (words: string): boolean => ADDS_LOGO.test(words) && !TAKES_AWAY.test(words);

/** Points at the kit's logo when this device has one. Words only: the request and what Ask sends are unchanged. */
export function AskBrandLogoHint() {
  const [found, setFound] = useState(false);
  useEffect(() => {
    let live = true;
    const read = () => { void hasBrandKitLogo().then(has => { if (live) setFound(has); }); };
    read();
    const stop = subscribeBrandKits(read);
    return () => { live = false; stop(); };
  }, []);
  return found ? <p className="px-1 text-[12px] leading-5 text-secondary" data-ask-brand-logo-hint="true">{ASK_COPY.brandKitLogo}</p> : null;
}
